import {afterNextRender, ChangeDetectionStrategy, Component, computed, inject, Injector, input, linkedSignal, output, signal, viewChild} from '@angular/core';
import {TranslocoDirective, translate} from '@jsverse/transloco';
import {VirtualScrollerComponent} from '@kareadita/ngx-virtual-scroller';
import {ChapterIndexEntry, ChapterState, chapterState} from '../../_models/series-detail/chapter-index';
import {ConfirmService} from '../confirm.service';
import {ReaderService} from '../../_services/reader.service';
import {ToastrService} from '@openng/ngx-toastr';
import {finalize} from 'rxjs';

@Component({
  selector: 'app-chapter-index',
  imports: [TranslocoDirective, VirtualScrollerComponent],
  templateUrl: './chapter-index.component.html',
  styleUrls: ['./chapter-index.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ChapterIndexComponent {
  readonly entries = input.required<ChapterIndexEntry[]>();
  readonly seriesId = input.required<number>();
  readonly currentId = input<number | undefined>();
  readonly selectable = input(false);
  readonly openEntry = output<ChapterIndexEntry>();
  readonly changed = output<void>();

  private readonly reader = inject(ReaderService);
  private readonly confirm = inject(ConfirmService);
  private readonly toastr = inject(ToastrService);
  private readonly injector = inject(Injector);
  private readonly scroller = viewChild(VirtualScrollerComponent);
  protected readonly search = signal('');
  protected readonly filter = signal<ChapterState | 'all'>('all');
  protected readonly filters = ['all', 'unread', 'reading', 'read', 'unavailable'] as const;
  protected readonly reversed = signal(false);
  protected readonly saving = signal(false);
  protected readonly selected = linkedSignal({
    source: this.entries,
    computation: () => new Set<number>()
  });

  protected readonly rows = computed(() => this.entries().map(entry => ({
    entry,
    state: chapterState(entry),
    search: [entry.number, entry.title].join(' ').toLocaleLowerCase(),
    percent: entry.pagesRead > 0 && entry.pages > 1 && entry.pagesRead < entry.pages
      ? Math.min(99, Math.floor(100 * entry.pagesRead / entry.pages)) : null
  })));

  protected readonly visible = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const filter = this.filter();
    const rows = this.rows().filter(row =>
      (filter === 'all' || row.state === filter) && (!query || row.search.includes(query)));
    return this.reversed() ? rows.reverse() : rows;
  });

  protected readonly completed = computed(() => this.rows().filter(r => r.state === 'read').length);
  protected readonly available = computed(() => this.rows().filter(r => r.state !== 'unavailable').length);
  protected readonly missing = computed(() => this.entries().filter(e => e.fileMissing).length);
  protected readonly firstUnread = computed(() => this.rows().find(r => r.state === 'unread')?.entry.id);
  protected readonly latest = computed(() => {
    const rows = this.rows();
    for (let index = rows.length - 1; index >= 0; index--) {
      if (!rows[index].entry.isSpecial && rows[index].state !== 'unavailable') return rows[index].entry.id;
    }
    return undefined;
  });
  protected readonly currentIndex = computed(() => this.entries().findIndex(e => e.id === this.currentId()));
  protected readonly previous = computed(() => this.rows()
    .slice(0, Math.max(0, this.currentIndex()))
    .filter(row => row.state !== 'read' && row.state !== 'unavailable')
    .map(row => row.entry.id));

  constructor() {
    afterNextRender(() => {
      const index = this.currentIndex();
      if (index > 0) this.scroller()?.scrollToIndex(index, true, 0, 0);
    });
  }

  protected jump(id: number | undefined) {
    if (id === undefined) return;
    this.search.set('');
    this.filter.set('all');
    afterNextRender(() => {
      const index = this.visible().findIndex(row => row.entry.id === id);
      if (index >= 0) this.scroller()?.scrollToIndex(index, true, 0, 0);
    }, {injector: this.injector});
  }

  protected clearSelection() {
    this.selected.set(new Set<number>());
  }

  protected toggle(id: number) {
    this.selected.update(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  protected async mark(read: boolean, previous = false) {
    if (!this.selectable() || this.saving()) return;
    const seriesId = this.seriesId();
    const entries = this.entries();
    const ids = previous ? this.previous() : entries.filter(entry =>
      this.selected().has(entry.id) && chapterState(entry) !== 'unavailable' &&
      (read ? chapterState(entry) !== 'read' : chapterState(entry) !== 'unread')).map(entry => entry.id);
    if (!ids.length) {
      this.toastr.info(translate('chapter-index.unchanged'));
      return;
    }

    const prompt = previous ? 'confirm-previous' : read ? 'confirm-read' : 'confirm-unread';
    if (!await this.confirm.confirm(translate('chapter-index.' + prompt, {count: ids.length}))) return;
    if (seriesId !== this.seriesId() || entries !== this.entries() || this.saving()) return;

    this.saving.set(true);
    const request = read ? this.reader.markMultipleRead(seriesId, [], ids)
      : this.reader.markMultipleUnread(seriesId, [], ids);
    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        this.clearSelection();
        this.changed.emit();
      },
      error: () => this.toastr.error(translate('chapter-index.save-error'))
    });
  }
}
