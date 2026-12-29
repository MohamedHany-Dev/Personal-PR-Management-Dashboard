import { Injectable, computed, inject } from '@angular/core';

import { Clock } from '../../core/clock';
import { PullRequest } from '../../core/models';
import { ConnectionStore } from '../../core/stores/connection.store';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { SettingsStore } from '../../core/stores/settings.store';
import { SyncStore } from '../../core/stores/sync.store';
import { count } from '../../core/text';
import { peopleWithOpenPrs } from './people';
import { PR_VIEWS, ViewContext, ViewId, matchesView } from './views';

/** The open pull requests by view and by person, as the sidebar, the list and the dashboard show them. */
@Injectable({ providedIn: 'root' })
export class PrOverview {
  private readonly pullRequests = inject(PullRequestStore);
  private readonly settings = inject(SettingsStore);
  private readonly clock = inject(Clock);
  private readonly connection = inject(ConnectionStore);
  private readonly repositories = inject(RepositoryStore);
  private readonly sync = inject(SyncStore);

  readonly context = computed<ViewContext>(() => ({
    now: this.clock.now(),
    staleAfterDays: this.settings.settings().staleAfterDays,
  }));

  /** What to say as long as no sync has brought anything yet, when "nothing is open" could be wrong. */
  readonly unknown = computed(() => {
    const status = this.sync.status();
    if (this.pullRequests.items().length || status.lastSuccessAt) return null;

    const { isConnected } = this.connection.connection();
    const hasFailed = status.error !== null || this.repositories.monitored().some(({ error }) => error !== null);
    const comesByItself = isConnected && !hasFailed && this.settings.settings().syncIntervalMinutes > 0;
    if (status.isRunning || comesByItself) {
      return {
        title: 'Getting your pull requests',
        text: status.total
          ? `${status.done} of ${count(status.total, 'repository', 'repositories')} done.`
          : 'The first time takes a little longer.',
      };
    }
    const text = hasFailed
      ? (status.error?.message ?? 'PRFlow could not sync your repositories. The settings say why.')
      : isConnected
        ? 'Press “Sync now” to get them.'
        : 'Connect GitHub in the settings to get them.';
    return { title: 'No pull requests yet', text };
  });

  readonly people = computed(() => peopleWithOpenPrs(this.pullRequests.items()));

  private readonly byView = computed(() => {
    const [items, context] = [this.pullRequests.items(), this.context()];
    return new Map(PR_VIEWS.map((view) => [view.id, items.filter((pr) => matchesView(pr, view.id, context))]));
  });

  inView(id: ViewId): readonly PullRequest[] {
    return this.byView().get(id)!;
  }

  byAuthor(login: string): readonly PullRequest[] {
    return this.pullRequests.items().filter((pr) => pr.author?.toLowerCase() === login.toLowerCase());
  }
}
