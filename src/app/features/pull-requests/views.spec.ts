import { NOW, hoursAgo, pullRequest } from '../../testing/fixtures';
import { PR_VIEWS, ViewId, matchesView } from './views';

const context = { now: NOW, staleAfterDays: 7 };

function viewsOf(overrides: Parameters<typeof pullRequest>[0]): ViewId[] {
  const pr = pullRequest(overrides);
  return PR_VIEWS.map((view) => view.id).filter((id) => matchesView(pr, id, context));
}

describe('views', () => {
  it('puts a fresh teammate PR under all, team and waiting for review', () => {
    expect(viewsOf({})).toEqual(['all', 'team', 'review']);
  });

  it('separates my PRs from the team’s', () => {
    expect(viewsOf({ isMine: true })).toEqual(['all', 'mine', 'review']);
  });

  it('follows whose turn it is', () => {
    const turn = { waitingForReview: false, waitingForAuthor: true, waitingForMe: true };
    expect(viewsOf({ isMine: true, reviewStatus: 'changes_requested', attention: turn })).toEqual([
      'all',
      'mine',
      'my-turn',
      'author',
      'changes',
    ]);
  });

  it('lists approved, draft and blocked PRs', () => {
    const nobody = { waitingForReview: false };
    expect(viewsOf({ reviewStatus: 'approved', attention: nobody })).toContain('approved');
    expect(viewsOf({ isDraft: true, attention: nobody })).toEqual(['all', 'team', 'drafts']);
    expect(viewsOf({ local: { isBlocked: true } })).toContain('blocked');
  });

  it('calls a PR stale from the chosen number of days without activity', () => {
    expect(viewsOf({ updatedAt: hoursAgo(7 * 24) })).toContain('stale');
    expect(viewsOf({ updatedAt: hoursAgo(7 * 24 - 1) })).not.toContain('stale');
  });
});
