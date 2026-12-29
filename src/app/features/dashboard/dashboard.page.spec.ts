import { FakeBackend } from '../../core/backend/fake-backend';
import { DISCONNECTED } from '../../core/models';
import { AppDriver, text } from '../../testing/app-driver';
import { hoursAgo, monitored, pullRequest, reviewer } from '../../testing/fixtures';

const waiting = { waitingForReview: true, waitingForAuthor: false, waitingForMe: false };

function busy(backend: FakeBackend) {
  backend.monitored = monitored('acme/api', 'acme/web');
  backend.status = { ...backend.status, lastSuccessAt: hoursAgo(1) };
  backend.prs = [
    pullRequest({
      id: 1,
      title: 'Old and quiet',
      createdAt: hoursAgo(400),
      updatedAt: hoursAgo(300),
      attention: waiting,
    }),
    pullRequest({ id: 2, title: 'Asked me', createdAt: hoursAgo(5), attention: { ...waiting, waitingForMe: true } }),
    pullRequest({
      id: 3,
      title: 'Mine, to be changed',
      author: 'mona',
      isMine: true,
      createdAt: hoursAgo(50),
      reviewStatus: 'changes_requested',
      attention: { waitingForReview: false, waitingForAuthor: true, waitingForMe: true },
    }),
    pullRequest({
      id: 4,
      title: 'Urgent',
      createdAt: hoursAgo(3),
      reviewers: [reviewer('bob'), reviewer('carl')],
      attention: waiting,
      local: { priority: 'critical', isBlocked: true },
    }),
    pullRequest({
      id: 5,
      title: 'Approved one',
      reviewStatus: 'approved',
      attention: { ...waiting, waitingForReview: false },
    }),
  ];
}

const items = (region: HTMLElement) => [...region.querySelectorAll('li')].map(text);

describe('the dashboard', () => {
  it('sums up what is open, and each number opens its list', async () => {
    const app = await AppDriver.open('/dashboard', busy);
    const cards = text(app.region('Overview')!);
    for (const card of ['Open 5', 'Waiting for review 3', 'Waiting for author 1', 'Stale 1', 'Blocked 1']) {
      expect(cards).toContain(card);
    }
    await app.click(app.link(/^Blocked/, app.region('Overview')!));
    expect(app.path).toBe('/prs/blocked');
    expect(app.titles).toEqual(['Urgent']);
  });

  it('starts with how many are waiting for me', async () => {
    const app = await AppDriver.open('/dashboard', busy);
    expect(app.heading).toBe('2 pull requests are waiting for you');
    await app.click(app.link('Show them', app.main));
    expect(app.path).toBe('/prs/my-turn');
  });

  it('says so when nothing is waiting for me', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      busy(backend);
      backend.prs = [pullRequest({ id: 1, title: 'Old and quiet' })];
    });
    expect(app.heading).toBe('Nothing is waiting for you');
    expect(app.has('link', 'Show them', app.main)).toBe(false);
  });

  it('sums nothing up before the first sync has brought an answer', async () => {
    const app = await AppDriver.open(
      '/dashboard',
      (backend) => (backend.monitored = monitored('acme/api', 'acme/web')),
    );
    expect(app.heading).toBe('Getting your pull requests');
    expect(app.region('Overview')).toBeNull();

    app.backend.report({ isRunning: true, done: 1, total: 2 });
    await app.settle();
    expect(app.heading).toBe('Getting your pull requests');
    expect(text(app.main)).toContain('1 of 2 repositories done');

    const error = { kind: 'offline', message: 'PRFlow could not reach GitHub.', retryAt: null } as const;
    app.backend.report({ isRunning: false, error });
    await app.settle();
    expect(app.heading).toBe('No pull requests yet');
    expect(text(app.main)).toContain('PRFlow could not reach GitHub.');

    app.backend.report({ lastSuccessAt: hoursAgo(0), error: null });
    await app.settle();
    expect(app.heading).toBe('Nothing is waiting for you');
    expect(app.region('Overview')).not.toBeNull();
  });

  it('says what to do when no sync will come by itself', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      backend.monitored = monitored('acme/api');
      backend.preferences.syncIntervalMinutes = 0;
    });
    expect(app.heading).toBe('No pull requests yet');
    expect(text(app.main)).toContain('Press “Sync now” to get them.');
  });

  it('asks for an account when there is none to sync with', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      backend.monitored = monitored('acme/api');
      backend.account = DISCONNECTED;
    });
    expect(app.heading).toBe('No pull requests yet');
    expect(text(app.main)).toContain('Connect GitHub in the settings to get them.');
  });

  it('does not go on waiting when no repository could be synced', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      const error = { kind: 'forbidden', message: 'GitHub refused access.', retryAt: null } as const;
      backend.monitored = monitored('acme/api').map((repository) => ({ ...repository, error }));
    });
    expect(app.heading).toBe('No pull requests yet');
  });

  it('puts the review queue in order: mine first, then priority, then the oldest', async () => {
    const app = await AppDriver.open('/dashboard', busy);
    const queue = app.region('Review queue')!;
    const titles = [...queue.querySelectorAll('li a')].map(text);
    expect(titles).toEqual(['Mine, to be changed', 'Asked me', 'Urgent', 'Old and quiet']);

    const [mine, asked, urgent, quiet] = items(queue);
    expect(mine).toContain('Your answer is needed');
    expect(asked).toContain('Your review is requested');
    expect(urgent).toContain('Waiting for bob and 1 more');
    expect(quiet).toContain('No reviewer yet');

    await app.click(app.link('Urgent', queue));
    expect(app.path).toBe('/prs/all?pr=4');
    expect(text(app.region('Details')!)).toContain('Urgent');
  });

  it('shows the start of a long queue and leads to the rest', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      busy(backend);
      backend.prs = Array.from({ length: 12 }, (_, index) => pullRequest({ id: index + 1, attention: waiting }));
    });
    const queue = app.region('Review queue')!;
    expect(items(queue)).toHaveLength(8);
    await app.click(app.link('All 12 waiting for review', queue));
    expect(app.path).toBe('/prs/review');
  });

  it('lists due and coming follow-ups, the most overdue first', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      busy(backend);
      backend.prs[0].local.followUpAt = hoursAgo(-48);
      backend.prs[1].local.followUpAt = hoursAgo(2);
      backend.prs[2].local.followUpAt = hoursAgo(30);
    });
    const followUps = items(app.region('Follow-ups')!);
    expect(followUps[0]).toContain('Mine, to be changed');
    expect(followUps[0]).toContain('Due 1 day ago');
    expect(followUps[1]).toContain('Asked me');
    expect(followUps[2]).toContain('Due in 2 days');
  });

  it('tells what happened lately, also for pull requests that are closed by now', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      busy(backend);
      const about = { repository: 'acme/api', number: 12 };
      backend.activity = [
        { ...about, kind: 'approved', at: hoursAgo(1), actor: 'bob', pullRequestId: 5, title: 'Approved one' },
        { ...about, kind: 'merged', at: hoursAgo(2), actor: null, pullRequestId: 99, title: 'Long gone' },
      ];
    });
    const activity = app.region('Recent activity')!;
    expect(items(activity)[0]).toBe('bob approved Approved one acme/api #12 · 1 hour ago');
    expect(items(activity)[1]).toBe('Merged Long gone acme/api #12 · 2 hours ago');

    await app.click(app.button('Long gone', activity));
    expect(app.backend.openedOnGitHub).toEqual([99]);
    await app.click(app.link('Approved one', activity));
    expect(app.path).toBe('/prs/all?pr=5');
  });
});

