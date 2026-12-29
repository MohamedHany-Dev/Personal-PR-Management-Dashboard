import { Component, computed, inject, input } from '@angular/core';

import { PullRequest } from '../../core/models';
import { LabelStore } from '../../core/stores/labels.store';
import { formatRelative } from '../../core/time';
import { Icon } from '../../shared/icon';
import { LabelChip } from '../../shared/label-chip';
import { PrOverview } from './overview';

/** What the user added to a pull request, in short: blocked, follow-up, labels, notes. */
@Component({
  selector: 'app-local-marks',
  imports: [Icon, LabelChip],
  template: `
    @if (pr().local.isBlocked) {
      <span class="mark blocked" [title]="pr().local.blockReason"><app-icon name="blocked" />Blocked</span>&ngsp;
    }
    @if (followUp(); as followUp) {
      <span class="mark" [class.due]="followUp.isDue"><app-icon name="bell" />{{ followUp.text }}</span
      >&ngsp;
    }
    @for (label of labels(); track label.id) {
      <app-label-chip [label]="label" />&ngsp;
    }
    @if (pr().local.notes) {
      <span class="note" [title]="pr().local.notes"
        ><app-icon name="note" /><span class="visually-hidden">Has notes</span></span
      >
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .mark {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 0 7px 0 5px;
      border: 1px solid var(--paper-line);
      border-radius: 10px;
      background: var(--paper);
      color: var(--ink);
      font-size: 0.71875rem;
      line-height: 18px;
      white-space: nowrap;
      --icon-size: 12px;
    }
    .mark app-icon,
    .note {
      color: var(--paper-ink);
    }
    .note {
      display: inline-flex;
      --icon-size: 14px;
    }
    .blocked app-icon {
      color: var(--changes);
    }
    .due app-icon {
      color: var(--pending);
    }
  `,
})
export class LocalMarks {
  readonly pr = input.required<PullRequest>();

  private readonly labelStore = inject(LabelStore);
  private readonly overview = inject(PrOverview);

  protected readonly labels = computed(() => {
    const byId = this.labelStore.byId();
    return this.pr().local.labelIds.flatMap((id) => byId.get(id) ?? []);
  });

  protected readonly followUp = computed(() => {
    const { followUpAt } = this.pr().local;
    if (followUpAt === null) return null;
    const { now } = this.overview.context();
    const isDue = Date.parse(followUpAt) <= now;
    return { isDue, text: isDue ? 'Follow-up due' : `Follow up ${formatRelative(followUpAt, now)}` };
  });
}
