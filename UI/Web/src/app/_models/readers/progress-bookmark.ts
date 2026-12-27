export interface ProgressBookmark {
    pageNum: number;
    lastModifiedUtc?: string;
    chapterId: number;
    bookScrollId?: string;
    epubPassageKey?: string | null;
}