import {SafeHtml} from '@angular/platform-browser';
import {ChapterIndexEntry, chapterState} from '../../../_models/series-detail/chapter-index';
import {ProgressBookmark} from '../../../_models/readers/progress-bookmark';

export type Direction = -1 | 1;

export interface SectionPosition {
  index: number;
  page: number;
}

export interface EpubSection extends SectionPosition {
  key: string;
  entry: ChapterIndexEntry;
  html: SafeHtml;
  size: number;
}

export class EpubSequence {
  private readonly indices = new Map<number, number>();

  constructor(readonly entries: ChapterIndexEntry[]) {
    entries.forEach((entry, index) => this.indices.set(entry.id, index));
  }

  entry(chapterId: number) {
    const index = this.indices.get(chapterId);
    return index === undefined ? undefined : this.entries[index];
  }

  position(location: ProgressBookmark): SectionPosition | null {
    const index = this.indices.get(location.chapterId);
    if (index === undefined || chapterState(this.entries[index]) === 'unavailable') return null;
    if (location.pageNum < 0 || location.pageNum >= this.entries[index].pages) return null;
    return {index, page: location.pageNum};
  }

  chapter(index: number, direction: Direction): ChapterIndexEntry | undefined {
    for (let i = index + direction; i >= 0 && i < this.entries.length; i += direction) {
      const entry = this.entries[i];
      if (chapterState(entry) !== 'unavailable') return entry;
    }
    return undefined;
  }

  adjacent(position: SectionPosition, direction: Direction): SectionPosition | null {
    const page = position.page + direction;
    if (page >= 0 && page < this.entries[position.index].pages) return {index: position.index, page};
    const index = position.index + direction;
    const entry = this.entries[index];
    if (!entry) return null;
    return {index, page: direction === 1 ? 0 : entry.pages - 1};
  }

  section(position: SectionPosition, html: SafeHtml, size: number): EpubSection {
    const entry = this.entries[position.index];
    return {...position, entry, key: entry.id + ':' + position.page, html, size};
  }
}
