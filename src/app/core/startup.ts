import { Injectable, inject, signal } from '@angular/core';

import { toAppError } from './backend/backend';
import { AppError } from './models';
import { ActivityStore } from './stores/activity.store';
import { ConnectionStore } from './stores/connection.store';
import { LabelStore } from './stores/labels.store';
import { PullRequestStore } from './stores/pull-requests.store';
import { RepositoryStore } from './stores/repositories.store';
import { SettingsStore } from './stores/settings.store';
import { SyncStore } from './stores/sync.store';

/** Reads everything saved on this PC before the window shows its first page. */
@Injectable({ providedIn: 'root' })
export class Startup {
  private readonly sync = inject(SyncStore);
  private readonly lists = [
    inject(ConnectionStore),
    inject(SettingsStore),
    inject(RepositoryStore),
    inject(LabelStore),
    inject(PullRequestStore),
    inject(ActivityStore),
  ];

  private readonly reason = signal<AppError | null>(null);
  /** Why PRFlow cannot work at all, such as a database that does not open. */
  readonly failure = this.reason.asReadonly();

  async run(): Promise<void> {
    try {
      await this.sync.start(); // before the lists, so a sync that ends meanwhile is not missed
    } catch (error) {
      this.reason.set(toAppError(error));
      return;
    }
    await Promise.all(this.lists.map((list) => list.load()));
  }
}
