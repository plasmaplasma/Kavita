export class EpubProgress {
  private startOffset: number | null = null;
  private finished = false;

  open(savedPage: number, pages: number) {
    this.cancelScroll();
    this.finished = pages > 0 && savedPage >= pages;
  }

  beginScroll(offset: number) {
    this.startOffset ??= offset;
  }

  cancelScroll() {
    this.startOffset = null;
  }

  consumeScroll(offset: number): 'forward' | 'backward' | null {
    const start = this.startOffset;
    this.cancelScroll();
    if (start === null || start === offset) return null;
    return offset > start ? 'forward' : 'backward';
  }

  get completed() {
    return this.finished;
  }

  record(page: number, pages: number, atEnd: boolean): number | null {
    if (this.finished || page < 0 || page >= pages) return null;
    if (atEnd && page === pages - 1) {
      this.finished = true;
      return pages;
    }
    return page;
  }
}
