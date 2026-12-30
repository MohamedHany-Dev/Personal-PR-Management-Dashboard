import { GitHubLabel, LocalData, MonitoredRepository, PastPullRequest, PullRequest, Reviewer } from '../core/models';

/** The moment every test runs at. */
export const NOW = Date.parse('2026-12-29T12:00:00Z');

export function hoursAgo(hours: number): string {
  return new Date(NOW - hours * 3_600_000).toISOString();
}

type Overrides = Partial<Omit<PullRequest, 'local' | 'attention'>> & {
  local?: Partial<LocalData>;
  attention?: Partial<PullRequest['attention']>;
};

let nextId = 1;

/** An open pull request by Ana in acme/api, five hours old, that nobody has looked at. */
export function pullRequest(overrides: Overrides = {}): PullRequest {
  const id = overrides.id ?? nextId++;
  const { local, attention, ...rest } = overrides;
  return {
    id,
    number: 100 + id,
    title: 'Improve caching',
    url: `https://github.com/acme/api/pull/${100 + id}`,
    repositoryId: 1,
    repository: 'acme/api',
    author: 'ana',
    isMine: false,
    isDraft: false,
    createdAt: hoursAgo(5),
    updatedAt: hoursAgo(1),
    headBranch: 'cache',
    baseBranch: 'main',
    labels: [],
    reviewStatus: 'pending',
    reviewers: [],
    ...rest,
    attention: { waitingForReview: true, waitingForAuthor: false, waitingForMe: false, ...attention },
    local: { priority: 'none', isBlocked: false, blockReason: '', notes: '', followUpAt: null, labelIds: [], ...local },
  };
}

export function reviewer(login: string, state: Reviewer['state'] = 'requested'): Reviewer {
  return { login, kind: 'user', isBot: false, state, reviewedAt: state === 'requested' ? null : hoursAgo(2) };
}

/** Merged yesterday, two days after it was opened, without a review. */
export function past(overrides: Partial<PastPullRequest> = {}): PastPullRequest {
  return { state: 'merged', createdAt: hoursAgo(72), closedAt: hoursAgo(24), firstReviewAt: null, ...overrides };
}

/** Labels on GitHub, all red. */
export function githubLabels(...names: string[]): GitHubLabel[] {
  return names.map((name) => ({ name, color: 'd73a4a' }));
}

/** Repositories 1, 2, 3 and so on, synchronized an hour ago. Names such as "acme/api". */
export function monitored(...names: string[]): MonitoredRepository[] {
  return names.map((full, index) => {
    const [owner, name] = full.split('/');
    return {
      id: index + 1,
      owner,
      name,
      isPrivate: true,
      openPullRequests: 0,
      hasHistory: true,
      lastSuccessAt: hoursAgo(1),
      error: null,
    };
  });
}
