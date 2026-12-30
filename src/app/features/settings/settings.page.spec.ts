import { TestBed } from '@angular/core/testing';

import { FakeBackend } from '../../core/backend/fake-backend';
import { AccessibleRepository, DISCONNECTED, TokenKind } from '../../core/models';
import { RepositoryStore } from '../../core/stores/repositories.store';
import { AppDriver, text } from '../../testing/app-driver';
import { hoursAgo, monitored, pullRequest } from '../../testing/fixtures';

const repository = (id: number, owner: string, name: string, isArchived = false): AccessibleRepository => ({
  id,
  owner,
  name,
  isPrivate: true,
  isArchived,
});

function connected(backend: FakeBackend) {
  backend.accessible = [
    repository(1, 'acme', 'api'),
    repository(2, 'acme', 'web'),
    repository(3, 'labs', 'tools'),
    repository(4, 'labs', 'attic', true),
  ];
  backend.monitored = monitored('acme/api');
  backend.labelList = [
    { id: 1, name: 'Backend', color: 'blue' },
    { id: 2, name: 'Production', color: 'red' },
  ];
}

const using = (tokenKind: TokenKind) => (backend: FakeBackend) => {
  connected(backend);
  backend.account = { ...backend.account, tokenKind };
};

const chosen = (app: AppDriver) => app.backend.monitored.map((r) => r.id).sort();

describe('the GitHub account', () => {
  it('connects with a token, and clears the field right away', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      backend.account = DISCONNECTED;
    });
    const field = app.field('Personal access token');
    expect(field.type).toBe('password');
    await app.type(field, 'wrong');
    await app.click(app.button('Connect'));
    expect(text(app.region('GitHub account')!)).toContain('GitHub did not accept this token.');
    expect(app.field('Personal access token').value).toBe('');

    await app.type(app.field('Personal access token'), 'a token');
    await app.click(app.button('Connect'));
    expect(text(app.region('GitHub account')!)).toContain('Mona Lisa');
    expect(text(app.region('GitHub account')!)).toContain('mona');
    expect(app.has('field', 'Personal access token')).toBe(false);
  });

  it('asks whose repositories are wanted, and opens the page for the token that takes', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      backend.account = DISCONNECTED;
    });
    const account = app.region('GitHub account')!;
    expect(app.field(/^One owner/).checked).toBe(true);
    expect(text(account)).toContain('reading pull requests, nothing else');
    await app.click(app.button('Create a token on GitHub'));
    expect(app.backend.openedTokenPages).toEqual(['new_fine_grained']);

    await app.click(app.field(/^Several owners/));
    expect(text(account)).not.toContain('nothing else');
    expect(text(account)).toContain('whoever has that token can also change your repositories');
    expect(text(account)).toContain('“Configure SSO”');
    await app.click(app.button('Create a token on GitHub'));
    expect(app.backend.openedTokenPages).toEqual(['new_fine_grained', 'new_classic']);
  });

  it('suggests the same kind of token again when it is replaced', async () => {
    const app = await AppDriver.open('/settings', using('classic'));
    await app.click(app.button('Replace token'));
    expect(app.field(/^Several owners/).checked).toBe(true);
  });

  it('keeps the answer that was chosen when a sync ends meanwhile', async () => {
    const app = await AppDriver.open('/settings', using('fine_grained'));
    await app.click(app.button('Replace token'));
    await app.click(app.field(/^Several owners/));
    app.backend.report({ isRunning: true });
    app.backend.account = { ...app.backend.account }; // read anew after every sync
    app.backend.report({ isRunning: false, lastSuccessAt: hoursAgo(0) });
    await app.settle();
    expect(app.field(/^Several owners/).checked).toBe(true);
  });

  it('asks before it disconnects', async () => {
    const app = await AppDriver.open('/settings', connected);
    await app.click(app.button('Disconnect'));
    expect(app.backend.account.isConnected).toBe(true);
    await app.click(app.button('Keep it'));
    expect(app.backend.account.isConnected).toBe(true);

    await app.click(app.button('Disconnect'));
    await app.click(app.button('Yes, disconnect'));
    expect(app.backend.account.isConnected).toBe(false);
    expect(app.has('field', 'Personal access token')).toBe(true);
  });

  it('takes a new token while connected, or keeps the old one', async () => {
    const app = await AppDriver.open('/settings', connected);
    await app.click(app.button('Replace token'));
    await app.click(app.button('Cancel'));
    expect(app.has('field', 'Personal access token')).toBe(false);

    await app.click(app.button('Replace token'));
    const connect = vi.spyOn(app.backend, 'connect');
    await app.type(app.field('Personal access token'), 'new token');
    await app.click(app.button('Connect'));
    expect(connect).toHaveBeenCalledWith('new token');
    expect(app.has('field', 'Personal access token')).toBe(false);
  });
});

