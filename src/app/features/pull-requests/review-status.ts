import { Component, computed, input } from '@angular/core';

import { PullRequest, ReviewStatus } from '../../core/models';
import { Icon, IconName } from '../../shared/icon';
import { REVIEW_STATUSES } from './names';

const ICONS: Record<ReviewStatus, IconName> = {
  pending: 'pending',
  commented: 'comment',
  changes_requested: 'changes',
  approved: 'approved',
};

/** Where the review stands. A draft says so, and adds the review only if there has been one. */
@Component({
  selector: 'app-review-status',
  imports: [Icon],
  template: `
    @if (pr().isDraft) {
      <span class="draft"><app-icon name="draft" />Draft</span>
    }
    @if (status(); as status) {
      <span [class]="status.id"><app-icon [name]="status.icon" />{{ status.name }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    span {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .draft app-icon {
      color: var(--draft);
    }
    .pending app-icon {
      color: var(--pending);
    }
    .commented app-icon {
      color: var(--commented);
    }
    .changes_requested app-icon {
      color: var(--changes);
    }
    .approved app-icon {
      color: var(--approved);
    }
  `,
})
export class ReviewStatusBadge {
  readonly pr = input.required<PullRequest>();

  protected readonly status = computed(() => {
    const { isDraft, reviewStatus } = this.pr();
    if (isDraft && reviewStatus === 'pending') return null;
    return { ...REVIEW_STATUSES.find((status) => status.id === reviewStatus)!, icon: ICONS[reviewStatus] };
  });
}
