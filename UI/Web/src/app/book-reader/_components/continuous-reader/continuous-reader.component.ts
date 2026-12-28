import {
  AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, ElementRef,
  HostListener, OnDestroy, TemplateRef, computed, effect, untracked, inject, input, output, signal, viewChild, viewChildren
} from '@angular/core';
import {passageKey} from '../../epub-passage';
import {DomSanitizer} from '@angular/platform-browser';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {AnnotationService} from '../../../_services/annotation.service';
import {ToastrService} from '@openng/ngx-toastr';
import {ContinuousToolsComponent} from './continuous-tools.component';
import {translate, TranslocoDirective} from '@jsverse/transloco';
import {forkJoin, map, of, Subscription, take} from 'rxjs';
import {ReadingListService} from '../../../_services/reading-list.service';
import {ReadingListWindow, readingListWindow} from './reading-list-window';
import {MangaFormat} from '../../../_models/manga-format';
import {ChapterIndexEntry, chapterState} from '../../../_models/series-detail/chapter-index';
import {ProgressBookmark} from '../../../_models/readers/progress-bookmark';
import {ReaderService} from '../../../_services/reader.service';
import {EpubProgressService} from '../../../_services/epub-progress.service';
import {SeriesService} from '../../../_services/series.service';
import {ChapterIndexComponent} from '../../../shared/chapter-index/chapter-index.component';
import {BookService} from '../../_services/book.service';
import {Direction, EpubSection, EpubSequence, SectionPosition} from './epub-sequence';
import {EpubSectionComponent, SelectedPassage} from './epub-section.component';

interface Anchor {
  element: Element;
  offset: number;
}

const maxSections = 11;
const maxCharacters = 3_000_000;