describe('the repositories', () => {
  const picker = (app: AppDriver) => app.region('Repositories')!;

  it('are chosen one by one', async () => {
    const app = await AppDriver.open('/settings', connected);
    expect(app.field(/^api/, picker(app)).checked).toBe(true);
    expect(app.field(/^web/, picker(app)).checked).toBe(false);
    await app.click(app.field(/^web/, picker(app)));
    expect(chosen(app)).toEqual([1, 2]);
    await app.click(app.field(/^api/, picker(app)));
    expect(chosen(app)).toEqual([2]);
  });

  it('are chosen all at once, without the archived ones, and all cleared again', async () => {
    const app = await AppDriver.open('/settings', connected);
    await app.click(app.button('Select all 3', picker(app)));
    expect(chosen(app)).toEqual([1, 2, 3]);
    await app.click(app.button('Clear all', picker(app)));
    expect(chosen(app)).toEqual([]);
  });

  it('are chosen per owner', async () => {
    const app = await AppDriver.open('/settings', connected);
    await app.click(app.button('Select all in acme', picker(app)));
    expect(chosen(app)).toEqual([1, 2]);
    await app.click(app.button('Clear all in acme', picker(app)));
    expect(chosen(app)).toEqual([]);
  });

  it('can be searched, and then only the found ones are selected', async () => {
    const app = await AppDriver.open('/settings', connected);
    await app.type(app.field('Find a repository', picker(app)), 'labs/t');
    expect(app.has('field', /^api/, picker(app))).toBe(false);
    await app.click(app.button('Select 1 found', picker(app)));
    expect(chosen(app)).toEqual([1, 3]);
  });

  it('are those the new token can see, as soon as it is accepted', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.account = DISCONNECTED;
    });
    expect(app.has('field', /^web/, picker(app))).toBe(false);
    await app.type(app.field('Personal access token'), 'first token');
    await app.click(app.button('Connect'));
    expect(app.has('field', /^web/, picker(app))).toBe(true);

    app.backend.accessible.push(repository(5, 'acme', 'secret'));
    await app.click(app.button('Replace token'));
    await app.type(app.field('Personal access token'), 'second token');
    await app.click(app.button('Connect'));
    expect(app.has('field', /^secret/, picker(app))).toBe(true);
  });

  it('come in after connecting, also when reading the saved pull requests takes long', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.account = DISCONNECTED;
    });
    const warned = vi.spyOn(console, 'warn');
    vi.spyOn(app.backend, 'pullRequests').mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve([]), 60)),
    );
    await app.type(app.field('Personal access token'), 'first token');
    await app.click(app.button('Connect'));
    await vi.waitFor(async () => {
      await app.settle();
      expect(app.has('field', /^web/, picker(app))).toBe(true);
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(warned).not.toHaveBeenCalled();
  });

  it('stay as they were when a choice cannot be saved', async () => {
    const app = await AppDriver.open('/settings', connected);
    const web = app.field(/^web/, picker(app));
    app.backend.failNextWith = { kind: 'storage', message: 'The disk is full.', retryAt: null };
    web.checked = true; // what the browser does on a click, before the app hears of it
    web.dispatchEvent(new Event('change', { bubbles: true }));
    await app.settle();
    expect(chosen(app)).toEqual([1]);
    expect(app.field(/^web/, picker(app)).checked).toBe(false);
  });

  it('show why one could not be synced', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.monitored[0].error = {
        kind: 'forbidden',
        message: 'The token has no access to acme/api.',
        retryAt: null,
      };
    });
    expect(text(picker(app))).toContain('The token has no access to acme/api.');
  });

  it('that GitHub no longer lists can still be deselected', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.accessible = backend.accessible.slice(1);
    });
    await app.click(app.field(/^api/, picker(app)));
    expect(chosen(app)).toEqual([]);
  });

  it('say why the list cannot be loaded, and try again on request', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.failNextWith = { kind: 'offline', message: 'PRFlow could not reach GitHub.', retryAt: null };
    });
    expect(text(picker(app))).toContain('PRFlow could not reach GitHub.');
    expect(app.field(/^api/, picker(app)).checked).toBe(true);
    await app.click(app.button('Try again', picker(app)));
    expect(app.has('field', /^web/, picker(app))).toBe(true);
  });
});

