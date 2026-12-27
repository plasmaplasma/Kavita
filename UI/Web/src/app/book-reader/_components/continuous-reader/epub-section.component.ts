import {passagePath, resolvePassage} from '../../epub-passage';
import {
  AfterViewInit, DestroyRef, ViewContainerRef, ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, effect, inject, input, output, viewChild
} from '@angular/core';
import {EpubReaderSettingsService} from '../../../_services/epub-reader-settings.service';
import {ProgressBookmark} from '../../../_models/readers/progress-bookmark';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {AnnotationService} from '../../../_services/annotation.service';
import {EpubHighlightService} from '../../../_services/epub-highlight.service';
import {EpubSection} from './epub-sequence';

export interface SelectedPassage {
  section: EpubSection;
  start: string;
  end: string;
  text: string;
  context: string;
}

@Component({
  selector: 'app-epub-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.ShadowDom,
  template: `
    <ng-container #highlights />
    <div class="book-content" #body [innerHTML]="section().html" (click)="follow($event)"></div>
  `,
  styles: [`
    :host { display: flow-root; contain: layout paint style; overflow-wrap: anywhere; }
    .book-content { display: flow-root; min-height: 1em; }
    img, svg, video, canvas { max-width: 100% !important; height: auto; object-fit: contain; }
    img, svg { max-height: 90dvh; }
    pre { white-space: pre-wrap; }
    table { max-width: 100%; }
    a { color: var(--brtheme-link-text-color, currentColor); }
  `]
})
export class EpubSectionComponent implements AfterViewInit {
  private readonly annotations = inject(AnnotationService);
  private readonly highlights = inject(EpubHighlightService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly container = viewChild.required('highlights', {read: ViewContainerRef});
  readonly section = input.required<EpubSection>();
  readonly link = output<ProgressBookmark>();
  readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');
  private blocks?: NodeListOf<Element>;
  private readonly settings = inject(EpubReaderSettingsService);

  constructor() {
    const theme = document.createElement('style');
    effect(() => {
      if (!theme.isConnected) this.host.shadowRoot!.append(theme);
      theme.textContent = this.settings.activeTheme()?.content ?? '';
    });
    effect(() => {
      this.section();
      this.blocks = undefined;
      const styles = this.settings.pageStyles();
      const body = this.body().nativeElement;
      for (const name of ['margin-left', 'margin-right', 'font-size'] as const) {
        body.style.setProperty(name, styles[name], 'important');
      }
      for (const name of ['line-height', 'font-family'] as const) {
        const value = styles[name];
        body.style.setProperty(name, value === 'inherit' || value === '100%' ? '' : value, 'important');
      }
    });
  }

  ngAfterViewInit() {
    const body = this.body().nativeElement;
    if (!body.querySelector('app-epub-highlight')) return;
    const section = this.section();
    this.annotations.fetchAnnotations(section.entry.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: annotations => {
        if (this.section() !== section) return;
        this.highlights.initializeHighlightElements(annotations, this.container(), body);
      },
      error: () => this.highlightError.emit()
    });
  }

  readonly highlightError = output<void>();

  selectedPassage(): SelectedPassage | null {
    const shadow = this.host.shadowRoot! as ShadowRoot & {getSelection?: () => Selection | null};
    const selection = shadow.getSelection?.() ?? document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const composed = selection as Selection & {
      getComposedRanges?: (options: {shadowRoots: ShadowRoot[]}) => StaticRange[]
    };
    const range = composed.getComposedRanges?.({shadowRoots: [shadow]})[0] ?? selection.getRangeAt(0);
    const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    const end = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement;
    if (!start || !end || !this.root.contains(start) || !this.root.contains(end)) return null;
    if (start.closest('app-epub-highlight') || end.closest('app-epub-highlight')) return null;
    const text = selection.toString().trim();
    if (!text) return null;
    return {
      section: this.section(), start: this.path(start), end: this.path(end), text,
      context: start.textContent ?? text
    };
  }

  private get root(): Element {
    const content = this.body().nativeElement;
    return content.firstElementChild ?? content;
  }

  target(path?: string): Element {
    return path ? resolvePassage(this.root, path) ?? this.root : this.root;
  }

  passage(y: number): Element {
    const rect = this.body().nativeElement.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    for (const offset of [0, 12, 28, -12]) {
      const hit = this.host.shadowRoot!.elementFromPoint(x, y + offset);
      if (!hit || !this.root.contains(hit)) continue;
      const block = hit.closest('p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,figure,img,td');
      if (block) return block;
      if (hit !== this.root && hit.children.length === 0) return hit;
    }
    const blocks = this.blocks ??= this.root.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,figure,img,td');
    let low = 0;
    let high = blocks.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (blocks[mid].getBoundingClientRect().bottom < y) low = mid + 1;
      else high = mid;
    }
    return blocks[Math.min(low, blocks.length - 1)] ?? this.root;
  }

  path(element: Element): string {
    return passagePath(this.root, element);
  }

  protected follow(event: MouseEvent) {
    const anchor = (event.target as Element).closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    const target = anchor.getAttribute('kavita-page');
    if (target === null && !href.startsWith('#')) {
      if (!/^(https?:|mailto:)/i.test(href)) event.preventDefault();
      return;
    }
    event.preventDefault();
    const section = this.section();
    const pageNum = target === null ? section.page : Number(target);
    if (!Number.isInteger(pageNum) || pageNum < 0 || pageNum >= section.entry.pages) return;
    const part = anchor.getAttribute('kavita-part') ?? (href.startsWith('#') ? href.slice(1) : '');
    this.link.emit({chapterId: section.entry.id, pageNum, bookScrollId: part});
  }
}
