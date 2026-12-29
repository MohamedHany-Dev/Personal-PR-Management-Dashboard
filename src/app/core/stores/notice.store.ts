import { Injectable, signal } from '@angular/core';

import { toAppError } from '../backend/backend';

export interface Notice {
  id: number;
  message: string;
}

/** Short messages for things that went wrong and are not shown anywhere else. */
@Injectable({ providedIn: 'root' })
export class NoticeStore {
  private readonly list = signal<Notice[]>([]);
  readonly notices = this.list.asReadonly();
  private nextId = 1;

  error(error: unknown) {
    const notice = { id: this.nextId++, message: toAppError(error).message };
    this.list.update((notices) => [...notices.filter((n) => n.message !== notice.message), notice]);
  }

  dismiss(id: number) {
    this.list.update((notices) => notices.filter((notice) => notice.id !== id));
  }
}