describe('many repositories', () => {
  const services = Array.from({ length: 20 }, (_, index) => `service-${index + 1}`);
  function withMany(backend: FakeBackend) {
    backend.accessible = [
      ...services.map((name, index) => repository(index + 1, 'acme', name)),
      repository(21, 'labs', 'tools'),
      repository(22, 'labs', 'attic', true),
    ];
    backend.monitored = monitored('acme/service-1', 'acme/service-2', 'acme/service-3');
  }

  const box = (app: AppDriver, owner: string) => app.region(owner)!;
  const header = (app: AppDriver, owner: string) => app.button(new RegExp(`^${owner}`));
  const cards = (app: AppDriver, owner: string) => [...box(app, owner).querySelectorAll('label')].map(text);

  it('lie in a closed box per owner, which shows only those that are followed', async () => {
    const app = await AppDriver.open('/settings', withMany);
    expect(text(box(app, 'acme'))).toContain('Following 3 of 20');
    expect(cards(app, 'acme')).toEqual(['service-1', 'service-2', 'service-3']);
    expect(text(box(app, 'labs'))).toContain('2 repositories');
    expect(cards(app, 'labs')).toEqual([]);
  });

  it('are all there while their box is open', async () => {
    const app = await AppDriver.open('/settings', withMany);
    expect(header(app, 'acme').getAttribute('aria-expanded')).toBe('false');
    await app.click(header(app, 'acme'));
    expect(header(app, 'acme').getAttribute('aria-expanded')).toBe('true');
    expect(cards(app, 'acme')).toHaveLength(20);
    expect(cards(app, 'labs')).toEqual([]);

    await app.click(app.field('service-7'));
    await app.click(app.field('service-1'));
    await app.click(header(app, 'acme'));
    expect(cards(app, 'acme')).toEqual(['service-2', 'service-3', 'service-7']);
  });

  it('stay in a closed box when they are unticked, so that a slip can be undone', async () => {
    const app = await AppDriver.open('/settings', withMany);
    await app.click(app.field('service-2'));
    expect(chosen(app)).toEqual([1, 3]);
    expect(app.field('service-2').checked).toBe(false);
    await app.click(app.field('service-2'));
    expect(chosen(app)).toEqual([1, 2, 3]);

    await app.click(app.button('Clear all'));
    expect(chosen(app)).toEqual([]);
    expect(cards(app, 'acme')).toEqual(['service-1', 'service-2', 'service-3']);
  });

  it('never make a closed box long, and those with a problem come first', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      withMany(backend);
      backend.monitored = monitored(...services.map((name) => `acme/${name}`));
      backend.monitored[8].error = { kind: 'forbidden', message: 'The token has no access.', retryAt: null };
    });
    expect(cards(app, 'acme')).toHaveLength(11);
    expect(cards(app, 'acme')[0]).toBe('service-9');
    expect(text(box(app, 'acme'))).toContain('The token has no access.');

    await app.click(app.button('9 more in acme'));
    expect(cards(app, 'acme')).toHaveLength(20);
    expect(document.activeElement).toBe(header(app, 'acme'));
  });

  it('are found in closed boxes as well, which are as before after the search', async () => {
    const app = await AppDriver.open('/settings', withMany);
    await app.click(header(app, 'acme'));
    await app.type(app.field('Find a repository'), 'labs/');
    expect(app.region('acme')).toBeNull();
    expect(text(box(app, 'labs'))).toContain('2 found');
    expect(cards(app, 'labs')).toEqual(['attic Archived', 'tools']);

    await app.type(app.field('Find a repository'), '');
    expect(cards(app, 'labs')).toEqual([]);
    expect(cards(app, 'acme')).toHaveLength(20);
  });

  it('need no opening where they are all in sight', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      withMany(backend);
      backend.accessible.pop();
      backend.monitored.push({ ...backend.monitored[0], id: 21, owner: 'labs', name: 'tools' });
    });
    expect(cards(app, 'labs')).toEqual(['tools']);
    expect(header(app, 'labs').disabled).toBe(true);
    expect(header(app, 'acme').disabled).toBe(false);
  });

  it('start in open boxes when there are only a few', async () => {
    const app = await AppDriver.open('/settings', connected);
    expect(cards(app, 'acme')).toEqual(['api', 'web']);
    expect(cards(app, 'labs')).toEqual(['attic Archived', 'tools']);

    await app.click(app.field('web'));
    expect(header(app, 'acme').disabled).toBe(true); // both are followed, so there is nothing to put away
    await app.click(app.field('web'));
    expect(header(app, 'acme').disabled).toBe(false);
    await app.click(header(app, 'acme'));
    expect(cards(app, 'acme')).toEqual(['api']);
  });
});

