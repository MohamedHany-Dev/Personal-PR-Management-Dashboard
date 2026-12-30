import { PastPullRequest } from '../../core/models';

/** As many as the Rust side knows completely. */
export const WEEKS = 12;

/** Seven days of this PC's calendar, and what happened on them. */
export interface Week {
  /** Midnight at the start of the first and of the last day. */
  firstDay: number;
  lastDay: number;
  /** Midnight after the last day. */
  end: number;
  opened: number;
  merged: number;
  /** Without being merged. */
  closed: number;
  /** Average from opening to merging, for what was merged. Milliseconds, nights and weekends included. */
  cycleTime: number | null;
}

/** The last twelve weeks, the oldest first. The last one ends today, so none of them is half over. */
export function weeksUntil(now: number, pullRequests: readonly PastPullRequest[]): Week[] {
  const today = new Date(now);
  const midnight = (daysAgo: number) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo).getTime();
  const moments = pullRequests.map(({ state, createdAt, closedAt }) => ({
    isMerged: state === 'merged',
    opened: Date.parse(createdAt),
    ended: closedAt === null ? NaN : Date.parse(closedAt), // which is in no week
  }));

  return Array.from({ length: WEEKS }, (_, index) => {
    const age = 7 * (WEEKS - 1 - index);
    const [firstDay, lastDay, end] = [midnight(age + 6), midnight(age), midnight(age - 1)];
    const ended = moments.filter((pr) => isDuring(pr.ended, { firstDay, end }));
    const merged = ended.filter((pr) => pr.isMerged);
    return {
      firstDay,
      lastDay,
      end,
      opened: moments.filter((pr) => isDuring(pr.opened, { firstDay, end })).length,
      merged: merged.length,
      closed: ended.length - merged.length,
      cycleTime: average(merged.map((pr) => pr.ended - pr.opened)),
    };
  });
}

/**
 * Average from opening until someone else looked at it, for first reviews of this week. The Rust
 * side knows them for the last week only: older reviews may be missing.
 */
export function averageFirstReview(week: Week, pullRequests: readonly PastPullRequest[]): number | null {
  const lengths = pullRequests.flatMap(({ createdAt, firstReviewAt }) => {
    const reviewed = firstReviewAt === null ? NaN : Date.parse(firstReviewAt);
    return isDuring(reviewed, week) ? [reviewed - Date.parse(createdAt)] : [];
  });
  return average(lengths);
}

function isDuring(moment: number, { firstDay, end }: Pick<Week, 'firstDay' | 'end'>): boolean {
  return firstDay <= moment && moment < end;
}

function average(lengths: number[]): number | null {
  return lengths.length ? lengths.reduce((sum, length) => sum + length, 0) / lengths.length : null;
}
