import { TestBed } from '@angular/core/testing';

import { pullRequest } from '../../testing/fixtures';
import { Backend } from '../backend/backend';
import { FakeBackend } from '../backend/fake-backend';
import { PullRequest } from '../models';
import { NoticeStore } from './notice.store';
import { PullRequestStore } from './pull-requests.store';

const DISK_FULL = { kind: 'storage', message: 'The disk is full.', retryAt: null } as const;

describe('PullRequestStore', () => {
  let backend: FakeBackend;
  let store: PullRequestStore;

  beforeEach(async () => {
    backend = new FakeBackend();
    backend.prs = [pullRequest({ id: 1 }), pullRequest({ id: 2 })];
    TestBed.configureTestingModule({ providers: [{ provide: Backend, useValue: backend }] });
    store = TestBed.inject(PullRequestStore);
    expect(store.isLoaded()).toBe(false);
    await store.load();
  });

  const local = (id: number) => store.find(id)!.local;

  it('shows a change at once and saves it', async () => {
    const saving = store.setPriority(1, 'high');
    expect(local(1).priority).toBe('high');
    await saving;
    expect(backend.prs[0].local.priority).toBe('high');
    expect(local(2).priority).toBe('none');
  });

  it('saves notes, blocked reason, follow-up and labels', async () => {
    await store.setNotes(1, 'Ask Ben');
    await store.setBlocked(1, 'Waiting for infra');
    await store.setFollowUp(1, '2026-12-31T08:00:00.000Z');
    await store.setLabels(1, [3, 4]);
    const expected = {
      priority: 'none',
      isBlocked: true,
      blockReason: 'Waiting for infra',
      notes: 'Ask Ben',
      followUpAt: '2026-12-31T08:00:00.000Z',
      labelIds: [3, 4],
    };
    expect(local(1)).toEqual(expected);
    expect(backend.prs[0].local).toEqual(expected);

    await store.setBlocked(1, null);
    expect(local(1)).toMatchObject({ isBlocked: false, blockReason: '' });
  });

  it('puts the old value back and says why when saving fails', async () => {
    await store.setNotes(1, 'first');
    backend.failNextWith = DISK_FULL;
    await store.setNotes(1, 'second');
    expect(local(1).notes).toBe('first');
    expect(
      TestBed.inject(NoticeStore)
        .notices()
        .map((n) => n.message),
    ).toEqual(['The disk is full.']);
  });

  it('puts back only the field that failed', async () => {
    backend.failNextWith = DISK_FULL;
    const failing = store.setPriority(1, 'high');
    await Promise.all([failing, store.setNotes(1, 'kept')]);
    expect(local(1)).toMatchObject({ priority: 'none', notes: 'kept' });
  });

  it('does not let a refresh that began before an edit undo it', async () => {
    let answer!: (prs: PullRequest[]) => void;
    const old = structuredClone(backend.prs);
    vi.spyOn(backend, 'pullRequests').mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));

    const refresh = store.load();
    const saving = store.setPriority(1, 'critical');
    answer(old); // what the database held before the edit
    await Promise.all([refresh, saving]);
    await vi.waitFor(() => expect(local(1).priority).toBe('critical'));
    expect(store.find(1)!.local.priority).toBe('critical');
  });

  it('never ends up with an older list than the last one asked for', async () => {
    const answers: ((prs: PullRequest[]) => void)[] = [];
    vi.spyOn(backend, 'pullRequests').mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const refreshes = [store.load(), store.load()];
    answers.at(-1)!([pullRequest({ id: 1 }), pullRequest({ id: 9 })]);
    answers.at(0)!([pullRequest({ id: 1 })]);
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers.at(-1)!([pullRequest({ id: 1 }), pullRequest({ id: 9 })]);
    await Promise.all(refreshes);
    expect(store.items().map((pr) => pr.id)).toEqual([1, 9]);
  });

  it('picks up what a refresh during a save would have brought', async () => {
    const saving = store.setPriority(1, 'low');
    backend.prs = [...backend.prs, pullRequest({ id: 3 })];
    await Promise.all([store.load(), saving]);
    await vi.waitFor(() => expect(store.items().map((pr) => pr.id)).toEqual([1, 2, 3]));
    expect(local(1).priority).toBe('low');
  });
});
