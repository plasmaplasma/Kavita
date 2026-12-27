import {ChangeDetectionStrategy, Component, input, output} from '@angular/core';
import {PersonalToC} from "../../../_models/readers/personal-toc";
import {TranslocoDirective} from "@jsverse/transloco";

@Component({
  selector: 'app-text-bookmark-item',
  imports: [
    TranslocoDirective
  ],
  templateUrl: './text-bookmark-item.component.html',
  styleUrl: './text-bookmark-item.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TextBookmarkItemComponent {
  bookmark = input.required<PersonalToC>();

  readonly loadBookmark = output<PersonalToC>();
  readonly removeBookmark = output<PersonalToC>();

  remove(evt: Event) {
    evt.stopPropagation();
    evt.preventDefault();

    this.removeBookmark.emit(this.bookmark());
  }

  goTo(evt: Event) {
    evt.stopPropagation();
    evt.preventDefault();

    this.loadBookmark.emit(this.bookmark());
  }

}