describe('the first run', () => {
  it('asks to connect, then to choose repositories, then shows the dashboard', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      backend.account = DISCONNECTED;
      backend.accessible = [
        { id: 1, owner: 'acme', name: 'api', isPrivate: true, isArchived: false },
        { id: 2, owner: 'labs', name: 'tools', isPrivate: false, isArchived: false },
      ];
      backend.prs = [pullRequest({ id: 1 })];
    });
    expect(app.heading).toBe('Connect PRFlow to GitHub');
    expect(app.region('Overview')).toBeNull();

    await app.type(app.field('Personal access token'), 'a token');
    await app.click(app.button('Connect'));
    expect(app.heading).toBe('Choose the repositories to follow');

    await app.click(app.button('Select all 2'));
    expect(app.backend.monitored.map((repository) => repository.name)).toEqual(['api', 'tools']);
    await app.click(app.button('Show my dashboard'));
    expect(app.region('Overview')).not.toBeNull();
  });

  it('can change to a token that covers more while choosing, and then goes on', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      backend.accessible = [{ id: 1, owner: 'acme', name: 'api', isPrivate: true, isArchived: false }];
    });
    await app.click(app.field(/^api/));
    await app.click(app.button('Use a classic token'));
    expect(app.heading).toBe('Use another token');
    expect(app.field(/^Several owners/).checked).toBe(true);
    await app.click(app.button('Cancel'));
    expect(app.heading).toBe('Choose the repositories to follow');

    await app.click(app.button('Use a classic token'));
    app.backend.accessible.push({ id: 2, owner: 'initech', name: 'payroll', isPrivate: true, isArchived: false });
    await app.type(app.field('Personal access token'), 'ghp_covers_all');
    await app.click(app.button('Connect'));
    expect(app.heading).toBe('Choose the repositories to follow');
    expect(app.field(/^api/).checked).toBe(true);
    expect(app.has('field', /^payroll/)).toBe(true);
  });

  it('keeps showing saved data when the account is disconnected later', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      busy(backend);
      backend.account = DISCONNECTED;
    });
    expect(app.region('Overview')).not.toBeNull();
  });
});
