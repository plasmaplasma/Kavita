import {HttpErrorResponse} from '@angular/common/http';
import {DestroyRef, effect, inject, Injectable} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {translate} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {defer, EMPTY, filter, forkJoin, fromEvent, map, Observable, of, startWith, Subject, Subscription, take, takeWhile, timeout} from 'rxjs';
import {ProgressBookmark} from '../_models/readers/progress-bookmark';
import {EpubProgressSave} from '../_models/readers/progress-save';
import {ChapterIndexEntry} from '../_models/series-detail/chapter-index';
import {AccountService} from './account.service';
import {ReadingPositionApiService} from './reading-position-api.service';

type EpubFile = Pick<ChapterIndexEntry, 'pages' | 'epubContentHash'>;

function sameFile(left: EpubFile, right: EpubFile) {
  return left.pages === right.pages && (left.epubContentHash ?? null) === (right.epubContentHash ?? null);
}

function samePosition(left: EpubProgressSave, right: EpubProgressSave) {
  return left.chapterId === right.chapterId && sameFile(left, right) && left.page === right.page &&
    left.bookScrollId === right.bookScrollId && left.epubPassageKey === right.epubPassageKey;
}

interface PendingPosition {
  first: EpubProgressSave;
  latest?: EpubProgressSave;
  revision: string;
  order: number;
  latestOrder?: number;
}

const emptyRevision = '0001-01-01T00:00:00';

@Injectable({providedIn: 'root'})
export class EpubProgressService {
  private readonly account = inject(AccountService);
  private readonly reader = inject(ReadingPositionApiService);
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
  private sequence = 0;
  private readonly changes = new Subject<void>();
  private readonly settled = new Subject<{save: EpubProgressSave, accepted: boolean}>();
  readonly settlements = this.settled.asObservable();
  readonly readOnly = this.account.hasReadOnlyRole;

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
    this.sequence = 0;
    this.changes.next();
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
          if (item.latest && (!this.valid(item.latest) || item.latest.chapterId !== item.first.chapterId ||
              !sameFile(item.first, item.latest))) continue;
          if (!Number.isSafeInteger(item.order)) item.order = ++this.sequence;
          this.sequence = Math.max(this.sequence, item.order);
          if (item.latest) {
            if (item.latestOrder === undefined || !Number.isSafeInteger(item.latestOrder)) {
              item.latestOrder = ++this.sequence;
            }
            this.sequence = Math.max(this.sequence, item.latestOrder);
          }
          this.pending.set(item.first.chapterId, item);
        }
      }
    } catch {
      this.warnStorage();
    }
    this.drain();
    return true;
  }

  whenSynced(seriesId: number) {
    return defer(() => {
      if (!this.connect()) return of(undefined);
      const user = this.userId;
      return this.changes.pipe(
        startWith(undefined),
        takeWhile(() => this.userId === user && this.account.userId() === user),
        filter(() => !Array.from(this.pending.values()).some(item => item.first.seriesId === seriesId)),
        take(1),
        timeout({
          first: 10000,
          with: () => {
            this.toast.warning(translate('book-reader.progress-wait'));
            return EMPTY;
          }
        })
      );
    });
  }

  private valid(save: EpubProgressSave) {
    return Number.isInteger(save?.chapterId) && save.chapterId > 0 &&
      Number.isInteger(save.pages) && save.pages > 0 &&
      Number.isInteger(save.page) && save.page >= 0 && save.page <= save.pages &&
      (save.bookScrollId == null || typeof save.bookScrollId === 'string') &&
      (save.epubPassageKey == null || /^v1:[0-9a-f]{16}$/.test(save.epubPassageKey));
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

  load<T extends EpubFile>(chapterId: number, incognito: boolean, chapter: Observable<T>) {
    const source = forkJoin({chapter, progress: this.reader.getProgress(chapterId)});
    if (incognito || !this.connect()) return source;
    const user = this.userId;
    const previous = this.revisions.get(chapterId);
    const queued = this.pending.get(chapterId);
    return source.pipe(map(result => {
      if (this.userId !== user) return result;
      if (queued && this.conflicts.has(chapterId)) return result;
      this.conflicts.delete(chapterId);
      if (this.lastAcknowledged?.chapterId === chapterId) this.lastAcknowledged = undefined;
      const item = this.pending.get(chapterId) ?? queued;
      if (item) {
        const saved = item.latest ?? item.first;
        if (!sameFile(saved, result.chapter)) return result;
        const progress: ProgressBookmark = {
          ...result.progress, pageNum: saved.page, bookScrollId: saved.bookScrollId ?? undefined,
          epubPassageKey: saved.epubPassageKey
        };
        return {...result, progress};
      }
      if (previous === this.revisions.get(chapterId)) {
        this.revisions.set(chapterId, result.progress.lastModifiedUtc ?? emptyRevision);
      }
      return result;
    }));
  }

  observe(entries: ChapterIndexEntry[], beforePending?: (entry: ChapterIndexEntry) => void) {
    if (!this.connect()) return;
    for (const entry of entries) {
      const item = this.pending.get(entry.id);
      if (item && sameFile(item.first, entry)) {
        beforePending?.(entry);
        const saved = item.latest ?? item.first;
        entry.pagesRead = saved.page;
        entry.hasBookPosition = !!saved.bookScrollId;
      } else if (!this.revisions.has(entry.id)) {
        this.revisions.set(entry.id, entry.lastModifiedUtc ?? emptyRevision);
      }
    }
  }

  isPending(chapterId: number) {
    return this.pending.has(chapterId);
  }

  save(save: EpubProgressSave): boolean {
    if (!this.userId || this.userId !== this.account.userId() || this.account.hasReadOnlyRole()) return false;
    const id = save.chapterId;
    if (this.conflicts.has(id)) return false;
    const pending = this.pending.get(id);
    const last = pending?.latest ?? pending?.first ?? this.lastAcknowledged;
    if (last && samePosition(last, save)) return true;
    if (pending) {
      if (!sameFile(pending.first, save)) return false;
      pending.latest = save;
      pending.latestOrder = ++this.sequence;
    } else {
      const revision = this.revisions.get(id);
      if (!revision) return false;
      this.pending.set(id, {first: save, revision, order: ++this.sequence});
    }
    this.persist();
    if (!navigator.onLine && !this.failures) {
      this.failures++;
      this.toast.warning(translate('book-reader.progress-retrying'));
    }
    this.drain();
    return true;
  }

  private drain() {
    if (this.request || this.retry || !this.userId || this.account.userId() !== this.userId ||
        this.account.hasReadOnlyRole() || !navigator.onLine) return;
    const item = this.nextPosition();
    if (!item) return;
    this.send(item);
  }

  private nextPosition() {
    let item: PendingPosition | undefined;
    for (const candidate of this.pending.values()) {
      if (!item || candidate.order < item.order) item = candidate;
    }
    return item;
  }

  private send(item: PendingPosition) {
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
          if (latest && !samePosition(latest, item.first)) {
            this.pending.set(id, {first: latest, revision: result.lastModifiedUtc, order: item.latestOrder ?? item.order});
          } else {
            this.pending.delete(id);
          }
        }
        this.persist();
        this.settled.next({save: item.first, accepted: !this.conflicts.has(id)});
        this.changes.next();
        this.drain();
      },
      error: error => {
        this.request = undefined;
        if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500 &&
            ![408, 429].includes(error.status)) {
          this.pending.delete(id);
          this.persist();
          this.conflicts.add(id);
          this.settled.next({save: item.first, accepted: false});
          this.changes.next();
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
