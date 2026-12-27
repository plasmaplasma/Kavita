import {ReadingListItem} from '../../../_models/reading-list/reading-list';
import {ChapterIndexEntry} from '../../../_models/series-detail/chapter-index';
import {MangaFormat} from '../../../_models/manga-format';

export interface ReadingListWindow {
  entries: ChapterIndexEntry[];
  previous?: number;
  next?: number;
}

export function readingListWindow(items: ReadingListItem[], chapters: ChapterIndexEntry[],
                                  seriesId: number, current: number): ReadingListWindow {
  const ordered = [...items].sort((a, b) => a.order - b.order);
  const start = ordered.findIndex(item => item.chapterId === current);
  const available = new Map(chapters.map(entry => [entry.id, entry]));
  const sameReader = (item: ReadingListItem | undefined) =>
    item?.seriesId === seriesId && item.seriesFormat === MangaFormat.EPUB && available.has(item.chapterId);
  if (start < 0 || !sameReader(ordered[start])) return {entries: []};

  const seen = new Set([current]);
  let first = start;
  let last = start;
  while (sameReader(ordered[last + 1]) && !seen.has(ordered[last + 1].chapterId)) {
    seen.add(ordered[++last].chapterId);
  }
  while (sameReader(ordered[first - 1]) && !seen.has(ordered[first - 1].chapterId)) {
    seen.add(ordered[--first].chapterId);
  }

  return {
    entries: ordered.slice(first, last + 1).map(item => available.get(item.chapterId)!),
    previous: ordered[first - 1]?.chapterId,
    next: ordered[last + 1]?.chapterId
  };
}
