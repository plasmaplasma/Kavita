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
  fileMissing: boolean;
  epubContentHash?: string | null;
  lastModifiedUtc?: string | null;
}

export type ChapterState = 'unread' | 'reading' | 'read' | 'unavailable';

export function chapterState(entry: ChapterIndexEntry): ChapterState {
  if (entry.fileMissing || entry.pages <= 0 || entry.fileCount === 0) return 'unavailable';
  if (entry.pagesRead >= entry.pages) return 'read';
  if (entry.pagesRead > 0 || entry.hasBookPosition) return 'reading';
  return 'unread';
}

export interface EpubScanPreview {
  reused: number;
  updated: number;
  moved: number;
  added: number;
  missing: number;
  fileIssues: number;
  conflict: string | null;
  changes: {
    action: 'added' | 'updated' | 'restored' | 'moved' | 'missing';
    chapterId: number | null;
    fileName: string;
    previousName: string | null;
    previousPages: number | null;
    pages: number | null;
  }[];
}
