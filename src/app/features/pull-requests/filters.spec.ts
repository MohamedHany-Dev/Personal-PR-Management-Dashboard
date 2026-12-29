import { NOW, githubLabels, hoursAgo, pullRequest, reviewer } from '../../testing/fixtures';
import { NO_FILTERS, PrFilters, activeFilterCount, applyFilters } from './filters';

function matching(prs: ReturnType<typeof pullRequest>[], filters: Partial<PrFilters>): number[] {
  return applyFilters(prs, { ...NO_FILTERS, ...filters }, NOW).map((pr) => pr.id);
}

describe('filters', () => {
  it('keeps everything when nothing is chosen', () => {
    expect(matching([pullRequest({ id: 1 }), pullRequest({ id: 2 })], {})).toEqual([1, 2]);
  });

  it('collects one person’s PRs from every repository', () => {
    const prs = [
      pullRequest({ id: 1, author: 'ana', repositoryId: 1, repository: 'acme/api' }),
      pullRequest({ id: 2, author: 'ben', repositoryId: 1, repository: 'acme/api' }),
      pullRequest({ id: 3, author: 'Ana', repositoryId: 2, repository: 'acme/web' }),
      pullRequest({ id: 4, author: 'ana', repositoryId: 3, repository: 'labs/tools' }),
      pullRequest({ id: 5, author: null }),
    ];
    expect(matching(prs, { authors: ['ANA'] })).toEqual([1, 3, 4]);
  });

  it('filters by repository, reviewer, status, priority, label and draft', () => {
    const plain = pullRequest({ id: 1 });
    const special = pullRequest({
      id: 2,
      repositoryId: 2,
      isDraft: true,
      reviewStatus: 'approved',
      reviewers: [reviewer('Ben', 'approved')],
      local: { priority: 'high', labelIds: [7, 8] },
    });
    const prs = [plain, special];
    expect(matching(prs, { repositoryIds: [2] })).toEqual([2]);
    expect(matching(prs, { reviewers: ['ben'] })).toEqual([2]);
    expect(matching(prs, { reviewStatuses: ['approved'] })).toEqual([2]);
    expect(matching(prs, { priorities: ['high'] })).toEqual([2]);
    expect(matching(prs, { labels: [8] })).toEqual([2]);
    expect(matching(prs, { draft: 'only' })).toEqual([2]);
    expect(matching(prs, { draft: 'exclude' })).toEqual([1]);
  });

  it('takes a label on GitHub or an own one, whatever the case', () => {
    const prs = [
      pullRequest({ id: 1, local: { labelIds: [7] } }),
      pullRequest({ id: 2, labels: githubLabels('Bug', 'ui') }),
      pullRequest({ id: 3, labels: githubLabels('bug') }),
      pullRequest({ id: 4, labels: githubLabels('docs') }),
      pullRequest({ id: 5 }),
    ];
    expect(matching(prs, { labels: ['bug'] })).toEqual([2, 3]);
    expect(matching(prs, { labels: [7, 'docs'] })).toEqual([1, 4]);
  });

  it('groups age as under a day, one to two days, and more than two days', () => {
    const prs = [23.9, 24, 48, 48.1].map((hours, i) => pullRequest({ id: i + 1, createdAt: hoursAgo(hours) }));
    expect(matching(prs, { age: 'under-1d' })).toEqual([1]);
    expect(matching(prs, { age: '1-2d' })).toEqual([2, 3]);
    expect(matching(prs, { age: 'over-2d' })).toEqual([4]);
  });

  it('combines filters: any choice within one, all of them together', () => {
    const prs = [
      pullRequest({ id: 1, author: 'ana', local: { priority: 'high' } }),
      pullRequest({ id: 2, author: 'ben', local: { priority: 'high' } }),
      pullRequest({ id: 3, author: 'ana', local: { priority: 'low' } }),
      pullRequest({ id: 4, author: 'eve', local: { priority: 'high' } }),
    ];
    expect(matching(prs, { authors: ['ana', 'ben'], priorities: ['high'] })).toEqual([1, 2]);
  });

  it('searches title, author, repository and number', () => {
    const prs = [
      pullRequest({ id: 1, number: 12, title: 'Fix login redirect', author: 'ana', repository: 'acme/api' }),
      pullRequest({ id: 2, number: 120, title: 'Add dark theme', author: 'ben', repository: 'acme/web' }),
    ];
    expect(matching(prs, { search: 'LOGIN' })).toEqual([1]);
    expect(matching(prs, { search: 'ben' })).toEqual([2]);
    expect(matching(prs, { search: 'acme/web' })).toEqual([2]);
    expect(matching(prs, { search: '#12' })).toEqual([1]);
    expect(matching(prs, { search: '12' })).toEqual([1, 2]);
    expect(matching(prs, { search: 'redirect fix' })).toEqual([1]);
    expect(matching(prs, { search: 'login ben' })).toEqual([]);
    expect(matching(prs, { search: '   ' })).toEqual([1, 2]);
  });

  it('counts the filters in use, not the search', () => {
    expect(activeFilterCount(NO_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...NO_FILTERS, authors: ['a', 'b'], age: 'over-2d', draft: 'only', search: 'x' })).toBe(
      3,
    );
  });
});
