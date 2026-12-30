import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { ConnectionStore } from '../../core/stores/connection.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { count } from '../../core/text';
import { Icon } from '../../shared/icon';
import { PrOverview } from '../pull-requests/overview';
import { ConnectForm } from '../settings/connect-form';
import { RepositoryPicker } from '../settings/repository-picker';
import { FollowUps } from './follow-ups';
import { Panel } from './panel';
import { RecentActivity } from './recent-activity';
import { ReviewQueue } from './review-queue';
import { StatCards } from './stat-cards';
import { StatusRing } from './status-ring';
import { CycleTimeChart, VelocityChart } from './trend-charts';
import { Trends } from './trends';
import { WeeklyDigest } from './weekly-digest';

type Stage = 'connect' | 'choose' | 'dashboard';

/**
 * What needs attention now, and how the last weeks went. On the first run it asks
 * for an account and for repositories instead.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [
    ConnectForm,
    CycleTimeChart,
    FollowUps,
    Icon,
    Panel,
    RecentActivity,
    RepositoryPicker,
    ReviewQueue,
    RouterLink,
    StatCards,
    StatusRing,
    VelocityChart,
    WeeklyDigest,
  ],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.css',
})
export class DashboardPage {
  private readonly overview = inject(PrOverview);
  private readonly connection = inject(ConnectionStore);
  protected readonly repositories = inject(RepositoryStore);
  protected readonly trends = inject(Trends);

  /** Choosing repositories goes on until the user is done, not only until the first one is ticked. */
  protected readonly stage = linkedSignal<{ hasRepositories: boolean; isConnected: boolean }, Stage>({
    source: () => ({
      hasRepositories: this.repositories.monitored().length > 0,
      isConnected: this.connection.connection().isConnected,
    }),
    computation: ({ hasRepositories, isConnected }, previous) => {
      if (hasRepositories) return previous?.value === 'choose' ? 'choose' : 'dashboard';
      return isConnected ? 'choose' : 'connect';
    },
  });

  /** While choosing, an organization may turn out to be missing. */
  protected readonly isReplacingToken = signal(false);

  protected readonly unknown = this.overview.unknown;
  protected readonly myTurn = computed(() => this.overview.inView('my-turn').length);
  protected readonly headline = computed(() => {
    const amount = this.myTurn();
    if (!amount) return 'Nothing is waiting for you';
    return `${count(amount, 'pull request')} ${amount === 1 ? 'is' : 'are'} waiting for you`;
  });

  /** The repositories whose past is not in the numbers yet. One by name, as there can be many. */
  protected readonly missing = computed(() => {
    const [first, ...others] = this.trends.missing();
    return others.length ? `${first} and ${count(others.length, 'other repository', 'other repositories')}` : first;
  });
}
