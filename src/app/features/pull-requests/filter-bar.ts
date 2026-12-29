import { Component, ElementRef, computed, inject, input, model, viewChild } from '@angular/core';

import { PullRequest } from '../../core/models';
import { LabelStore } from '../../core/stores/labels.store';
import { Icon } from '../../shared/icon';
import { Choice, FilterMenu } from './filter-menu';
import { AgeGroup, LabelKey, NO_FILTERS, PrFilters, activeFilterCount, applyFilters } from './filters';
import { PRIORITIES, REVIEW_STATUSES } from './names';
import { PrOverview } from './overview';

const AGES: readonly { id: AgeGroup; name: string }[] = [
  { id: 'under-1d', name: 'Less than 24 hours' },
  { id: '1-2d', name: '1 to 2 days' },
  { id: 'over-2d', name: 'More than 2 days' },
];

/** Narrows the pull requests of a page. The choices are those that occur on it. */
@Component({
  selector: 'app-filter-bar',
  imports: [FilterMenu, Icon],
  template: `
    <label class="search">
      <span class="visually-hidden">Search pull requests</span>
      <app-icon name="search" />
      <input
        #search
        type="search"
        class="input"
        placeholder="Search title, author, repository or #number"
        [value]="filters().search"
        (input)="change({ search: search.value })"
      />
      <kbd aria-hidden="true">/</kbd>
    </label>
    <app-filter-menu
      label="Repository"
      [choices]="repositories()"
      [selected]="filters().repositoryIds"
      (selectedChange)="change({ repositoryIds: $event })"
    />
    @if (showAuthor()) {
      <app-filter-menu
        label="Author"
        [choices]="authors()"
        [selected]="filters().authors"
        (selectedChange)="change({ authors: $event })"
      />
    }
    <app-filter-menu
      label="Reviewer"
      [choices]="reviewers()"
      [selected]="filters().reviewers"
      (selectedChange)="change({ reviewers: $event })"
    />
    <app-filter-menu
      label="Review status"
      [choices]="statuses()"
      [selected]="filters().reviewStatuses"
      (selectedChange)="change({ reviewStatuses: $event })"
    />
    <app-filter-menu
      label="Priority"
      [choices]="priorities()"
      [selected]="filters().priorities"
      (selectedChange)="change({ priorities: $event })"
    />
    <app-filter-menu
      label="Label"
      [choices]="labels()"
      [selected]="filters().labels"
      (selectedChange)="change({ labels: $event })"
    />
    <app-filter-menu
      label="Age"
      [single]="true"
      [choices]="ages()"
      [selected]="one(filters().age)"
      (selectedChange)="change({ age: $event[0] ?? null })"
    />
    <app-filter-menu
      label="Draft"
      [single]="true"
      [choices]="drafts()"
      [selected]="one(filters().draft)"
      (selectedChange)="change({ draft: $event[0] ?? null })"
    />
    @if (isNarrowed()) {
      <p class="shown" role="status">{{ shown() }} of {{ prs().length }}</p>
      @if (shown() > 0) {
        <button type="button" class="button plain" (click)="filters.set(none)">Clear filters</button>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .search {
      position: relative;
      flex: 1 1 250px;
      max-width: 330px;
    }
    .search app-icon {
      position: absolute;
      left: 8px;
      top: 7px;
      color: var(--ink-faint);
    }
    .search .input {
      padding-inline: 30px 28px;
    }
    kbd {
      position: absolute;
      right: 8px;
      top: 6px;
      padding: 0 5px;
      border: 1px solid var(--line);
      border-radius: 3px;
      font: 0.6875rem/16px var(--font-mono);
      color: var(--ink-faint);
    }
    .search:focus-within kbd {
      display: none;
    }
    .shown {
      margin-left: 6px;
      color: var(--ink-soft);
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class FilterBar {
  /** Every pull request of the page, before filtering. */
  readonly prs = input.required<readonly PullRequest[]>();
  /** How many of them the filters leave. */
  readonly shown = input.required<number>();
  readonly showAuthor = input(true);
  readonly filters = model.required<PrFilters>();

  private readonly labelStore = inject(LabelStore);
  private readonly overview = inject(PrOverview);
  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');

  protected readonly none = NO_FILTERS;
  protected readonly isNarrowed = computed(
    () => activeFilterCount(this.filters()) > 0 || this.filters().search.trim() !== '',
  );

  protected readonly repositories = computed(() =>
    this.occurring((pr) => [{ value: pr.repositoryId, name: pr.repository }]),
  );
  protected readonly authors = computed(() =>
    this.occurring((pr) => (pr.author ? [{ value: pr.author, name: pr.author }] : [])),
  );
  protected readonly reviewers = computed(() =>
    this.occurring((pr) => pr.reviewers.map(({ login }) => ({ value: login, name: login }))),
  );
  protected readonly statuses = computed(() =>
    REVIEW_STATUSES.map(({ id, name }) => this.counted(id, name, { reviewStatuses: [id] })),
  );
  protected readonly priorities = computed(() =>
    PRIORITIES.map(({ id, name }) => this.counted(id, name, { priorities: [id] })),
  );
  protected readonly labels = computed((): Choice<LabelKey>[] => {
    const fromGitHub = this.occurring((pr) => pr.labels.map(({ name }) => ({ value: name.toLowerCase(), name })));
    const own = this.labelStore.labels().map(({ id, name }) => this.counted(id, name, { labels: [id] }));
    return [
      ...fromGitHub.map((choice) => ({ ...choice, group: 'From GitHub' })),
      ...own.map((choice) => ({ ...choice, group: 'Only on this PC' })),
    ];
  });
  protected readonly ages = computed(() => AGES.map(({ id, name }) => this.counted(id, name, { age: id })));
  protected readonly drafts = computed(() => [
    this.counted('only' as const, 'Only drafts', { draft: 'only' }),
    this.counted('exclude' as const, 'No drafts', { draft: 'exclude' }),
  ]);

  focusSearch() {
    this.search().nativeElement.focus();
    this.search().nativeElement.select();
  }

  protected change(change: Partial<PrFilters>) {
    this.filters.update((filters) => ({ ...filters, ...change }));
  }

  protected one<T>(value: T | null): T[] {
    return value === null ? [] : [value];
  }

  private counted<T>(value: T, name: string, filter: Partial<PrFilters>): Choice<T> {
    const count = applyFilters(this.prs(), { ...NO_FILTERS, ...filter }, this.overview.context().now).length;
    return { value, name, count };
  }

  /** The values found on the page, by name, each with how often it occurs. */
  private occurring<T>(pick: (pr: PullRequest) => { value: T; name: string }[]): Choice<T>[] {
    const choices = new Map<string | T, Choice<T>>();
    for (const { value, name } of this.prs().flatMap(pick)) {
      const key = typeof value === 'string' ? value.toLowerCase() : value; // logins ignore case
      const choice = choices.get(key) ?? { value, name, count: 0 };
      choices.set(key, { ...choice, count: choice.count + 1 });
    }
    return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}
