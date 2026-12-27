import {HttpClient} from '@angular/common/http';
import {inject, Injectable} from '@angular/core';
import {environment} from '../../environments/environment';
import {EpubProgressSave} from '../_models/readers/progress-save';
import {ProgressBookmark} from '../_models/readers/progress-bookmark';

@Injectable({providedIn: 'root'})
export class ReadingPositionApiService {
  private readonly httpClient = inject(HttpClient);
  private readonly baseUrl = environment.apiUrl;

  saveEpubProgress(save: EpubProgressSave, lastModifiedUtc: string) {
    const {libraryId, seriesId, volumeId, chapterId, page, bookScrollId, epubPassageKey} = save;
    return this.httpClient.post<{accepted: boolean, lastModifiedUtc?: string}>(this.baseUrl + 'reader/epub-progress', {
      position: {libraryId, seriesId, volumeId, chapterId, pageNum: page, bookScrollId, epubPassageKey, lastModifiedUtc},
      pages: save.pages, contentHash: save.epubContentHash
    });
  }

  getProgress(chapterId: number) {
    return this.httpClient.get<ProgressBookmark>(this.baseUrl + 'reader/get-progress?chapterId=' + chapterId);
  }
}
