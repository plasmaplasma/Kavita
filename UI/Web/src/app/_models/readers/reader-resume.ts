import {Chapter} from '../chapter';

export interface ReaderResume {
  chapter: Chapter | null;
  hasProgress: boolean;
  fullyRead: boolean;
}