describe('an organization that is missing from the repositories', () => {
  const picker = (app: AppDriver) => app.region('Repositories')!;
  const payroll = repository(5, 'initech', 'payroll');

  it('takes another token when the one in use covers one owner', async () => {
    const app = await AppDriver.open('/settings', using('fine_grained'));
    expect(text(picker(app))).toContain('Is an organization missing?');
    expect(text(picker(app))).toContain('Your token covers one owner');

    await app.click(app.button('Use a classic token', picker(app)));
    expect(app.field(/^Several owners/).checked).toBe(true);
    expect(document.activeElement).toBe(app.field(/^Several owners/));
    await app.click(app.button('Cancel'));
    await app.click(app.button('Use a classic token', picker(app)));
    app.backend.accessible.push(payroll);
    await app.type(app.field('Personal access token'), 'ghp_covers_all');
    await app.click(app.button('Connect'));
    expect(app.has('field', /^payroll/, picker(app))).toBe(true);
    expect(text(picker(app))).not.toContain('Your token covers one owner');
  });

  it('may not accept a classic token, and there is a way to check', async () => {
    const app = await AppDriver.open('/settings', using('classic'));
    expect(text(picker(app))).toContain('Is an organization missing?');
    expect(text(picker(app))).toContain('“Configure SSO”');
    expect(text(picker(app))).toContain('fine-grained token');
    await app.click(app.button('Open my tokens on GitHub', picker(app)));
    expect(app.backend.openedTokenPages).toEqual(['classic_tokens']);
  });

  it('is announced when GitHub says it left it out, until the token is authorized', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      using('classic')(backend);
      backend.organizationsLeftOut = 2;
    });
    expect(text(picker(app))).toContain('GitHub left out 2 organizations');
    expect(app.button('Open my tokens on GitHub', picker(app))).toBeTruthy();

    app.backend.organizationsLeftOut = 1;
    await app.click(app.button('Look again', picker(app)));
    expect(text(picker(app))).toContain('GitHub left out one organization');

    app.backend.organizationsLeftOut = 0;
    app.backend.accessible.push(payroll);
    await app.click(app.button('Look again', picker(app)));
    expect(text(picker(app))).not.toContain('left out');
    expect(app.has('field', /^payroll/, picker(app))).toBe(true);
  });

  it('stays in sight when an answer for the old token comes in last', async () => {
    const app = await AppDriver.open('/settings', using('fine_grained'));
    const answers: (() => void)[] = [];
    vi.spyOn(app.backend, 'accessibleRepositories').mockImplementation(() => {
      const repositories = structuredClone(app.backend.accessible);
      return new Promise((resolve) => answers.push(() => resolve({ repositories, organizationsLeftOut: 0 })));
    });
    const store = TestBed.inject(RepositoryStore);
    void store.loadAccessible(); // still under way while the token is replaced
    app.backend.accessible.push(payroll);
    await app.click(app.button('Replace token'));
    await app.type(app.field('Personal access token'), 'ghp_covers_all');
    await app.click(app.button('Connect'));
    while (answers.length) {
      answers.pop()!(); // the newest first
      await app.settle();
    }
    expect(app.has('field', /^payroll/, picker(app))).toBe(true);
  });

  it('is no question before GitHub has answered, or without an account', async () => {
    const offline = await AppDriver.open('/settings', (backend) => {
      using('fine_grained')(backend);
      backend.failNextWith = { kind: 'offline', message: 'PRFlow could not reach GitHub.', retryAt: null };
    });
    expect(text(picker(offline))).not.toContain('missing?');
    await offline.click(offline.button('Try again', picker(offline)));
    expect(text(picker(offline))).toContain('missing?');
    await offline.click(offline.button('Disconnect'));
    await offline.click(offline.button('Yes, disconnect'));
    expect(text(picker(offline))).not.toContain('missing?');
  });
});

