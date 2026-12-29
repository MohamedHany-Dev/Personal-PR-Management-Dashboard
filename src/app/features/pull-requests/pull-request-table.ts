import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { RouterLink } from '@angular/router';

import { GitHubLabel, Priority, PullRequest, Reviewer, ReviewerState } from '../../core/models';
import { formatAge, formatDateTime, formatDay, formatRelative } from '../../core/time';
import { Avatar } from '../../shared/avatar';
import { GitHubLabelChip } from '../../shared/github-label';
import { Icon, IconName } from '../../shared/icon';
import { PriorityBars } from '../../shared/priority-bars';
import { LocalMarks } from './local-marks';
import { PRIORITIES, describeReviewer } from './names';
import { PrOverview } from './overview';
import { ReviewStatusBadge } from './review-status';
import { Sort, SortColumn } from './sorting';
import { isStale } from './views';

const REVIEWER_ICONS: Record<ReviewerState, IconName> = {
  requested: 'pending',
  approved: 'approved',
  changes_requested: 'changes',
  commented: 'comment',
  dismissed: 'close',
};

/** Drawing a thousand rows takes over a second, so the rest follows while scrolling. */
const ROWS_AT_ONCE = 100;

/** The rows are plain table rows. The title in each is a button, and that is what the keyboard moves between. */
@Component({
  selector: 'app-pull-request-table',
  imports: [Avatar, GitHubLabelChip, Icon, LocalMarks, NgTemplateOutlet, PriorityBars, ReviewStatusBadge, RouterLink],
  templateUrl: './pull-request-table.html',
  styleUrl: './pull-request-table.css',
  host: { '(scroll)': 'onScroll()' },
})
export class PullRequestTable {
  readonly prs = input.required<readonly PullRequest[]>();
  /** Stays the same while new data comes in. When it changes, the table starts at the top again. */
  readonly list = input.required<unknown>();
  readonly selectedId = input.required<number | null>();
  readonly sort = input.required<Sort>();
  readonly sortChange = output<Sort>();
  /** A row was chosen. By keyboard, the focus should follow into the details. */
  readonly choose = output<{ id: number; byKeyboard: boolean }>();
  readonly openOnGitHub = output<number>();

  protected readonly context = inject(PrOverview).context;
  protected readonly formatAge = formatAge;
  protected readonly formatDateTime = formatDateTime;
  protected readonly formatDay = formatDay;
  protected readonly formatRelative = formatRelative;
  protected readonly describeReviewer = describeReviewer;
  protected readonly isStale = isStale;

  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly changeDetector = inject(ChangeDetectorRef);

  /** How many rows are drawn. */
  private readonly limit = linkedSignal<unknown, number>({ source: this.list, computation: () => ROWS_AT_ONCE });
  protected readonly drawn = computed(() => this.prs().slice(0, this.limit()));

  constructor() {
    effect(() => {
      this.list();
      this.element.scrollTop = 0;
    });
    afterNextRender(() => {
      const id = this.selectedId();
      if (id !== null) this.draw(id)?.scrollIntoView({ block: 'nearest' });
    });
  }

  /** The pull request whose row has the focus. */
  focusedId(): number | null {
    const row = document.activeElement?.closest<HTMLElement>('tr[data-id]');
    return row && this.element.contains(row) ? Number(row.dataset['id']) : null;
  }

  focusRow(id: number) {
    this.draw(id)?.querySelector<HTMLElement>('th button')?.focus();
  }

  contains(element: Element): boolean {
    return this.element.contains(element);
  }

  /** Draws more rows well before the last one comes into sight. */
  protected onScroll() {
    const { scrollHeight, scrollTop, clientHeight } = this.element;
    const below = scrollHeight - scrollTop - clientHeight;
    if (below <= 2 * clientHeight && this.limit() < this.prs().length) {
      this.limit.update((limit) => limit + ROWS_AT_ONCE);
    }
  }

  protected sortBy(by: SortColumn) {
    const sort = this.sort();
    const startsDescending = by === 'updated'; // the latest activity first
    this.sortChange.emit({ by, descending: sort.by === by ? !sort.descending : startsDescending });
  }

  protected direction(...columns: SortColumn[]): 'ascending' | 'descending' | null {
    const { by, descending } = this.sort();
    return columns.includes(by) ? (descending ? 'descending' : 'ascending') : null;
  }

  protected onRowClick(event: MouseEvent, id: number) {
    const control = (event.target as Element).closest('a, button');
    if (control && !control.classList.contains('title')) return;
    this.choose.emit({ id, byKeyboard: control !== null && event.detail === 0 });
  }

  protected priorityName(priority: Priority): string {
    return PRIORITIES.find(({ id }) => id === priority)!.name;
  }

  protected names(labels: readonly GitHubLabel[]): string {
    return labels.map(({ name }) => name).join(', ');
  }

  protected reviewerIcon(reviewer: Reviewer): IconName {
    return REVIEWER_ICONS[reviewer.state];
  }

  /** The row of a pull request, after drawing as many rows as that takes. */
  private draw(id: number): HTMLElement | null {
    const position = this.prs().findIndex((pr) => pr.id === id);
    if (position >= this.limit()) {
      this.limit.set(position + ROWS_AT_ONCE);
      this.changeDetector.detectChanges();
    }
    return this.element.querySelector(`tr[data-id="${id}"]`);
  }
}