@Component({
  selector: 'app-continuous-reader',
  imports: [TranslocoDirective, EpubSectionComponent, ChapterIndexComponent, ContinuousToolsComponent],
  templateUrl: './continuous-reader.component.html',
  styleUrl: './continuous-reader.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ContinuousReaderComponent implements AfterViewInit, OnDestroy {
  readonly listId = input(-1);
  readonly boundary = output<number>();
  private readonly lists = inject(ReadingListService);
  protected readonly previousItem = signal<number | undefined>(undefined);
  protected readonly nextItem = signal<number | undefined>(undefined);
  readonly start = input.required<ProgressBookmark>();
  readonly libraryId = input.required<number>();
  readonly seriesId = input.required<number>();
  readonly incognito = input.required<boolean>();
  readonly settings = output<number>();
  readonly standard = output<void>();
  readonly closed = output<number>();

  private readonly books = inject(BookService);
  private readonly series = inject(SeriesService);
  private readonly reader = inject(ReaderService);
  private readonly progress = inject(EpubProgressService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly modal = inject(NgbModal);
  private readonly viewport = viewChild.required<ElementRef<HTMLElement>>('viewport');
  private readonly rendered = viewChildren(EpubSectionComponent);
  private readonly resize = new ResizeObserver(() => this.reflow());
  private readonly pending = new Map<Direction, Subscription>();
  private readonly history: ProgressBookmark[] = [];
  private sequence = new EpubSequence([]);
  private navigation?: Subscription;
  private requested?: ProgressBookmark;
  private requestedEntry?: ChapterIndexEntry;
  private readonly confirmed = new Map<number, Pick<ChapterIndexEntry, 'pagesRead' | 'hasBookPosition'>>();
  private anchor?: Anchor;
  private location?: ProgressBookmark;
  private lastTop = 0;
  private intentUntil = 0;
  private dirty = false;
  private timer?: ReturnType<typeof setTimeout>;
  private frame = 0;

  protected readonly sections = signal<EpubSection[]>([]);
  protected readonly active = signal<EpubSection | null>(null);
  protected readonly entries = signal<ChapterIndexEntry[]>([]);
  protected readonly busy = signal(true);
  protected readonly failed = signal(false);
  protected readonly previousError = signal(false);
  protected readonly nextError = signal(false);
  protected readonly hasHistory = signal(false);
  protected readonly dividers = signal(true);
  protected readonly finished = signal(false);
  protected readonly canFinish = computed(() => {
    const section = this.active();
    return !!section && !this.busy() && !this.finished() && !this.incognito() && !this.progress.readOnly() &&
      section.page === section.entry.pages - 1;
  });
  protected readonly previousChapter = computed(() => this.neighbor(-1));
  protected readonly nextChapter = computed(() => this.neighbor(1));

  private neighbor(direction: Direction) {
    const current = this.active();
    return current && this.entries()[current.index] === current.entry
      ? this.sequence.chapter(current.index, direction) : undefined;
  }

  protected readonly atCapacity = computed(() => {
    const sections = this.sections();
    return sections.length >= maxSections ||
      sections.length >= 3 && sections.reduce((n, item) => n + item.size, 0) >= maxCharacters;
  });
  protected readonly atEnd = computed(() => {
    const last = this.sections().at(-1);
    return !!last && !this.sequence.adjacent(last, 1);
  });

  protected readonly selection = signal<SelectedPassage | null>(null);
  private readonly toast = inject(ToastrService);
  private readonly refreshes = new Map<string, Subscription>();

  constructor() {
    this.progress.settlements.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({save, accepted}) => {
      if (this.incognito() || save.seriesId !== this.seriesId()) return;
      const entry = this.sequence.entry(save.chapterId);
      if (!entry || entry.pages !== save.pages || entry.epubContentHash !== save.epubContentHash) return;
      if (accepted) {
        if (this.progress.isPending(entry.id)) {
          this.confirmed.set(entry.id, {pagesRead: save.page, hasBookPosition: !!save.bookScrollId});
        } else {
          this.confirmed.delete(entry.id);
        }
        return;
      }
      const previous = this.confirmed.get(entry.id);
      if (!previous) return;
      this.confirmed.delete(entry.id);
      Object.assign(entry, previous);
      if (this.active()?.entry === entry) this.finished.set(entry.pagesRead >= entry.pages);
      this.entries.set([...this.entries()]);
    });
    const annotations = inject(AnnotationService);
    const initial = annotations.events();
    effect(() => {
      const event = annotations.events();
      if (!event || event === initial || event.type === 'edit') return;
      untracked(() => this.refreshSection(event.annotation.chapterId, event.pageNumber));
    });
  }

  @HostListener('document:selectionchange')
  protected captureSelection() {
    if (this.incognito() || this.modal.hasOpenModals()) return;
    for (const view of this.rendered()) {
      const selection = view.selectedPassage();
      if (selection) {
        this.selection.set(selection);
        return;
      }
    }
    this.selection.set(null);
  }

  protected clearSelection() {
    document.getSelection()?.removeAllRanges();
    this.selection.set(null);
  }

  protected highlightError() {
    this.toast.error(translate('continuous-reader.notes-error'));
  }

  private refreshSection(chapterId: number, page: number) {
    const previous = this.sections().find(s => s.entry.id === chapterId && s.page === page);
    if (!previous || this.sequence.entries[previous.index] !== previous.entry) return;
    this.refreshes.get(previous.key)?.unsubscribe();
    const request = this.fetch(previous, updated => {
      this.refreshes.delete(previous.key);
      if (!this.sections().includes(previous)) return;
      if (this.port.scrollTop !== this.lastTop) this.onScroll();
      const active = this.active() === previous;
      const offset = this.anchor?.offset ?? 0;
      if (active) this.anchor = undefined;
      this.mount(this.sections().map(s => s === previous ? updated : s));
      if (active) {
        const view = this.rendered().find(v => v.section() === updated)!;
        const target = view.target(this.location?.bookScrollId, this.location?.epubPassageKey);
        this.moveBy(target.getBoundingClientRect().top - this.port.getBoundingClientRect().top - offset);
        this.activate(view, target);
      }
      this.schedule();
    }, () => {
      this.refreshes.delete(previous.key);
      this.highlightError();
    });
    if (!request.closed) this.refreshes.set(previous.key, request);
  }

  private get port() {
    return this.viewport().nativeElement;
  }

  ngAfterViewInit() {
    this.port.focus({preventScroll: true});
    this.reader.enableWakeLock(this.port);
    this.resize.observe(this.port);
    this.loadIndex();
  }

  protected loadIndex(target = this.start()) {
    this.busy.set(true);
    this.failed.set(false);
    const chapters = this.series.getChapterIndex(this.seriesId());
    const source = this.listId() > 0
      ? forkJoin({chapters, items: this.lists.getListItems(this.listId())}).pipe(
          map(result => readingListWindow(result.items, result.chapters, this.seriesId(), target.chapterId)))
      : chapters.pipe(map((entries): ReadingListWindow => ({entries})));
    this.navigation = source.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({entries, previous, next}) => {
        this.previousItem.set(previous);
        this.nextItem.set(next);
        this.confirmed.clear();
        if (!this.incognito()) {
          this.progress.observe(entries, entry => this.rememberProgress(entry));
        }
        this.sequence = new EpubSequence(entries);
        this.entries.set(entries);
        const current = entries.find(entry => entry.id === target.chapterId);
        const location = current && current.pages > 0 && target.pageNum >= current.pages
          ? {...target, pageNum: current.pages - 1}
          : target;
        this.navigate(location, false);
      },
      error: () => this.fail()
    });
  }

  private fail() {
    this.busy.set(false);
    this.failed.set(true);
  }

  protected retryNavigation() {
    if (this.requestedEntry) {
      this.openEntry(this.requestedEntry);
      return;
    }
    const target = this.requested ?? this.snapshot();
    if (this.requested && this.sequence.position(target)) {
      this.navigate(target, !!this.active());
      return;
    }
    this.flush();
    this.cancelRequests();
    this.loadIndex(target);
  }

  protected navigate(target: ProgressBookmark, remember = true) {
    this.requestedEntry = undefined;
    this.requested = target;
    const position = this.sequence.position(target);
    if (!position) {
      this.fail();
      return;
    }
    this.flush();
    this.cancelRequests();
    this.failed.set(false);
    this.busy.set(true);
    const previous = this.snapshot();
    const show = (section: EpubSection) => {
      if (remember) {
        if (this.history.length >= 50) this.history.shift();
        this.history.push(previous);
      }
      this.hasHistory.set(!!this.history.length);
      this.anchor = undefined;
      this.intentUntil = 0;
      this.previousError.set(false);
      this.nextError.set(false);
      this.busy.set(false);
      this.mount([section]);
      const view = this.rendered()[0];
      const element = view.target(target.bookScrollId, target.epubPassageKey);
      const top = target.bookScrollId ? element.getBoundingClientRect().top : view.host.getBoundingClientRect().top;
      this.moveBy(top - this.port.getBoundingClientRect().top - 12);
      this.activate(view, element);
      if (target.bookScrollId && this.anchor) this.anchor.offset = 12;
      this.port.focus({preventScroll: true});
      this.schedule();
    };
    const loaded = this.sections().find(s => s.entry === this.sequence.entries[position.index] && s.page === position.page);
    if (loaded) show(loaded);
    else this.navigation = this.fetch(position, show, () => this.fail());
  }

  private fetch(position: SectionPosition, ready: (section: EpubSection) => void, error: () => void): Subscription {
    const entry = this.sequence.entries[position.index];
    return this.books.getBookPage(entry.id, position.page).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: html => {
        if (!html?.trim()) {
          error();
          return;
        }
        ready(this.sequence.section(position, this.sanitizer.bypassSecurityTrustHtml(html), html.length));
      },
      error
    });
  }

  private mount(sections: EpubSection[]) {
    this.resize.disconnect();
    const selected = this.selection();
    if (selected && !sections.includes(selected.section)) this.selection.set(null);
    this.sections.set(sections);
    this.cd.detectChanges();
    this.resize.observe(this.port);
    for (const view of this.rendered()) this.resize.observe(view.host);
    this.restoreAnchor();
  }

  private schedule() {
    if (this.frame || this.destroyRef.destroyed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.active() || this.busy()) return;
      this.extend(1);
      this.extend(-1);
    });
  }

  private setEdgeError(direction: Direction, value: boolean) {
    if (this.port.scrollTop !== this.lastTop) this.onScroll();
    const error = direction === 1 ? this.nextError : this.previousError;
    error.set(value);
    this.cd.detectChanges();
    this.restoreAnchor();
  }

  private extend(direction: Direction) {
    const failed = direction === 1 ? this.nextError : this.previousError;
    if (failed() || this.pending.has(direction)) return;
    const views = this.rendered();
    const edge = direction === 1 ? views.at(-1)! : views[0];
    const edgeSection = edge.section();
    const viewport = this.port.getBoundingClientRect();
    const rect = edge.host.getBoundingClientRect();
    const distance = direction === 1 ? rect.bottom - viewport.bottom : viewport.top - rect.top;
    if (distance > viewport.height * 1.4) return;
    const next = this.sequence.adjacent(edge.section(), direction);
    if (!next) return;
    const entry = this.sequence.entries[next.index];
    if (chapterState(entry) === 'unavailable') {
      this.setEdgeError(direction, true);
      return;
    }
    const opposite = direction === 1 ? views[0] : views.at(-1)!;
    const other = opposite.host.getBoundingClientRect();
    const spare = direction === 1 ? viewport.top - other.bottom : other.top - viewport.bottom;
    if (this.atCapacity() &&
        (spare <= 0 || distance > 0 && spare < viewport.height * 1.4 || opposite.section() === this.active())) return;

    const request = this.fetch(next, section => {
      this.pending.delete(direction);
      if (this.port.scrollTop !== this.lastTop) this.onScroll();
      const current = this.sections();
      if ((direction === 1 ? current.at(-1) : current[0]) !== edgeSection) {
        this.schedule();
        return;
      }
      const updated = direction === 1 ? [...current, section] : [section, ...current];
      let size = updated.reduce((n, item) => n + item.size, 0);
      while (updated.length > 3 && (updated.length > maxSections || size > maxCharacters)) {
        const candidate = direction === 1 ? updated[0] : updated.at(-1)!;
        const view = this.rendered().find(v => v.section() === candidate);
        if (!view || candidate === this.active()) break;
        const bounds = view.host.getBoundingClientRect();
        const port = this.port.getBoundingClientRect();
        if (direction === 1 ? bounds.bottom >= port.top : bounds.top <= port.bottom) break;
        size -= candidate.size;
        if (direction === 1) updated.shift();
        else updated.pop();
      }
      if (updated[0] !== current[0]) this.previousError.set(false);
      if (updated.at(-1) !== current.at(-1)) this.nextError.set(false);
      this.mount(updated);
      this.schedule();
    }, () => {
      this.pending.delete(direction);
      const current = this.sections();
      if ((direction === 1 ? current.at(-1) : current[0]) === edgeSection) {
        this.setEdgeError(direction, true);
      } else {
        this.schedule();
      }
    });
    if (!request.closed) this.pending.set(direction, request);
  }

  protected readonly previousGap = computed(() => this.gap(-1));
  protected readonly nextGap = computed(() => this.gap(1));

  private gap(direction: Direction) {
    const edge = direction === 1 ? this.sections().at(-1) : this.sections()[0];
    if (!edge || this.entries()[edge.index] !== edge.entry) return null;
    const next = this.sequence.adjacent(edge, direction);
    if (!next) return null;
    const entry = this.sequence.entries[next.index];
    if (chapterState(entry) !== 'unavailable') return null;
    return {
      label: [entry.number, entry.title].filter(Boolean).join(' ') || String(entry.id),
      target: this.sequence.chapter(next.index, direction)
    };
  }

  protected retry(direction: Direction) {
    const edge = direction === 1 ? this.sections().at(-1) : this.sections()[0];
    const next = edge && this.sequence.adjacent(edge, direction);
    if (next && chapterState(this.sequence.entries[next.index]) === 'unavailable') {
      this.flush();
      this.cancelRequests();
      this.requested = undefined;
      this.loadIndex(this.snapshot());
      return;
    }
    this.setEdgeError(direction, false);
    this.schedule();
  }

  private moveBy(delta: number) {
    this.port.scrollTop += delta;
    this.lastTop = this.port.scrollTop;
  }

  private restoreAnchor() {
    if (!this.anchor?.element.isConnected) return;
    const offset = this.anchor.element.getBoundingClientRect().top - this.port.getBoundingClientRect().top;
    const delta = offset - this.anchor.offset;
    if (Math.abs(delta) > 0.5) this.moveBy(delta);
  }

  private reflow() {
    if (!this.active() || this.destroyRef.destroyed) return;
    if (Math.abs(this.port.scrollTop - this.lastTop) < 1) this.restoreAnchor();
    this.schedule();
  }

  private activate(view: EpubSectionComponent, element: Element) {
    const section = view.section();
    if (this.active()?.entry.id !== section.entry.id) {
      this.reader.replaceReaderUrl(this.libraryId(), this.seriesId(), section.entry.id, MangaFormat.EPUB,
        this.incognito(), this.listId() > 0, this.listId());
    }
    this.active.set(section);
    this.finished.set(section.entry.pagesRead >= section.entry.pages);
    this.anchor = {element, offset: element.getBoundingClientRect().top - this.port.getBoundingClientRect().top};
    this.location = {
      chapterId: section.entry.id, pageNum: section.page,
      bookScrollId: view.path(element), epubPassageKey: passageKey(element)
    };
  }

  protected toggleDividers() {
    this.flush();
    this.intentUntil = 0;
    this.dividers.update(value => !value);
    this.cd.detectChanges();
    this.restoreAnchor();
    this.schedule();
  }

  protected intent() {
    if (!this.busy()) this.intentUntil = performance.now() + 1200;
  }

  protected onScroll() {
    const delta = this.port.scrollTop - this.lastTop;
    this.lastTop = this.port.scrollTop;
    const before = this.active();
    if (!before || !delta || this.busy()) return;
    const reading = performance.now() <= this.intentUntil;
    if (reading) this.intentUntil = performance.now() + 350;
    const port = this.port.getBoundingClientRect();
    const views = this.rendered();
    const start = delta > 0 ? views.findIndex(item => item.section() === before) : 0;
    const view = views.find((item, index) => index >= start && item.host.getBoundingClientRect().bottom > port.top)
      ?? views.at(-1);
    if (!view) return;
    const bounds = view.host.getBoundingClientRect();
    const line = Math.max(bounds.top, Math.min(bounds.bottom - 1, port.top + Math.min(64, port.height * .12)));
    if (before.entry.id !== view.section().entry.id) {
      if (reading && delta > 0 && delta <= port.height && before.page === before.entry.pages - 1 &&
          view.section().index === before.index + 1) {
        this.save(true);
      } else {
        this.commitDirty();
      }
    }
    const passage = view.passage(line);
    if (this.anchor?.element === passage && this.active() === view.section()) {
      this.anchor.offset = passage.getBoundingClientRect().top - port.top;
    } else {
      this.activate(view, passage);
    }
    if (reading) {
      this.dirty = true;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 350);
    }
    this.schedule();
  }

  private rememberProgress({id, pagesRead, hasBookPosition}: ChapterIndexEntry) {
    if (!this.confirmed.has(id)) this.confirmed.set(id, {pagesRead, hasBookPosition});
  }

  private save(complete: boolean) {
    const section = this.active();
    const location = this.location;
    this.dirty = false;
    if (!section || !location || this.incognito() || this.finished()) return false;
    const entry = section.entry;
    const page = complete ? entry.pages : section.page;
    const queued = this.progress.save({
      pages: entry.pages, epubContentHash: entry.epubContentHash,
      libraryId: this.libraryId(), seriesId: this.seriesId(), volumeId: entry.volumeId,
      chapterId: entry.id, page, bookScrollId: location.bookScrollId, epubPassageKey: location.epubPassageKey
    });
    if (!queued) return false;
    if (this.progress.isPending(entry.id)) this.rememberProgress(entry);
    entry.pagesRead = page;
    entry.hasBookPosition = true;
    this.finished.set(complete);
    return true;
  }

  @HostListener('window:pagehide')
  @HostListener('document:visibilitychange')
  flush() {
    if (!this.destroyRef.destroyed && this.active() && this.port.scrollTop !== this.lastTop) this.onScroll();
    this.commitDirty();
  }

  private commitDirty() {
    clearTimeout(this.timer);
    if (this.dirty) this.save(false);
  }

  snapshot(): ProgressBookmark {
    return this.location ?? this.start();
  }

  protected finish(section: EpubSection, advance = false) {
    if (this.port.scrollTop !== this.lastTop) this.onScroll();
    if (section !== this.active() || !this.canFinish()) return;
    clearTimeout(this.timer);
    if (!this.save(true)) {
      this.toast.warning(translate('book-reader.progress-conflict'));
      return;
    }
    if (advance) this.step(1);
  }

  protected step(direction: Direction) {
    if (this.busy()) return;
    const entry = direction === 1 ? this.nextChapter() : this.previousChapter();
    const boundary = direction === 1 ? this.nextItem() : this.previousItem();
    if (entry) this.openEntry(entry);
    else if (boundary) this.continueList(boundary);
  }

  protected back() {
    const target = this.history.pop();
    if (target) this.navigate(target, false);
    this.hasHistory.set(!!this.history.length);
  }

  protected browse(dialog: TemplateRef<unknown>) {
    this.flush();
    const ref = this.modal.open(dialog, {size: 'lg', scrollable: true, ariaLabelledBy: 'continuous-index-title'});
    ref.closed.pipe(take(1), takeUntilDestroyed(this.destroyRef)).subscribe((entry: ChapterIndexEntry) => {
      this.openEntry(entry);
    });
  }

  protected openEntry(target: ChapterIndexEntry) {
    if (this.busy() || !this.entries().includes(target)) return;
    this.flush();
    this.cancelRequests();
    this.failed.set(false);
    this.busy.set(true);
    this.requestedEntry = target;
    this.navigation = this.progress.load(target.id, this.incognito(), of(target)).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: ({chapter: entry, progress: location}) => {
        if (entry.id !== location.chapterId || !this.sequence.entries.includes(entry)) {
          this.fail();
          return;
        }
        this.navigate(location.pageNum >= entry.pages ? {chapterId: entry.id, pageNum: 0} : location);
      },
      error: () => {
        this.requested = undefined;
        this.fail();
      }
    });
  }

  protected key(event: KeyboardEvent) {
    if (event.defaultPrevented || this.modal.hasOpenModals() ||
        (event.target instanceof Element && event.target.closest('app-continuous-tools'))) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      this.close();
      return;
    }
    if (event.key === 'ArrowLeft' && event.altKey && this.history.length) {
      event.preventDefault();
      this.back();
      return;
    }
    if (event.target === this.port && ['ArrowDown', 'ArrowUp', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
      this.intent();
    }
  }

  protected continueList(id: number) {
    this.flush();
    this.cancelRequests();
    this.boundary.emit(id);
  }

  protected close() {
    this.flush();
    this.cancelRequests();
    this.closed.emit(this.snapshot().chapterId);
  }

  private cancelRequests() {
    this.navigation?.unsubscribe();
    for (const request of this.pending.values()) request.unsubscribe();
    this.pending.clear();
  }

  ngOnDestroy() {
    this.commitDirty();
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.cancelRequests();
  }
}
