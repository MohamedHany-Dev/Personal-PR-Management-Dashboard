import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Activity, ActivityKind, PullRequest } from '../../core/models';
import { ActivityStore } from '../../core/stores/activity.store';
import { ConnectionStore } from '../../core/stores/connection.store';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { count } from '../../core/text';
import { formatAge, formatDateTime, formatRelative } from '../../core/time';
import { Icon, IconName } from '../../shared/icon';
import { PriorityBars } from '../../shared/priority-bars';
import { PRIORITIES } from '../pull-requests/names';
import { PrOverview } from '../pull-requests/overview';
import { sortForReview } from '../pull-requests/sorting';
import { ViewId } from '../pull-requests/views';
import { ConnectForm } from '../settings/connect-form';
import { RepositoryPicker } from '../settings/repository-picker';

const QUEUE_LENGTH = 8;
const ACTIVITY_LENGTH = 10;
const FOLLOW_UP_LENGTH = 6;

type Stage = 'connect' | 'choose' | 'dashboard';

const ACTIVITY: Record<ActivityKind, { verb: string; icon: IconName }> = {
  opened: { verb: 'opened', icon: 'pull' },
  merged: { verb: 'merged', icon: 'merge' },
  closed: { verb: 'closed', icon: 'close' },
  approved: { verb: 'approved', icon: 'approved' },
  changes_requested: { verb: 'asked for changes on', icon: 'changes' },
  commented: { verb: 'commented on', icon: 'comment' },
};

/** What needs attention now. On the first run it asks for an account and for repositories instead. */
@Component({
  selector: 'app-dashboard-page',
  imports: [ConnectForm, Icon, PriorityBars, RepositoryPicker, RouterLink],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.css',
})
export class DashboardPage {
  private readonly overview = inject(PrOverview);
  private readonly pullRequests = inject(PullRequestStore);
  private readonly connection = inject(ConnectionStore);
  protected readonly repositories = inject(RepositoryStore);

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
  protected readonly now = computed(() => this.overview.context().now);
  protected readonly formatAge = formatAge;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatRelative = formatRelative;

  protected readonly myTurn = computed(() => this.overview.inView('my-turn').length);
  protected readonly headline = computed(() => {
    const amount = this.myTurn();
    if (!amount) return 'Nothing is waiting for you';
    return `${count(amount, 'pull request')} ${amount === 1 ? 'is' : 'are'} waiting for you`;
  });

  protected readonly cards = computed(() => {
    const { staleAfterDays } = this.overview.context();
    const open = this.overview.inView('all');
    const drafts = this.overview.inView('drafts').length;
    const repositories = count(new Set(open.map((pr) => pr.repositoryId)).size, 'repository', 'repositories');
    const waiting = this.overview.inView('review');
    const mine = this.overview.inView('author').filter((pr) => pr.isMine).length;
    return [
      this.card('all', 'Open', 'pull', drafts ? `${count(drafts, 'draft')} among them` : `in ${repositories}`),
      this.card(
        'review',
        'Waiting for review',
        'pending',
        waiting.length ? `oldest ${this.oldest(waiting)}` : 'all looked at',
      ),
      this.card('author', 'Waiting for author', 'pencil', mine ? `${mine} of them yours` : 'none of them yours'),
      this.card('stale', 'Stale', 'stale', `quiet for ${count(staleAfterDays, 'day')}`),
      this.card('blocked', 'Blocked', 'blocked', 'marked by you'),
    ];
  });

  private readonly fullQueue = computed(() =>
    sortForReview(this.pullRequests.items().filter((pr) => pr.attention.waitingForMe || pr.attention.waitingForReview)),
  );
  protected readonly queue = computed(() => this.fullQueue().slice(0, QUEUE_LENGTH));
  protected readonly waitingForReview = computed(() => this.overview.inView('review').length);
  protected readonly isQueueCut = computed(() => this.fullQueue().length > QUEUE_LENGTH);

  private readonly allFollowUps = computed(() =>
    this.pullRequests
      .items()
      .flatMap((pr) => (pr.local.followUpAt ? [{ pr, at: pr.local.followUpAt }] : []))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
  );
  protected readonly followUps = computed(() => this.allFollowUps().slice(0, FOLLOW_UP_LENGTH));
  protected readonly moreFollowUps = computed(() => this.allFollowUps().length - this.followUps().length);

  private readonly activityStore = inject(ActivityStore);
  protected readonly activity = computed(() => this.activityStore.items().slice(0, ACTIVITY_LENGTH));

  protected priorityName(pr: PullRequest): string {
    return PRIORITIES.find(({ id }) => id === pr.local.priority)!.name;
  }

  /** Why a pull request is in the queue. */
  protected reason(pr: PullRequest): string {
    if (pr.attention.waitingForMe) return pr.isMine ? 'Your answer is needed' : 'Your review is requested';
    const [first, ...others] = pr.reviewers.filter((reviewer) => reviewer.state === 'requested');
    if (!first) return 'No reviewer yet';
    return `Waiting for ${first.login}${others.length ? ` and ${others.length} more` : ''}`;
  }

  protected isDue(at: string): boolean {
    return Date.parse(at) <= this.now();
  }

  protected icon(event: Activity): IconName {
    return ACTIVITY[event.kind].icon;
  }

  /** Such as "bob approved", or "Merged" when GitHub does not say by whom. */
  protected sentence(event: Activity): string {
    const { verb } = ACTIVITY[event.kind];
    return event.actor ? `${event.actor} ${verb}` : verb[0].toUpperCase() + verb.slice(1);
  }

  protected isOpen(id: number): boolean {
    return this.pullRequests.find(id) !== undefined;
  }

  protected openOnGitHub(id: number) {
    void this.pullRequests.openOnGitHub(id);
  }

  private card(view: ViewId, name: string, icon: IconName, detail: string) {
    return { view, name, icon, detail, amount: this.overview.inView(view).length };
  }

  private oldest(prs: readonly PullRequest[]): string {
    const [first] = prs.map((pr) => pr.createdAt).sort();
    return formatAge(first, this.now());
  }
}
