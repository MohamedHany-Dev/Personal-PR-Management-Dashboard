import { TestBed } from '@angular/core/testing';

import { pullRequest } from '../../testing/fixtures';
import { Backend } from '../backend/backend';
import { FakeBackend } from '../backend/fake-backend';
import { PullRequestStore } from './pull-requests.store';
import { SyncStore } from './sync.store';

describe('SyncStore', () => {
  let backend: FakeBackend;
  let store: SyncStore;
  let shown: () => number[];

  beforeEach(async () => {
    backend = new FakeBackend();
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: backend }] });
    store = TestBed.inject(SyncStore);
    const pullRequests = TestBed.inject(PullRequestStore);
    shown = () => pullRequests.items().map((pr) => pr.id);
    await store.start();
  });

  it('shows new pull requests as each repository finishes, not only at the end', async () => {
    backend.report({ isRunning: true, done: 0, total: 2, currentRepository: 'acme/api' });
    expect(store.status().currentRepository).toBe('acme/api');

    backend.prs = [pullRequest({ id: 1 })];
    backend.report({ done: 1, currentRepository: 'acme/web' });
    await vi.waitFor(() => expect(shown()).toEqual([1]));

    backend.prs = [pullRequest({ id: 1 }), pullRequest({ id: 2 })];
    backend.report({ isRunning: false, done: 2, currentRepository: null });
    await vi.waitFor(() => expect(shown()).toEqual([1, 2]));
  });

  it('asks for a sync', async () => {
    await store.syncNow();
    expect(backend.syncRequests).toBe(1);
  });
});
