import { Injectable, inject, signal } from '@angular/core';

import { Backend } from '../backend/backend';
import { PastPullRequest } from '../models';
import { oneAtATime } from '../one-at-a-time';
import { NoticeStore } from './notice.store';

/** What became of the pull requests of the last weeks. Only the main window reads it: the widget has no charts. */
@Injectable({ providedIn: 'root' })
export class HistoryStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);

  private readonly list = signal<PastPullRequest[]>([]);
  readonly items = this.list.asReadonly();

  /** Reads it now, and again whenever a sync has got on. */
  async start(): Promise<void> {
    await this.backend.onSyncStatus(() => void this.load());
    await this.load();
  }

  readonly load = oneAtATime(async () => {
    try {
      this.list.set(await this.backend.history());
    } catch (error) {
      this.notices.error(error);
    }
  });
}
