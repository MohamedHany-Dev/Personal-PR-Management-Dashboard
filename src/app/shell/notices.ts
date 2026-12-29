import { Component, inject } from '@angular/core';

import { NoticeStore } from '../core/stores/notice.store';
import { Icon } from '../shared/icon';

/** What went wrong and has no better place on the page. Stays until it is dismissed. */
@Component({
  selector: 'app-notices',
  imports: [Icon],
  template: `
    @for (notice of store.notices(); track notice.id) {
      <div class="notice" role="alert">
        <app-icon name="warning" />
        <p>{{ notice.message }}</p>
        <button type="button" class="icon-button" aria-label="Dismiss" (click)="store.dismiss(notice.id)">
          <app-icon name="close" />
        </button>
      </div>
    }
  `,
  styles: `
    :host {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 10;
      display: grid;
      gap: 8px;
      width: min(380px, calc(100vw - 32px));
    }
    .notice {
      display: flex;
      align-items: flex-start;
      gap: 9px;
      padding: 9px 8px 9px 12px;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius);
      background: var(--surface);
      box-shadow: var(--shadow);
    }
    .notice > app-icon {
      margin-top: 5px;
      color: var(--changes);
    }
    p {
      flex: 1;
      padding: 4px 0;
      overflow-wrap: anywhere;
    }
  `,
})
export class Notices {
  protected readonly store = inject(NoticeStore);
}
