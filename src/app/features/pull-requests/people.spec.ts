import { pullRequest } from '../../testing/fixtures';
import { peopleWithOpenPrs } from './people';

describe('people', () => {
  it('counts each author’s PRs and repositories, busiest first', () => {
    const people = peopleWithOpenPrs([
      pullRequest({ author: 'ben', repositoryId: 1 }),
      pullRequest({ author: 'ana', repositoryId: 1 }),
      pullRequest({ author: 'ana', repositoryId: 2 }),
      pullRequest({ author: 'Ana', repositoryId: 2 }),
      pullRequest({ author: 'abe', repositoryId: 3 }),
      pullRequest({ author: null }),
    ]);
    expect(people).toEqual([
      { login: 'ana', count: 3, repositoryCount: 2 },
      { login: 'abe', count: 1, repositoryCount: 1 },
      { login: 'ben', count: 1, repositoryCount: 1 },
    ]);
  });
});
