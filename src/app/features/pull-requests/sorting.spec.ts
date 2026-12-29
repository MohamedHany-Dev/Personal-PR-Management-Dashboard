import { hoursAgo, pullRequest } from '../../testing/fixtures';
import { sortForReview, sortPullRequests } from './sorting';

const ids = (prs: { id: number }[]) => prs.map((pr) => pr.id);

describe('sorting', () => {
  it('orders by priority from critical to none, oldest first within one', () => {
    const prs = [
      pullRequest({ id: 1, local: { priority: 'none' } }),
      pullRequest({ id: 2, local: { priority: 'low' } }),
      pullRequest({ id: 3, local: { priority: 'critical' } }),
      pullRequest({ id: 4, local: { priority: 'high' }, createdAt: hoursAgo(1) }),
      pullRequest({ id: 5, local: { priority: 'high' }, createdAt: hoursAgo(9) }),
      pullRequest({ id: 6, local: { priority: 'medium' } }),
    ];
    expect(ids(sortPullRequests(prs, { by: 'priority', descending: false }))).toEqual([3, 5, 4, 6, 2, 1]);
  });

  it('orders by each column in both directions', () => {
    const a = pullRequest({
      id: 1,
      title: 'apple',
      author: 'zoe',
      repository: 'acme/web',
      createdAt: hoursAgo(9),
      updatedAt: hoursAgo(1),
      reviewStatus: 'approved',
    });
    const b = pullRequest({
      id: 2,
      title: 'Banana',
      author: 'Ana',
      repository: 'acme/api',
      createdAt: hoursAgo(3),
      updatedAt: hoursAgo(2),
      reviewStatus: 'changes_requested',
    });
    const order = (by: Parameters<typeof sortPullRequests>[1]['by'], descending = false) =>
      ids(sortPullRequests([a, b], { by, descending }));

    expect(order('title')).toEqual([1, 2]);
    expect(order('title', true)).toEqual([2, 1]);
    expect(order('author')).toEqual([2, 1]);
    expect(order('repository')).toEqual([2, 1]);
    expect(order('created')).toEqual([1, 2]);
    expect(order('updated')).toEqual([2, 1]);
    expect(order('updated', true)).toEqual([1, 2]);
    expect(order('status')).toEqual([2, 1]);
  });

  it('leaves the list it was given alone', () => {
    const prs = [pullRequest({ id: 2, title: 'b' }), pullRequest({ id: 1, title: 'a' })];
    sortPullRequests(prs, { by: 'title', descending: false });
    expect(ids(prs)).toEqual([2, 1]);
  });

  it('puts what waits for me first in the review queue, then priority, then age', () => {
    const prs = [
      pullRequest({ id: 1, local: { priority: 'critical' } }),
      pullRequest({ id: 2, attention: { waitingForMe: true }, createdAt: hoursAgo(2) }),
      pullRequest({ id: 3, createdAt: hoursAgo(50) }),
      pullRequest({ id: 4, attention: { waitingForMe: true }, createdAt: hoursAgo(8) }),
      pullRequest({ id: 5, createdAt: hoursAgo(4) }),
    ];
    expect(ids(sortForReview(prs))).toEqual([4, 2, 1, 3, 5]);
  });
});