describe('the labels', () => {
  const labels = (app: AppDriver) => app.region('Labels')!;

  it('keep their name and colour when a change cannot be saved', async () => {
    const app = await AppDriver.open('/settings', connected);
    const problem = { kind: 'storage', message: 'The disk is full.', retryAt: null } as const;
    const name = app.field('Name of Backend', labels(app));
    app.backend.failNextWith = problem;
    await app.type(name, 'Server');
    await app.leave(name);
    expect(name.value).toBe('Backend');

    const color = app.field<HTMLSelectElement>('Colour of Backend', labels(app));
    app.backend.failNextWith = problem;
    await app.choose(color, 'teal');
    expect(color.value).toBe('blue');
    expect(text(labels(app))).toContain('The disk is full.');
  });

  it('can be created, renamed, recoloured and deleted', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.prs = [pullRequest({ id: 1, local: { labelIds: [1] } })];
    });
    await app.type(app.field('New label', labels(app)), 'Needs Follow-up');
    await app.click(app.button('Add label', labels(app)));
    expect(app.backend.labelList.map((label) => label.name)).toEqual(['Backend', 'Production', 'Needs Follow-up']);

    const name = app.field('Name of Backend', labels(app));
    await app.type(name, 'Server');
    await app.leave(name);
    expect(app.backend.labelList[0]).toMatchObject({ name: 'Server', color: 'blue' });

    await app.choose(app.field<HTMLSelectElement>('Colour of Server', labels(app)), 'teal');
    expect(app.backend.labelList[0]).toMatchObject({ name: 'Server', color: 'teal' });

    await app.click(app.button('Delete Server', labels(app)));
    expect(text(labels(app))).toContain('1 pull request has it');
    await app.click(app.button('Yes, delete', labels(app)));
    expect(app.backend.labelList.map((label) => label.name)).toEqual(['Production', 'Needs Follow-up']);
    expect(app.backend.prs[0].local.labelIds).toEqual([]);
  });

  it('say why a name was refused, and go back to the old one', async () => {
    const app = await AppDriver.open('/settings', connected);
    const name = app.field('Name of Backend', labels(app));
    await app.type(name, 'Production');
    app.backend.failNextWith = {
      kind: 'validation',
      message: 'You already have a label named Production.',
      retryAt: null,
    };
    await app.leave(name);
    expect(text(labels(app))).toContain('You already have a label named Production.');
    expect(app.field('Name of Backend', labels(app)).value).toBe('Backend');
  });

  it('start with suggestions, one click each', async () => {
    const app = await AppDriver.open('/settings');
    await app.click(app.button('Bug Fix', labels(app)));
    expect(app.backend.labelList.map((label) => label.name)).toEqual(['Bug Fix']);
    expect(app.has('button', 'Bug Fix', labels(app))).toBe(false);
    expect(app.has('button', 'Frontend', labels(app))).toBe(true);
  });
});

describe('the other settings', () => {
  it('are saved as soon as they change', async () => {
    const app = await AppDriver.open('/settings', connected);
    await app.choose(app.field<HTMLSelectElement>('Sync with GitHub'), '30');
    await app.click(app.field('Dark'));
    await app.choose(app.field('Stale after'), '14');
    expect(app.backend.preferences).toEqual({
      syncIntervalMinutes: 30,
      staleAfterDays: 14,
      theme: 'dark',
      showWidget: true,
      announceNew: true,
    });
  });

  const SWITCHES = [
    ['showWidget', 'Show a widget with your numbers while PRFlow is minimized or behind another window'],
    ['announceNew', 'Tell me when others open a pull request'],
  ] as const;

  it.each(SWITCHES)('can switch %s off, and on again', async (setting, name) => {
    const app = await AppDriver.open('/settings', connected);
    const box = app.field(name);
    expect(box.checked).toBe(true);
    await app.click(box);
    expect(app.backend.preferences[setting]).toBe(false);
    await app.click(box);
    expect(app.backend.preferences[setting]).toBe(true);
  });

  it.each(SWITCHES)('keep %s when a change cannot be saved', async (_, name) => {
    const app = await AppDriver.open('/settings', connected);
    const box = app.field(name);
    app.backend.failNextWith = { kind: 'storage', message: 'The disk is full.', retryAt: null };
    await app.click(box);
    expect(box.checked).toBe(true);
    expect(text(app.window.querySelector('[role="alert"]')!)).toContain('The disk is full.');
  });

  it('refuse a number of days that makes no sense', async () => {
    const app = await AppDriver.open('/settings', connected);
    const days = app.field('Stale after');
    await app.choose(days, '0');
    expect(app.backend.preferences.staleAfterDays).toBe(7);
    expect(days.value).toBe('7');
  });

  it('tell when the next sync is and how many requests GitHub still allows', async () => {
    const app = await AppDriver.open('/settings', (backend) => {
      connected(backend);
      backend.status = {
        ...backend.status,
        lastSuccessAt: hoursAgo(1),
        nextSyncAt: hoursAgo(-0.1),
        rateLimit: { limit: 5000, remaining: 4321, resetAt: hoursAgo(-0.5) },
      };
    });
    const sync = text(app.region('Updates')!);
    expect(sync).toContain('Next sync in 6 minutes');
    expect(sync).toContain('4,321 of 5,000 requests left');

    app.backend.report({ nextSyncAt: hoursAgo(-0.005) });
    await app.settle();
    expect(text(app.region('Updates')!)).toContain('Next sync in less than a minute');
  });
});
