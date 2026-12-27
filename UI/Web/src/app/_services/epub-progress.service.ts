import {HttpErrorResponse} from '@angular/common/http';
import {DestroyRef, effect, inject, Injectable} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {translate} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {fromEvent, map, Subscription, timeout} from 'rxjs';
import {ProgressBookmark} from '../_models/readers/progress-bookmark';
import {EpubProgressSave} from '../_models/readers/progress-save';
import {ChapterIndexEntry} from '../_models/series-detail/chapter-index';
import {AccountService} from './account.service';
import {ReaderService} from './reader.service';

interface PendingPosition {
  first: EpubProgressSave;
  latest?: EpubProgressSave;
  revision: string;
}

const emptyRevision = '0001-01-01T00:00:00';

@Injectable({providedIn: 'root'})
export class EpubProgressService {
  private readonly account = inject(AccountService);
  private readonly reader = inject(ReaderService);
  private readonly toast = inject(ToastrService);
  private readonly pending = new Map<number, PendingPosition>();
  private readonly revisions = new Map<number, string>();
  private readonly conflicts = new Set<number>();
  private lastAcknowledged?: EpubProgressSave;
  private userId?: number;
  private request?: Subscription;
  private retry?: ReturnType<typeof setTimeout>;
  private failures = 0;
  private warned = false;

  constructor() {
    effect(() => {
      if (this.account.userId() !== this.userId) this.disconnect();
    });
    fromEvent(window, 'online').pipe(takeUntilDestroyed()).subscribe(() => {
      clearTimeout(this.retry);
      this.retry = undefined;
      this.drain();
    });
    inject(DestroyRef).onDestroy(() => this.disconnect());
  }

  private disconnect() {
    this.request?.unsubscribe();
    this.request = undefined;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.failures = 0;
    this.pending.clear();
    this.revisions.clear();
    this.conflicts.clear();
    this.lastAcknowledged = undefined;
    this.userId = undefined;
  }

  private connect() {
    const id = this.account.userId();
    if (!id || this.account.hasReadOnlyRole()) return false;
    if (id === this.userId) return true;
    this.disconnect();
    this.userId = id;
    try {
      const journal: PendingPosition[] = JSON.parse(sessionStorage.getItem(this.key) ?? '[]');
      if (Array.isArray(journal)) {
        for (const item of journal) {
          if (!this.valid(item?.first) || typeof item.revision !== 'string') continue;
          if (item.latest && (!this.valid(item.latest) || item.latest.chapterId !== item.first.chapterId)) continue;
          this.pending.set(item.first.chapterId, item);
        }
      }
    } catch {
      this.warnStorage();
    }
    this.drain();
    return true;
  }

  private valid(save: EpubProgressSave) {
    return Number.isInteger(save?.chapterId) && save.chapterId > 0 &&
      Number.isInteger(save.pages) && save.pages > 0 &&
      Number.isInteger(save.page) && save.page >= 0 && save.page <= save.pages &&
      (save.bookScrollId == null || typeof save.bookScrollId === 'string');
  }

  private get key() {
    return 'epub-progress:' + new URL(document.baseURI).pathname + ':' + this.userId;
  }

  private persist() {
    try {
      if (this.pending.size) sessionStorage.setItem(this.key, JSON.stringify([...this.pending.values()]));
      else sessionStorage.removeItem(this.key);
    } catch {
      this.warnStorage();
    }
  }

  private warnStorage() {
    if (this.warned) return;
    this.warned = true;
    this.toast.warning(translate('book-reader.progress-storage'));
  }

  load(chapterId: number, incognito: boolean) {
    const source = this.reader.getProgress(chapterId);
    if (incognito || !this.connect()) return source;
    const user = this.userId;
    const previous = this.revisions.get(chapterId);
    const queued = this.pending.get(chapterId);
    return source.pipe(map((position): ProgressBookmark => {
      if (this.userId !== user) return position;
      if (queued && this.conflicts.has(chapterId)) return position;
      this.conflicts.delete(chapterId);
      if (this.lastAcknowledged?.chapterId === chapterId) this.lastAcknowledged = undefined;
      const item = this.pending.get(chapterId) ?? queued;
      if (item) {
        const saved = item.latest ?? item.first;
        return {...position, pageNum: saved.page, bookScrollId: saved.bookScrollId ?? undefined};
      }
      if (previous === this.revisions.get(chapterId)) {
        this.revisions.set(chapterId, position.lastModifiedUtc ?? emptyRevision);
      }
      return position;
    }));
  }

  observe(entries: ChapterIndexEntry[]) {
    if (!this.connect()) return;
    for (const entry of entries) {
      const item = this.pending.get(entry.id);
      if (item && item.first.pages === entry.pages) {
        const saved = item.latest ?? item.first;
        entry.pagesRead = saved.page;
        entry.hasBookPosition = !!saved.bookScrollId;
      } else if (!this.revisions.has(entry.id)) {
        this.revisions.set(entry.id, entry.lastModifiedUtc ?? emptyRevision);
      }
    }
  }

  save(save: EpubProgressSave) {
    if (!this.userId || this.userId !== this.account.userId() || this.account.hasReadOnlyRole()) return;
    const id = save.chapterId;
    if (this.conflicts.has(id)) return;
    const pending = this.pending.get(id);
    const last = pending?.latest ?? pending?.first ?? this.lastAcknowledged;
    if (last?.chapterId === id && last.page === save.page && last.pages === save.pages &&
        last.bookScrollId === save.bookScrollId) return;
    if (pending) {
      if (pending.first.pages !== save.pages) return;
      pending.latest = save;
    } else {
      const revision = this.revisions.get(id);
      if (!revision) return;
      this.pending.set(id, {first: save, revision});
    }
    this.persist();
    if (!navigator.onLine && !this.failures) {
      this.failures++;
      this.toast.warning(translate('book-reader.progress-retrying'));
    }
    this.drain();
  }

  private drain() {
    if (this.request || this.retry || !this.userId || this.account.userId() !== this.userId ||
        this.account.hasReadOnlyRole() || !navigator.onLine) return;
    const item = this.pending.values().next().value;
    if (!item) return;
    const id = item.first.chapterId;
    const request = this.reader.saveEpubProgress(item.first, item.revision).pipe(timeout(15000)).subscribe({
      next: result => {
        this.request = undefined;
        this.failures = 0;
        if (!result.accepted || !result.lastModifiedUtc) {
          this.pending.delete(id);
          this.conflicts.add(id);
          this.toast.warning(translate('book-reader.progress-conflict'), undefined, {disableTimeOut: true, closeButton: true});
        } else {
          this.lastAcknowledged = item.first;
          this.revisions.set(id, result.lastModifiedUtc);
          const latest = item.latest;
          if (latest && (latest.page !== item.first.page || latest.bookScrollId !== item.first.bookScrollId)) {
            this.pending.set(id, {first: latest, revision: result.lastModifiedUtc});
          } else {
            this.pending.delete(id);
          }
        }
        this.persist();
        this.drain();
      },
      error: error => {
        this.request = undefined;
        if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500 &&
            ![408, 429].includes(error.status)) {
          this.pending.delete(id);
          this.persist();
          this.conflicts.add(id);
          this.toast.error(translate('book-reader.progress-rejected'));
          this.drain();
          return;
        }
        if (++this.failures === 1) this.toast.warning(translate('book-reader.progress-retrying'));
        this.retry = setTimeout(() => {
          this.retry = undefined;
          this.drain();
        }, Math.min(60000, 1000 * 2 ** Math.min(this.failures, 6)));
      }
    });
    if (!request.closed) this.request = request;
  }
}
