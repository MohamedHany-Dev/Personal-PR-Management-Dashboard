import { Injectable, computed, inject, signal } from '@angular/core';

import { Backend, toAppError } from '../backend/backend';
import { AccessibleRepository, AppError, MonitoredRepository, RepositorySelection } from '../models';
import { oneAtATime } from '../one-at-a-time';
import { ActivityStore } from './activity.store';
import { HistoryStore } from './history.store';
import { NoticeStore } from './notice.store';
import { PullRequestStore } from './pull-requests.store';

/** Long enough to tick several boxes before the first sync starts. */
const SYNC_DELAY = 1000;

@Injectable({ providedIn: 'root' })
export class RepositoryStore {
  private readonly backend = inject(Backend);
  private readonly notices = inject(NoticeStore);
  private readonly pullRequests = inject(PullRequestStore);
  private readonly activity = inject(ActivityStore);
  private readonly history = inject(HistoryStore);

  private readonly monitoredList = signal<MonitoredRepository[]>([]);
  private readonly accessibleList = signal<AccessibleRepository[]>([]);
  private readonly leftOut = signal<number | null>(null);
  private readonly loading = signal(false);
  private readonly loadError = signal<AppError | null>(null);

  readonly monitored = this.monitoredList.asReadonly();
  readonly accessible = this.accessibleList.asReadonly();
  /** How many organizations GitHub left out because of single sign-on. Null until it has answered. */
  readonly organizationsLeftOut = this.leftOut.asReadonly();
  readonly isLoadingAccessible = this.loading.asReadonly();
  readonly accessibleError = this.loadError.asReadonly();

  private readonly monitoredIds = computed(() => new Set(this.monitoredList().map((r) => r.id)));
  private syncTimer: ReturnType<typeof setTimeout> | undefined;

  isMonitored(id: number): boolean {
    return this.monitoredIds().has(id);
  }

  readonly load = oneAtATime(async () => {
    try {
      this.monitoredList.set(await this.backend.monitoredRepositories());
    } catch (error) {
      this.notices.error(error);
    }
  });

  /** Asks GitHub which repositories the account can see. */
  readonly loadAccessible = oneAtATime(async () => {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const { repositories, organizationsLeftOut } = await this.backend.accessibleRepositories();
      this.accessibleList.set(repositories);
      this.leftOut.set(organizationsLeftOut);
    } catch (error) {
      this.loadError.set(toAppError(error));
    } finally {
      this.loading.set(false);
    }
  });

  async setMonitored(repositories: readonly RepositorySelection[], monitored: boolean): Promise<void> {
    const selection = repositories.map(({ id, owner, name, isPrivate }) => ({ id, owner, name, isPrivate }));
    try {
      await this.backend.setRepositoriesMonitored(selection, monitored);
      if (monitored) this.syncSoon();
    } catch (error) {
      this.notices.error(error);
    }
    // Selecting one again also brings back what was synchronized earlier.
    await Promise.all([this.load(), this.pullRequests.load(), this.activity.load(), this.history.load()]);
  }

  private syncSoon() {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.backend.syncNow().catch((error) => this.notices.error(error));
    }, SYNC_DELAY);
  }
}
