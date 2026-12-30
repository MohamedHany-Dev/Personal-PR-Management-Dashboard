import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { PullRequest } from '../../core/models';
import { count } from '../../core/text';
import { formatAge } from '../../core/time';
import { Icon, IconName } from '../../shared/icon';
import { PrOverview } from '../pull-requests/overview';
import { ViewId } from '../pull-requests/views';
import { Trends } from './trends';
import { WEEKS } from './weeks';

interface Card {
  /** Its name in the stylesheet. */
  id: string;
  name: string;
  icon: IconName;
  /** Null as long as nobody knows. */
  amount: number | null;
  detail: string;
  /** The list that a click opens. PRFlow has none of closed pull requests. */
  view?: ViewId;
}

/** The numbers at the top of the dashboard: what became of all pull requests, and what is up with the open ones. */
@Component({
  selector: 'app-stat-cards',
  imports: [Icon, NgTemplateOutlet, RouterLink],
  templateUrl: './stat-cards.html',
  styleUrl: './stat-cards.css',
})
export class StatCards {
  private readonly overview = inject(PrOverview);
  private readonly trends = inject(Trends);

  protected readonly totals = computed((): Card[] => {
    const open = this.overview.inView('all');
    const drafts = this.overview.inView('drafts').length;
    const repositories = new Set(open.map((pr) => pr.repositoryId)).size;
    const whichOpen = drafts
      ? `${count(drafts, 'draft')} among them`
      : `in ${count(repositories, 'repository', 'repositories')}`;
    const [merged, closed] = [this.trends.merged(), this.trends.closed()];
    const past = (id: string, name: string, icon: IconName, amount: number, detail: string): Card =>
      this.trends.isKnown()
        ? { id, name, icon, amount, detail }
        : { id, name, icon, amount: null, detail: 'not read yet' };
    return [
      past('total', 'Total', 'document', open.length + merged + closed, `of the last ${WEEKS} weeks`),
      {
        id: 'opened',
        name: 'Open',
        icon: 'pull',
        amount: open.length,
        detail: open.length ? whichOpen : 'none right now',
        view: 'all',
      },
      past('merged', 'Merged', 'merge', merged, `in the last ${WEEKS} weeks`),
      past('closed', 'Closed', 'closed', closed, 'without merging'),
    ];
  });

  protected readonly attention = computed((): Card[] => {
    const { now, staleAfterDays } = this.overview.context();
    const waiting = this.overview.inView('review');
    const mine = this.overview.inView('author').filter((pr) => pr.isMine).length;
    const list = (view: ViewId, name: string, icon: IconName, detail: string): Card => {
      return { id: view, view, name, icon, detail, amount: this.overview.inView(view).length };
    };
    return [
      list(
        'review',
        'Waiting for review',
        'review',
        waiting.length ? `oldest ${oldest(waiting, now)}` : 'all looked at',
      ),
      list('author', 'Waiting for author', 'pencil', mine ? `${mine} yours` : 'none yours'),
      list('stale', 'Stale', 'stale', `quiet for ${count(staleAfterDays, 'day')}`),
      list('blocked', 'Blocked', 'blocked', 'marked by you'),
    ];
  });
}

function oldest(prs: readonly PullRequest[], now: number): string {
  const [first] = prs.map((pr) => pr.createdAt).sort();
  return formatAge(first, now);
}
