import { Injectable, computed, inject } from '@angular/core';

import { Clock } from '../../core/clock';
import { HistoryStore } from '../../core/stores/history.store';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { WEEKS, averageFirstReview, weeksUntil } from './weeks';

/** What became of the pull requests of the last weeks, as the cards and charts of the dashboard show it. */
@Injectable({ providedIn: 'root' })
export class Trends {
  private readonly clock = inject(Clock);
  private readonly history = inject(HistoryStore).items;
  private readonly repositories = inject(RepositoryStore).monitored;

  /** Moves on once a day, and not every time the clock does. */
  private readonly today = computed(() => new Date(this.clock.now()).setHours(0, 0, 0, 0));

  readonly weeks = computed(() => weeksUntil(this.today(), this.history()));
  readonly merged = computed(() => this.weeks().reduce((sum, week) => sum + week.merged, 0));
  readonly closed = computed(() => this.weeks().reduce((sum, week) => sum + week.closed, 0));
  /** Of the last week. */
  readonly firstReview = computed(() => averageFirstReview(this.weeks()[WEEKS - 1], this.history()));

  /** The repositories whose past has not been read yet, so it is missing in all of this. */
  readonly missing = computed(() =>
    this.repositories().flatMap(({ owner, name, hasHistory }) => (hasHistory ? [] : [`${owner}/${name}`])),
  );
  readonly isKnown = computed(() => this.missing().length < this.repositories().length);
}
