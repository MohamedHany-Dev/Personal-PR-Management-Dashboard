import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { PullRequest } from '../../core/models';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { formatAge, formatDateTime } from '../../core/time';
import { Avatar } from '../../shared/avatar';
import { Icon } from '../../shared/icon';
import { PriorityBars } from '../../shared/priority-bars';
import { PRIORITIES } from '../pull-requests/names';
import { PrOverview } from '../pull-requests/overview';
import { sortForReview } from '../pull-requests/sorting';
import { Panel } from './panel';

const LENGTH = 6;

/** What waits for the user or for a review, the most urgent first. */
@Component({
  selector: 'app-review-queue',
  imports: [Avatar, Icon, Panel, PriorityBars, RouterLink],
  template: `
    <section app-panel icon="review" heading="Review queue" about="Yours first, then by priority and age">
      <ul>
        @for (pr of queue(); track pr.id) {
          <li [class.mine]="pr.attention.waitingForMe">
            <span class="priority" [title]="priorityName(pr) + ' priority'">
              <app-priority-bars [priority]="pr.local.priority" />
            </span>
            <app-avatar [login]="pr.author ?? '?'" />
            <div>
              <a routerLink="/prs/all" [queryParams]="{ pr: pr.id }">{{ pr.title }}</a>&ngsp;
              <p>
                {{ pr.repository }} #{{ pr.number }} · {{ pr.author ?? 'Deleted account' }} ·
                <span [title]="formatDateTime(pr.createdAt)">{{ formatAge(pr.createdAt, now()) }} old</span>
              </p>
            </div>
            <span class="reason">
              <app-icon [name]="pr.attention.waitingForMe ? 'inbox' : 'review'" />{{ reason(pr) }}
            </span>
          </li>
        } @empty {
          <li class="none">Nothing is waiting for a review.</li>
        }
      </ul>
      @if (isCut()) {
        <a class="rest" routerLink="/prs/review">All {{ waitingForReview() }} waiting for review</a>
      }
    </section>
  `,
  styleUrls: ['./list.css', './review-queue.css'],
})
export class ReviewQueue {
  private readonly overview = inject(PrOverview);
  private readonly pullRequests = inject(PullRequestStore);

  protected readonly now = computed(() => this.overview.context().now);
  protected readonly formatAge = formatAge;
  protected readonly formatDateTime = formatDateTime;

  private readonly all = computed(() =>
    sortForReview(this.pullRequests.items().filter((pr) => pr.attention.waitingForMe || pr.attention.waitingForReview)),
  );
  protected readonly queue = computed(() => this.all().slice(0, LENGTH));
  protected readonly isCut = computed(() => this.all().length > LENGTH);
  protected readonly waitingForReview = computed(() => this.overview.inView('review').length);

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
}
