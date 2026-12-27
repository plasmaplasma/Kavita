import {
  ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, effect, inject, input, output, viewChild
} from '@angular/core';
import {EpubReaderSettingsService} from '../../../_services/epub-reader-settings.service';
import {ProgressBookmark} from '../../../_models/readers/progress-bookmark';
import {EpubSection} from './epub-sequence';

@Component({
  selector: 'app-epub-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.ShadowDom,
  template: `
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
export class EpubSectionComponent {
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

  private get root(): Element {
    const content = this.body().nativeElement;
    return content.firstElementChild ?? content;
  }

  target(path?: string): Element {
    if (!path) return this.root;
    const id = /^id\(["'](.+?)["']\)(.*)$/.exec(path);
    let node = this.root;
    if (id || !path.startsWith('/')) {
      const match = this.host.shadowRoot!.getElementById(id?.[1] ?? path.replace(/^#/, ''));
      if (!match) return node;
      node = match;
      path = id?.[2] ?? '';
    }
    for (const part of path.replace(/^\/{1,2}body(?:\[1\])?/, '').split('/').filter(Boolean)) {
      const step = /^([\w-]+)(?:\[(\d+)\])?$/.exec(part);
      if (!step) break;
      const child = Array.from(node.children).filter(c => c.localName === step[1])[Number(step[2] ?? 1) - 1];
      if (!child) break;
      node = child;
    }
    return node;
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
    const parts: string[] = [];
    for (let node: Element | null = element; node && node !== this.root; node = node.parentElement) {
      let index = 1;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === node.localName) index++;
      }
      parts.unshift(node.localName + '[' + index + ']');
    }
    return ['//body', ...parts].join('/');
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
