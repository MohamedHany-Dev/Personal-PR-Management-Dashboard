import { TestBed } from '@angular/core/testing';

import { Backend } from '../backend/backend';
import { FakeBackend } from '../backend/fake-backend';
import { past, pullRequest } from '../../testing/fixtures';
import { AccessibleRepository } from '../models';
import { ActivityStore } from './activity.store';
import { HistoryStore } from './history.store';
import { NoticeStore } from './notice.store';
import { PullRequestStore } from './pull-requests.store';
import { RepositoryStore } from './repositories.store';

function repository(id: number, owner: string, name: string): AccessibleRepository {
  return { id, owner, name, isPrivate: true, isArchived: false };
}

describe('RepositoryStore', () => {
  let backend: FakeBackend;
  let store: RepositoryStore;

  beforeEach(async () => {
    vi.useFakeTimers();
    backend = new FakeBackend();
    backend.accessible = [repository(1, 'acme', 'api'), repository(2, 'acme', 'web'), repository(3, 'labs', 'tools')];
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: backend }] });
    store = TestBed.inject(RepositoryStore);
    await store.load();
    await store.loadAccessible();
  });

  afterEach(() => vi.useRealTimers());

  const monitored = () =>
    store
      .monitored()
      .map((r) => r.id)
      .sort();

  it('selects many repositories in one go and syncs once', async () => {
    await store.setMonitored(store.accessible(), true);
    expect(monitored()).toEqual([1, 2, 3]);
    expect(store.isMonitored(3)).toBe(true);

    await store.setMonitored([backend.accessible[0]], false);
    expect(monitored()).toEqual([2, 3]);

    await vi.advanceTimersByTimeAsync(2000);
    expect(backend.syncRequests).toBe(1);
  });

  it('does not sync when repositories are only removed', async () => {
    await store.setMonitored([backend.accessible[0]], false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(backend.syncRequests).toBe(0);
  });

  it('takes the pull requests of a deselected repository off the list at once', async () => {
    backend.prs = [pullRequest({ id: 1, repositoryId: 1 }), pullRequest({ id: 2, repositoryId: 2 })];
    backend.activity = [
      {
        kind: 'opened',
        at: '2026-12-29T11:00:00Z',
        actor: 'ana',
        pullRequestId: 1,
        number: 101,
        title: 'Improve caching',
        repository: 'acme/api',
      },
    ];
    backend.past = [past()];
    const pullRequests = TestBed.inject(PullRequestStore);
    const activity = TestBed.inject(ActivityStore);
    const history = TestBed.inject(HistoryStore);
    await store.setMonitored(store.accessible(), true);
    expect(pullRequests.items().map((pr) => pr.id)).toEqual([1, 2]);
    expect(history.items()).toHaveLength(1);

    await store.setMonitored([backend.accessible[0]], false);
    expect(pullRequests.items().map((pr) => pr.id)).toEqual([2]);

    await store.setMonitored([backend.accessible[1], backend.accessible[2]], false);
    expect(activity.items()).toEqual([]);
    expect(history.items()).toEqual([]);
  });

  it('reports a failure and keeps the previous selection', async () => {
    await store.setMonitored([backend.accessible[0]], true);
    backend.failNextWith = { kind: 'storage', message: 'The disk is full.', retryAt: null };
    await store.setMonitored([backend.accessible[1]], true);
    expect(monitored()).toEqual([1]);
    expect(TestBed.inject(NoticeStore).notices()[0].message).toBe('The disk is full.');
  });

  it('keeps the reason when the list cannot be loaded', async () => {
    backend.failNextWith = { kind: 'offline', message: 'PRFlow could not reach GitHub.', retryAt: null };
    await store.loadAccessible();
    expect(store.accessibleError()?.kind).toBe('offline');
    expect(store.accessible().length).toBe(3);
  });
});
