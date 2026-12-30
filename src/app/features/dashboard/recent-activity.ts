import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Activity, ActivityKind } from '../../core/models';
import { ActivityStore } from '../../core/stores/activity.store';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { formatDateTime, formatRelative } from '../../core/time';
import { Avatar } from '../../shared/avatar';
import { Icon, IconName } from '../../shared/icon';
import { PrOverview } from '../pull-requests/overview';
import { Panel } from './panel';

const LENGTH = 10;

const KINDS: Record<ActivityKind, { verb: string; icon: IconName }> = {
  opened: { verb: 'opened', icon: 'pull' },
  merged: { verb: 'merged', icon: 'merge' },
  closed: { verb: 'closed', icon: 'closed' },
  approved: { verb: 'approved', icon: 'approved' },
  changes_requested: { verb: 'asked for changes on', icon: 'changes' },
  commented: { verb: 'commented on', icon: 'comment' },
};

/** The latest things that happened on GitHub. */
@Component({
  selector: 'app-recent-activity',
  imports: [Avatar, Icon, Panel, RouterLink],
  template: `
    <section app-panel icon="pulse" heading="Recent activity" about="The latest on GitHub">
      <ul>
        @for (event of events(); track $index) {
          <li>
            <span class="who">
              @if (event.actor; as actor) {
                <app-avatar [login]="actor" />
              }
              <app-icon [name]="icon(event)" [class]="event.kind" />
            </span>
            <div>
              {{ sentence(event) }}&ngsp;
              @if (isOpen(event.pullRequestId)) {
                <a routerLink="/prs/all" [queryParams]="{ pr: event.pullRequestId }">{{ event.title }}</a>
              } @else {
                <button type="button" title="Open on GitHub" (click)="openOnGitHub(event.pullRequestId)">
                  {{ event.title }}
                </button>
              }
              &ngsp;
              <p [title]="formatDateTime(event.at)">
                {{ event.repository }} #{{ event.number }} · {{ formatRelative(event.at, now()) }}
              </p>
            </div>
          </li>
        } @empty {
          <li class="none">Nothing yet.</li>
        }
      </ul>
    </section>
  `,
  styleUrls: ['./list.css', './recent-activity.css'],
})
export class RecentActivity {
  private readonly activity = inject(ActivityStore);
  private readonly pullRequests = inject(PullRequestStore);
  private readonly overview = inject(PrOverview);

  protected readonly now = computed(() => this.overview.context().now);
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatRelative = formatRelative;
  protected readonly events = computed(() => this.activity.items().slice(0, LENGTH));

  protected icon(event: Activity): IconName {
    return KINDS[event.kind].icon;
  }

  /** Such as "bob approved", or "Merged" when GitHub does not say by whom. */
  protected sentence(event: Activity): string {
    const { verb } = KINDS[event.kind];
    return event.actor ? `${event.actor} ${verb}` : verb[0].toUpperCase() + verb.slice(1);
  }

  protected isOpen(id: number): boolean {
    return this.pullRequests.find(id) !== undefined;
  }

  protected openOnGitHub(id: number) {
    void this.pullRequests.openOnGitHub(id);
  }
}
