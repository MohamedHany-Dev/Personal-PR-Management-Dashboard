import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { formatDateTime, formatRelative } from '../../core/time';
import { Icon } from '../../shared/icon';
import { PrOverview } from '../pull-requests/overview';
import { Panel } from './panel';

const LENGTH = 5;

/** The reminders the user has set, the most overdue first. */
@Component({
  selector: 'app-follow-ups',
  imports: [Icon, Panel, RouterLink],
  template: `
    <section app-panel class="own" icon="bell" heading="Follow-ups" about="Your own reminders">
      <ul>
        @for (followUp of shown(); track followUp.pr.id) {
          <li [class.due]="isDue(followUp.at)">
            <app-icon name="clock" />
            <div>
              <a routerLink="/prs/all" [queryParams]="{ pr: followUp.pr.id }">{{ followUp.pr.title }}</a>&ngsp;
              <p [title]="formatDateTime(followUp.at)">Due {{ formatRelative(followUp.at, now()) }}</p>
            </div>
          </li>
        } @empty {
          <li class="none">None set. Any pull request can have one, in its details.</li>
        }
      </ul>
      @if (more()) {
        <p class="more">and {{ more() }} later</p>
      }
    </section>
  `,
  styleUrls: ['./list.css', './follow-ups.css'],
})
export class FollowUps {
  private readonly pullRequests = inject(PullRequestStore);
  private readonly overview = inject(PrOverview);

  protected readonly now = computed(() => this.overview.context().now);
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatRelative = formatRelative;

  private readonly all = computed(() =>
    this.pullRequests
      .items()
      .flatMap((pr) => (pr.local.followUpAt ? [{ pr, at: pr.local.followUpAt }] : []))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
  );
  protected readonly shown = computed(() => this.all().slice(0, LENGTH));
  protected readonly more = computed(() => this.all().length - this.shown().length);

  protected isDue(at: string): boolean {
    return Date.parse(at) <= this.now();
  }
}
