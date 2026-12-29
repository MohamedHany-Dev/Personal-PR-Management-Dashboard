import { Priority, PullRequest, ReviewStatus } from '../../core/models';

export type AgeGroup = 'under-1d' | '1-2d' | 'over-2d';

/** One of the user's own labels by its id, or one from GitHub by its name in lower case. */
export type LabelKey = number | string;

export interface PrFilters {
  search: string;
  repositoryIds: readonly number[];
  authors: readonly string[];
  reviewers: readonly string[];
  reviewStatuses: readonly ReviewStatus[];
  priorities: readonly Priority[];
  labels: readonly LabelKey[];
  age: AgeGroup | null;
  draft: 'only' | 'exclude' | null;
}

/** Narrows nothing: every pull request passes. */
export const NO_FILTERS: PrFilters = {
  search: '',
  repositoryIds: [],
  authors: [],
  reviewers: [],
  reviewStatuses: [],
  priorities: [],
  labels: [],
  age: null,
  draft: null,
};

const DAY = 86_400_000;

/** Within one filter any choice is enough. Across filters, and for the search, all must hold. */
export function applyFilters(prs: readonly PullRequest[], filters: PrFilters, now: number): PullRequest[] {
  const authors = lowercased(filters.authors);
  const reviewers = lowercased(filters.reviewers);
  const terms = filters.search.toLowerCase().split(/\s+/).filter(Boolean);

  return prs.filter(
    (pr) =>
      isChosen(filters.repositoryIds, pr.repositoryId) &&
      (!authors.length || (pr.author !== null && authors.includes(pr.author.toLowerCase()))) &&
      (!reviewers.length || pr.reviewers.some((r) => reviewers.includes(r.login.toLowerCase()))) &&
      isChosen(filters.reviewStatuses, pr.reviewStatus) &&
      isChosen(filters.priorities, pr.local.priority) &&
      (!filters.labels.length || labelKeys(pr).some((key) => filters.labels.includes(key))) &&
      (filters.age === null || ageGroup(pr, now) === filters.age) &&
      (filters.draft === null || pr.isDraft === (filters.draft === 'only')) &&
      terms.every((term) => matchesTerm(pr, term)),
  );
}

/** How many filters narrow the list. The search is visible in its own box, so it is not counted. */
export function activeFilterCount(filters: PrFilters): number {
  const lists = [
    filters.repositoryIds,
    filters.authors,
    filters.reviewers,
    filters.reviewStatuses,
    filters.priorities,
    filters.labels,
  ];
  return lists.filter((list) => list.length > 0).length + [filters.age, filters.draft].filter((v) => v !== null).length;
}

function labelKeys(pr: PullRequest): LabelKey[] {
  return [...pr.labels.map(({ name }) => name.toLowerCase()), ...pr.local.labelIds];
}

function ageGroup(pr: PullRequest, now: number): AgeGroup {
  const age = now - Date.parse(pr.createdAt);
  return age < DAY ? 'under-1d' : age <= 2 * DAY ? '1-2d' : 'over-2d';
}

/** "#12" means exactly that pull request. "12" also finds 120, and titles that contain it. */
function matchesTerm(pr: PullRequest, term: string): boolean {
  if (/^#\d+$/.test(term)) {
    return pr.number === Number(term.slice(1));
  }
  return (
    pr.title.toLowerCase().includes(term) ||
    (pr.author ?? '').toLowerCase().includes(term) ||
    pr.repository.toLowerCase().includes(term) ||
    String(pr.number).startsWith(term)
  );
}

function isChosen<T>(choices: readonly T[], value: T): boolean {
  return choices.length === 0 || choices.includes(value);
}

function lowercased(values: readonly string[]): string[] {
  return values.map((value) => value.toLowerCase());
}
