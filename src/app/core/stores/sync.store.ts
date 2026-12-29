import { Injectable, inject, signal } from '@angular/core';

import { Backend } from '../backend/backend';
import { SyncStatus } from '../models';
import { ActivityStore } from './activity.store';
import { ConnectionStore } from './connection.store';
import { NoticeStore } from './notice.store';
import { PullRequestStore } from './pull-requests.store';
import { RepositoryStore } from './repositories.store';

const IDLE: SyncStatus = {
  isRunning: false,
  done: 0,
  total: 0,
  currentRepository: null,
  lastSuccessAt: null,
  nextSyncAt: null,
  error: null,
  rateLimit: null,
};

/** Follows the sync that runs on the Rust side and refreshes what it changed. */
@Injectable({ providedIn: 'root' })
export class SyncStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);
  private readonly pullRequests = inject(PullRequestStore);
  private readonly activity = inject(ActivityStore);
  private readonly repositories = inject(RepositoryStore);
  private readonly connection = inject(ConnectionStore);

  private readonly current = signal<SyncStatus>(IDLE);
  readonly status = this.current.asReadonly();

  async start(): Promise<void> {
    await this.backend.onSyncStatus((status) => this.follow(status));
    this.current.set(await this.backend.syncStatus());
  }

  async syncNow(): Promise<void> {
    try {
      await this.backend.syncNow();
    } catch (error) {
      this.notices.error(error);
    }
  }

  private follow(status: SyncStatus) {
    const before = this.current();
    this.current.set(status);

    const hasFinished = before.isRunning && !status.isRunning;
    const hasFinishedOne = status.isRunning && status.done > before.done;
    if (hasFinished || hasFinishedOne) {
      void this.pullRequests.load();
      void this.repositories.load();
    }
    if (hasFinished) {
      void this.activity.load();
      void this.connection.load(); // GitHub may have refused the token
    }
  }
}
