import { Injectable, inject, signal } from '@angular/core';

import { Backend } from '../backend/backend';
import { Activity } from '../models';
import { NoticeStore } from './notice.store';

/** The latest things that happened on GitHub, newest first. */
@Injectable({ providedIn: 'root' })
export class ActivityStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);

  private readonly list = signal<Activity[]>([]);
  readonly items = this.list.asReadonly();

  async load(): Promise<void> {
    try {
      this.list.set(await this.backend.recentActivity());
    } catch (error) {
      this.notices.error(error);
    }
  }
}
