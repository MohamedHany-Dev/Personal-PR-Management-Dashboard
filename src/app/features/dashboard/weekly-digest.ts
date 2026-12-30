import { Component, computed, inject, signal } from '@angular/core';

import { AppError } from '../../core/models';
import { NoticeStore } from '../../core/stores/notice.store';
import { count } from '../../core/text';
import { formatDuration } from '../../core/time';
import { Icon, IconName } from '../../shared/icon';
import { PrOverview } from '../pull-requests/overview';
import { Panel } from './panel';
import { nameOf } from './trend-charts';
import { Trends } from './trends';
import { WEEKS } from './weeks';

const NOT_COPIED: AppError = { kind: 'internal', message: 'The digest could not be copied.', retryAt: null };

/** The last seven days in a few numbers, to look at or to pass on. */
@Component({
  selector: 'app-weekly-digest',
  imports: [Icon, Panel],
  templateUrl: './weekly-digest.html',
  styleUrl: './weekly-digest.css',
})
export class WeeklyDigest {
  private readonly overview = inject(PrOverview);
  private readonly trends = inject(Trends);
  private readonly notices = inject(NoticeStore);

  private readonly week = computed(() => this.trends.weeks()[WEEKS - 1]);
  protected readonly range = computed(() => nameOf(this.week()));
  protected readonly merged = computed(() => this.week().merged);

  /** Compared with the seven days before. */
  protected readonly change = computed((): { id: string; icon: IconName; text: string } => {
    const change = this.merged() - this.trends.weeks()[WEEKS - 2].merged;
    if (!change) return { id: 'same', icon: 'arrow', text: 'as many as the week before' };
    return change > 0
      ? { id: 'more', icon: 'trend-up', text: `${change} more than the week before` }
      : { id: 'fewer', icon: 'trend-down', text: `${-change} fewer than the week before` };
  });

  protected readonly open = computed(() => this.overview.inView('all').length);
  protected readonly drafts = computed(() => this.overview.inView('drafts').length);
  protected readonly draftsText = computed(() => (this.drafts() ? count(this.drafts(), 'draft') : ''));
  protected readonly cycleTime = computed(() => describe(this.week().cycleTime));
  protected readonly firstReview = computed(() => describe(this.trends.firstReview()));

  protected readonly isCopied = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected async copy() {
    clearTimeout(this.timer);
    try {
      await navigator.clipboard.writeText(this.asText());
      this.isCopied.set(true);
      this.timer = setTimeout(() => this.isCopied.set(false), 2500);
    } catch {
      this.isCopied.set(false);
      this.notices.error(NOT_COPIED);
    }
  }

  /** For a chat or a mail. */
  private asText(): string {
    const drafts = this.drafts();
    return [
      `Pull requests, ${this.range()}`,
      `• Merged: ${this.merged()} (${this.change().text})`,
      `• Open: ${this.open()}${drafts ? `, ${drafts} of them ${drafts === 1 ? 'a draft' : 'drafts'}` : ''}`,
      `• Average cycle time: ${this.cycleTime() ?? 'none merged'}`,
      `• Average time to first review: ${this.firstReview() ?? 'none reviewed'}`,
    ].join('\n');
  }
}

function describe(length: number | null): string | null {
  return length === null ? null : formatDuration(length);
}
