import { Component, ElementRef, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Clock } from '../../core/clock';
import { PullRequest } from '../../core/models';
import { PullRequestStore } from '../../core/stores/pull-requests.store';
import { formatDateTime, formatRelative } from '../../core/time';
import { Autosave } from '../../shared/autosave';
import { Avatar } from '../../shared/avatar';
import { GitHubLabelChip } from '../../shared/github-label';
import { Icon } from '../../shared/icon';
import { FollowUpEditor } from './follow-up-editor';
import { LabelPicker } from './label-picker';
import { describeReviewer } from './names';
import { PriorityPicker } from './priority-picker';
import { ReviewStatusBadge } from './review-status';

/** One pull request: what GitHub knows, and below it what the user adds. Made anew for each pull request. */
@Component({
  selector: 'app-pull-request-details',
  imports: [
    Autosave,
    Avatar,
    FollowUpEditor,
    GitHubLabelChip,
    Icon,
    LabelPicker,
    PriorityPicker,
    ReviewStatusBadge,
    RouterLink,
  ],
  templateUrl: './pull-request-details.html',
  styleUrl: './pull-request-details.css',
})
export class PullRequestDetails {
  readonly pr = input.required<PullRequest>();
  /** Whether the focus moves here once it is on screen. */
  readonly takesFocus = input(false);
  readonly closed = output<void>();
  readonly openOnGitHub = output<void>();

  protected readonly store = inject(PullRequestStore);
  protected readonly now = inject(Clock).now;
  protected readonly describeReviewer = describeReviewer;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatRelative = formatRelative;

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  constructor() {
    afterNextRender(() => {
      if (this.takesFocus()) this.focus();
    });
  }

  focus() {
    this.heading().nativeElement.focus();
  }

  contains(element: Element): boolean {
    return this.element.contains(element);
  }

  protected setBlocked(isBlocked: boolean) {
    void this.store.setBlocked(this.pr().id, isBlocked ? '' : null);
  }

  protected setReason(reason: string) {
    if (this.pr().local.isBlocked) void this.store.setBlocked(this.pr().id, reason);
  }
}
