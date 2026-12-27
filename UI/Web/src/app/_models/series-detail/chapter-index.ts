export interface ChapterIndexEntry {
  id: number;
  volumeId: number;
  number: string;
  title: string;
  isSpecial: boolean;
  fileCount: number;
  bytes: number;
  pages: number;
  pagesRead: number;
  hasBookPosition: boolean;
}

export type ChapterState = 'unread' | 'reading' | 'read' | 'unavailable';

export function chapterState(entry: ChapterIndexEntry): ChapterState {
  if (entry.pages <= 0 || entry.fileCount === 0) return 'unavailable';
  if (entry.pagesRead >= entry.pages) return 'read';
  if (entry.pagesRead > 0 || entry.hasBookPosition) return 'reading';
  return 'unread';
}
