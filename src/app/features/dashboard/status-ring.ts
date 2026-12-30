import { Component, computed, inject } from '@angular/core';

import { PrOverview } from '../pull-requests/overview';
import { Panel } from './panel';
import { Trends } from './trends';
import { WEEKS } from './weeks';

/** Per cent of the ring that stay free between two parts, and the least that can be seen of a part. */
const GAP = 1;
const LEAST = 0.8;

/** How many of the pull requests of the last weeks were merged, are open, or were closed. */
@Component({
  selector: 'app-status-ring',
  imports: [Panel],
  templateUrl: './status-ring.html',
  styleUrl: './status-ring.css',
})
export class StatusRing {
  private readonly overview = inject(PrOverview);
  private readonly trends = inject(Trends);

  protected readonly weeks = WEEKS;
  protected readonly total = computed(
    () => this.overview.inView('all').length + this.trends.merged() + this.trends.closed(),
  );
  protected readonly parts = computed(() => {
    const parts = [
      { id: 'merged', name: 'Merged', amount: this.trends.merged() },
      { id: 'opened', name: 'Open', amount: this.overview.inView('all').length },
      { id: 'closed', name: 'Closed', amount: this.trends.closed() },
    ];
    let start = 0;
    return parts.map((part) => {
      const share = this.total() ? (part.amount / this.total()) * 100 : 0;
      const length = part.amount === this.total() ? share : Math.max(share - GAP, LEAST);
      const drawn = { ...part, start, length: part.amount ? length : 0, share: asPercentage(share) };
      start += share;
      return drawn;
    });
  });
}

function asPercentage(share: number): string {
  return share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
}
