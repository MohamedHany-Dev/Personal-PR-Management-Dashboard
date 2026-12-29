import { Priority, PullRequest, ReviewStatus } from '../../core/models';

export type SortColumn = 'priority' | 'title' | 'author' | 'repository' | 'status' | 'created' | 'updated';

export interface Sort {
  by: SortColumn;
  descending: boolean;
}

export const DEFAULT_SORT: Sort = { by: 'priority', descending: false };

const PRIORITY_RANK: Record<Priority, number> = { critical: 0, high: 1, medium: 2, low: 3, none: 4 };

/** Needs action first. */
const STATUS_RANK: Record<ReviewStatus, number> = { changes_requested: 0, pending: 1, commented: 2, approved: 3 };

type Compare = (a: PullRequest, b: PullRequest) => number;

const text = (a: string | null, b: string | null) =>
  (a ?? '').localeCompare(b ?? '', undefined, { sensitivity: 'base' });
const oldestFirst: Compare = (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
const byPriority: Compare = (a, b) => PRIORITY_RANK[a.local.priority] - PRIORITY_RANK[b.local.priority];

const COLUMNS: Record<SortColumn, Compare> = {
  priority: byPriority,
  title: (a, b) => text(a.title, b.title),
  author: (a, b) => text(a.author, b.author),
  repository: (a, b) => text(a.repository, b.repository),
  status: (a, b) => STATUS_RANK[a.reviewStatus] - STATUS_RANK[b.reviewStatus],
  created: oldestFirst,
  updated: (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt),
};

/** Ties are broken by age, oldest first, whichever way the column runs. */
export function sortPullRequests(prs: readonly PullRequest[], sort: Sort): PullRequest[] {
  const direction = sort.descending ? -1 : 1;
  return [...prs].sort((a, b) => direction * COLUMNS[sort.by](a, b) || oldestFirst(a, b));
}

/** The review queue: what waits for me, then by priority, then oldest first. */
export function sortForReview(prs: readonly PullRequest[]): PullRequest[] {
  const mineFirst: Compare = (a, b) => Number(b.attention.waitingForMe) - Number(a.attention.waitingForMe);
  return [...prs].sort((a, b) => mineFirst(a, b) || byPriority(a, b) || oldestFirst(a, b));
}
