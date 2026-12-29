import { TestBed } from '@angular/core/testing';

import { pullRequest } from '../../testing/fixtures';
import { Backend } from '../backend/backend';
import { FakeBackend } from '../backend/fake-backend';
import { ConnectionStore } from './connection.store';
import { PullRequestStore } from './pull-requests.store';

describe('ConnectionStore', () => {
  let backend: FakeBackend;
  let store: ConnectionStore;
  let pullRequests: PullRequestStore;

  beforeEach(async () => {
    backend = new FakeBackend();
    backend.prs = [pullRequest({ id: 1, author: 'mona', isMine: true })];
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: backend }] });
    store = TestBed.inject(ConnectionStore);
    pullRequests = TestBed.inject(PullRequestStore);
    await Promise.all([store.load(), pullRequests.load()]);
  });

  it('keeps the pull requests but calls none of them mine once disconnected', async () => {
    expect(pullRequests.items()[0].isMine).toBe(true);
    await store.disconnect();
    expect(store.connection().isConnected).toBe(false);
    expect(pullRequests.items().map((pr) => pr.isMine)).toEqual([false]);
  });

  it('knows which pull requests are mine again after connecting', async () => {
    await store.disconnect();
    expect(await store.connect('a token')).toBeNull();
    expect(pullRequests.items()[0].isMine).toBe(true);
  });

  it('says why a token was refused, and stays as it was', async () => {
    await store.disconnect();
    expect((await store.connect('wrong'))?.kind).toBe('unauthorized');
    expect(store.connection().isConnected).toBe(false);
  });
});
