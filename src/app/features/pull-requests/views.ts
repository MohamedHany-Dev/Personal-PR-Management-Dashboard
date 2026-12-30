import { PullRequest } from '../../core/models';

export type ViewId =
  'all' | 'mine' | 'team' | 'review' | 'my-turn' | 'author' | 'approved' | 'changes' | 'drafts' | 'stale' | 'blocked';

export interface ViewContext {
  now: number;
  staleAfterDays: number;
}

export interface PrView {
  id: ViewId;
  title: string;
  /** One line under the page title that says which pull requests belong here. */
  description: string;
  /** What to say when none belong here. */
  empty: string;
  matches: (pr: PullRequest, context: ViewContext) => boolean;
}

const DAY = 86_400_000;

export const PR_VIEWS: readonly PrView[] = [
  {
    id: 'all',
    title: 'All open',
    description: 'Every open pull request from every repository you monitor.',
    empty: 'There are no open pull requests in the repositories you monitor.',
    matches: () => true,
  },
  {
    id: 'mine',
    title: 'My PRs',
    description: 'Pull requests you opened.',
    empty: 'You have no open pull requests.',
    matches: (pr) => pr.isMine,
  },
  {
    id: 'team',
    title: 'Team PRs',
    description: 'Pull requests opened by everyone else.',
    empty: 'Nobody else has an open pull request.',
    matches: (pr) => !pr.isMine,
  },
  {
    id: 'review',
    title: 'Waiting for review',
    description: 'Ready for review, and no one has approved or asked for changes yet.',
    empty: 'Nothing is waiting for a review.',
    matches: (pr) => pr.attention.waitingForReview,
  },
  {
    id: 'my-turn',
    title: 'Waiting for me',
    description: 'You were asked to review and have not answered yet, or your own pull request needs your answer.',
    empty: 'Nothing is waiting for you.',
    matches: (pr) => pr.attention.waitingForMe,
  },
  {
    id: 'author',
    title: 'Waiting for author',
    description: 'A reviewer asked for changes, or commented and nobody else is still asked.',
    empty: 'Nothing is waiting for its author.',
    matches: (pr) => pr.attention.waitingForAuthor,
  },
  {
    id: 'approved',
    title: 'Approved, not merged',
    description: 'At least one approval, and no open request for changes.',
    empty: 'No approved pull request is waiting to be merged.',
    matches: (pr) => pr.reviewStatus === 'approved',
  },
  {
    id: 'changes',
    title: 'Changes requested',
    description: 'A reviewer asked for changes and has not approved since.',
    empty: 'No pull request has changes requested.',
    matches: (pr) => pr.reviewStatus === 'changes_requested',
  },
  {
    id: 'drafts',
    title: 'Drafts',
    description: 'Not ready for review yet.',
    empty: 'There are no drafts.',
    matches: (pr) => pr.isDraft,
  },
  {
    id: 'stale',
    title: 'Stale',
    description: 'No activity on GitHub for a while. Change how long in Settings.',
    empty: 'Nothing is stale. Every open pull request had activity lately.',
    matches: isStale,
  },
  {
    id: 'blocked',
    title: 'Blocked',
    description: 'Pull requests you marked as blocked.',
    empty: 'You have not marked any pull request as blocked.',
    matches: (pr) => pr.local.isBlocked,
  },
];

export function isStale(pr: PullRequest, context: ViewContext): boolean {
  return context.now - Date.parse(pr.updatedAt) >= context.staleAfterDays * DAY;
}

export function findView(id: string): PrView | undefined {
  return PR_VIEWS.find((view) => view.id === id);
}

export function matchesView(pr: PullRequest, id: ViewId, context: ViewContext): boolean {
  return findView(id)!.matches(pr, context);
}
