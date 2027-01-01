import {ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal, TemplateRef} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NgbDropdownModule, NgbModal} from '@ng-bootstrap/ng-bootstrap';
import {translate, TranslocoDirective} from '@jsverse/transloco';
import {ToastrService} from '@openng/ngx-toastr';
import {finalize} from 'rxjs';
import {AnnotationService} from '../../../_services/annotation.service';
import {EpubReaderMenuService} from '../../../_services/epub-reader-menu.service';
import {ReaderService} from '../../../_services/reader.service';
import {ProgressBookmark} from '../../../_models/readers/progress-bookmark';
import {AgeRating} from '../../../_models/metadata/age-rating';
import {Annotation} from '../../_models/annotations/annotation';
import {Direction, EpubSection} from './epub-sequence';
import {SelectedPassage} from './epub-section.component';

@Component({
  selector: 'app-continuous-tools',
  imports: [NgbDropdownModule, TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './continuous-tools.component.html'
})
export class ContinuousToolsComponent {
  readonly section = input.required<EpubSection>();
  readonly location = input.required<ProgressBookmark>();
  readonly libraryId = input.required<number>();
  readonly seriesId = input.required<number>();
  readonly incognito = input.required<boolean>();
  readonly selection = input<SelectedPassage | null>(null);
  readonly jump = output<ProgressBookmark>();
  readonly clear = output<void>();
  readonly canFinish = input.required<boolean>();
  readonly canGoBack = input.required<boolean>();
  readonly canGoForward = input.required<boolean>();
  readonly step = output<Direction>();
  readonly finish = output<boolean>();
  readonly toggleDividers = output<void>();
  readonly standard = output<void>();
  readonly dividers = input.required<boolean>();
  private readonly menu = inject(EpubReaderMenuService);
  private readonly reader = inject(ReaderService);
  private readonly annotations = inject(AnnotationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly modal = inject(NgbModal);
  private readonly toast = inject(ToastrService);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);

  private go(chapterId: number, pageNum: number, part?: string | null) {
    if (this.destroyRef.destroyed) return;
    this.jump.emit({chapterId, pageNum, bookScrollId: part ?? undefined});
  }

  protected contents() {
    const {entry, page} = this.section();
    this.menu.openViewTocDrawer(entry.id, page, item => {
      if (!item) return;
      this.menu.closeAll();
      this.go(entry.id, item.pageNumber, item.part);
    });
  }

  protected bookmarks() {
    const {entry, page} = this.section();
    this.menu.openViewBookmarksDrawer(entry.id, page, (item, action) => {
      if (action !== 'loadPage' || !item) return;
      this.menu.closeAll();
      this.go(entry.id, item.page, item.xPath);
    }, item => {
      if (!item) return;
      this.menu.closeAll();
      this.go(entry.id, item.pageNumber, item.part);
    });
  }

  protected notes() {
    const id = this.section().entry.id;
    this.loading.set(true);
    this.annotations.getAllAnnotations(id).pipe(
      takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false))
    ).subscribe({
      next: () => {
        if (id !== this.section().entry.id) return;
        void this.menu.openViewAnnotationsDrawer(note => this.go(note.chapterId, note.pageNumber, note.xPath));
      },
      error: () => this.toast.error(translate('continuous-reader.notes-error'))
    });
  }

  protected annotate(passage: SelectedPassage) {
    if (this.incognito()) return;
    const {section, start, end, text, context} = passage;
    const note: Annotation = {
      seriesName: '', libraryName: '', ageRating: AgeRating.Unknown,
      id: 0, chapterId: section.entry.id, volumeId: section.entry.volumeId,
      libraryId: this.libraryId(), seriesId: this.seriesId(), pageNumber: section.page,
      xPath: start, endingXPath: end, selectedText: text, context,
      comment: '', commentHtml: '', commentPlainText: '', containsSpoiler: false,
      selectedSlotIndex: 0, chapterTitle: section.entry.title, highlightCount: text.length,
      likes: [], ownerUserId: 0, ownerUsername: '', createdUtc: '', lastModifiedUtc: ''
    };
    this.menu.openCreateAnnotationDrawer(note, () => {
      if (!this.destroyRef.destroyed) this.clear.emit();
    });
    this.clear.emit();
  }

  protected bookmark(dialog: TemplateRef<unknown>, passage?: SelectedPassage) {
    if (this.incognito() || this.saving()) return;
    const section = passage?.section ?? this.section();
    const path = passage?.start ?? this.location().bookScrollId;
    const ref = this.modal.open(dialog, {ariaLabelledBy: 'passage-title'});
    ref.closed.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((name: string) => {
      if (!name.trim() || this.incognito()) return;
      this.saving.set(true);
      this.reader.createPersonalToC(this.libraryId(), this.seriesId(), section.entry.volumeId,
        section.entry.id, section.page, name.trim(), path ?? null, passage?.text ?? '').pipe(
          takeUntilDestroyed(this.destroyRef), finalize(() => this.saving.set(false))
        ).subscribe({
          next: () => {
            this.clear.emit();
            this.toast.success(translate('continuous-reader.saved'));
          },
          error: () => this.toast.error(translate('continuous-reader.save-error'))
        });
    });
  }
}
