import { TestBed } from '@angular/core/testing';

import { past } from '../../testing/fixtures';
import { Backend } from '../backend/backend';
import { FakeBackend } from '../backend/fake-backend';
import { HistoryStore } from './history.store';
import { NoticeStore } from './notice.store';

describe('HistoryStore', () => {
  let backend: FakeBackend;
  let store: HistoryStore;

  beforeEach(async () => {
    backend = new FakeBackend();
    backend.past = [past()];
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: backend }] });
    store = TestBed.inject(HistoryStore);
    await store.start();
  });

  it('reads the past at the start, and again whenever a sync has got on', async () => {
    expect(store.items()).toHaveLength(1);

    backend.past = [past(), past()];
    backend.report({ isRunning: true, done: 1, total: 2 });
    await vi.waitFor(() => expect(store.items()).toHaveLength(2));

    backend.past = [past(), past(), past()];
    backend.report({ isRunning: false, done: 2 });
    await vi.waitFor(() => expect(store.items()).toHaveLength(3));
  });

  it('keeps what it has when it cannot be read again, and says so', async () => {
    backend.history = () => Promise.reject({ kind: 'storage', message: 'The disk is full.', retryAt: null });
    await store.load();
    expect(store.items()).toHaveLength(1);
    expect(TestBed.inject(NoticeStore).notices()).toMatchObject([{ message: 'The disk is full.' }]);
  });
});
