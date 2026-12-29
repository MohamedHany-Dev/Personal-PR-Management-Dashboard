import { FakeBackend } from '../../core/backend/fake-backend';
import { DISCONNECTED } from '../../core/models';
import { formatDay } from '../../core/time';
import { AppDriver, text } from '../../testing/app-driver';
import { githubLabels, hoursAgo, monitored, pullRequest, reviewer } from '../../testing/fixtures';

/** Ana has work in three repositories, Bob in one. */
function team(backend: FakeBackend) {
  backend.monitored = monitored('acme/api', 'acme/web', 'labs/tools');
  backend.status = { ...backend.status, lastSuccessAt: hoursAgo(1) };
  backend.labelList = [
    { id: 1, name: 'Backend', color: 'blue' },
    { id: 2, name: 'Production', color: 'red' },
  ];
  backend.prs = [
    pullRequest({ id: 1, title: 'Improve caching', createdAt: hoursAgo(40) }),
    pullRequest({ id: 2, title: 'New header', repositoryId: 2, repository: 'acme/web', createdAt: hoursAgo(30) }),
    pullRequest({
      id: 3,
      title: 'Faster build',
      author: 'Ana',
      repositoryId: 3,
      repository: 'labs/tools',
      createdAt: hoursAgo(20),
    }),
    pullRequest({ id: 4, title: 'Fix login', author: 'bob', createdAt: hoursAgo(10), reviewStatus: 'approved' }),
  ];
}

const local = (app: AppDriver, id: number) => app.backend.prs.find((pr) => pr.id === id)!.local;

describe('everything one person opened, on one page', () => {
  it('is one click away in the sidebar, whichever repositories it is in', async () => {
    const app = await AppDriver.open('/prs/all', team);
    expect(app.titles).toEqual(['Improve caching', 'New header', 'Faster build', 'Fix login']);

    await app.click(app.link(/^ana/, app.navigation));

    expect(app.path).toBe('/people/ana');
    expect(app.heading).toBe('ana');
    expect(app.titles).toEqual(['Improve caching', 'New header', 'Faster build']);
    expect(text(app.row('Improve caching'))).toContain('acme/api');
    expect(text(app.row('New header'))).toContain('acme/web');
    expect(text(app.row('Faster build'))).toContain('labs/tools');
    expect(text(app.main)).toContain('3 open pull requests in 3 repositories');
  });

  it('opens from the author of any pull request too', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.click(app.link('bob', app.row('Fix login')));
    expect(app.path).toBe('/people/bob');
    expect(app.titles).toEqual(['Fix login']);
    expect(text(app.main)).toContain('1 open pull request in 1 repository');
  });

  it('is easy to find among many people', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      const names = ['carl', 'dina', 'emil', 'fay', 'gus', 'hana', 'ivo', 'zoe'];
      backend.prs.push(...names.map((author, index) => pullRequest({ id: 10 + index, author })));
    });
    const people = () => [...app.region('People')!.querySelectorAll('a')].map((link) => text(link).split(' ')[0]);
    expect(people()).toEqual(['ana', 'bob', 'carl', 'dina', 'emil', 'fay']);

    await app.type(app.field('Find a person'), 'zo');
    expect(people()).toEqual(['zoe']);

    await app.type(app.field('Find a person'), '');
    await app.click(app.button('Show all 10'));
    expect(people()).toHaveLength(10);
  });
});

describe('the list', () => {
  it('shows every field, and opens the pull request on GitHub', async () => {
    const createdAt = hoursAgo(17 * 24);
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs = [
        pullRequest({
          id: 7,
          number: 123,
          title: 'Improve caching',
          createdAt,
          updatedAt: hoursAgo(3),
          reviewStatus: 'approved',
          reviewers: [reviewer('bob', 'approved'), reviewer('carl')],
          local: { priority: 'high', labelIds: [1], isBlocked: true, followUpAt: hoursAgo(1) },
        }),
      ];
    });
    const row = text(app.rows[0]);
    const github = [
      'Improve caching',
      'acme/api',
      '#123',
      'ana',
      'bob approved',
      'carl was asked to review',
      'Approved',
    ];
    const times = ['17 d', formatDay(createdAt), '3 hours ago'];
    const onlyHere = ['High', 'Backend', 'Blocked', 'Follow-up due'];
    for (const part of [...github, ...times, ...onlyHere]) {
      expect(row).toContain(part);
    }

    await app.click(app.button('Open on GitHub', app.rows[0]));
    expect(app.backend.openedOnGitHub).toEqual([7]);
  });

  it('shows the first labels from GitHub, and the details show them all', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs[0].labels = githubLabels('api', 'bug', 'needs docs', 'size/XL', 'v2');
      backend.prs[0].local.labelIds = [1];
    });
    const row = text(app.row('Improve caching'));
    expect(row).toContain('api bug needs docs +2');
    expect(row).toContain('Backend');
    expect(row).not.toContain('size/XL');

    const labels = () => {
      const terms = [...app.region('From GitHub')!.querySelectorAll('dt')];
      return text(terms.find((term) => text(term) === 'Labels')!.nextElementSibling!);
    };
    await app.click(app.button('Improve caching'));
    expect(labels()).toBe('api bug needs docs size/XL v2');
    await app.click(app.button('New header'));
    expect(labels()).toBe('None');
  });

  it('shows a draft as a draft, not as waiting for a review', async () => {
    const app = await AppDriver.open('/prs/drafts', (backend) => {
      team(backend);
      backend.prs[0].isDraft = true;
    });
    expect(app.titles).toEqual(['Improve caching']);
    expect(text(app.rows[0])).toContain('Draft');
    expect(text(app.rows[0])).not.toContain('Review pending');
  });

  it('starts with priority, then the oldest, and sorts by any column', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs[3].local.priority = 'critical';
    });
    expect(app.titles).toEqual(['Fix login', 'Improve caching', 'New header', 'Faster build']);

    await app.click(app.button('Repository', app.main.querySelector('thead')!));
    expect(app.titles).toEqual(['Improve caching', 'Fix login', 'New header', 'Faster build']);

    await app.click(app.button('Repository', app.main.querySelector('thead')!));
    expect(app.titles).toEqual(['Faster build', 'New header', 'Improve caching', 'Fix login']);
    expect(app.main.querySelector('[aria-sort="descending"]')).not.toBeNull();
  });
});

describe('a long list', () => {
  const table = (app: AppDriver) => app.main.querySelector<HTMLElement>('app-pull-request-table')!;

  function crowd(backend: FakeBackend) {
    team(backend);
    backend.prs = Array.from({ length: 250 }, (_, index) =>
      pullRequest({ id: index + 1, title: `Change ${index + 1}`, createdAt: hoursAgo(500 - index) }),
    );
  }

  it('is drawn in parts, more of it while scrolling down', async () => {
    const app = await AppDriver.open('/prs/all', crowd);
    expect(app.rows).toHaveLength(100);
    for (const amount of [200, 250, 250]) {
      table(app).dispatchEvent(new Event('scroll'));
      await app.settle();
      expect(app.rows).toHaveLength(amount);
    }
  });

  it('starts at the top again with another order, filter or view', async () => {
    const app = await AppDriver.open('/prs/all', crowd);
    const changes = [
      () => app.click(app.button('Created')),
      () => app.type(app.field('Search pull requests'), 'change'),
      () => app.click(app.link(/^Team PRs/, app.navigation)),
    ];
    for (const change of changes) {
      table(app).dispatchEvent(new Event('scroll'));
      table(app).scrollTop = 4000;
      await app.settle();
      await change();
      expect(table(app).scrollTop).toBe(0);
      expect(app.rows).toHaveLength(100);
    }
  });

  it('keeps its place when a sync ends', async () => {
    const app = await AppDriver.open('/prs/all', crowd);
    table(app).dispatchEvent(new Event('scroll'));
    table(app).scrollTop = 4000;
    app.backend.report({ isRunning: true, done: 0, total: 1 });
    app.backend.report({ isRunning: false, done: 1 });
    await app.settle();
    expect(table(app).scrollTop).toBe(4000);
    expect(app.rows).toHaveLength(200);
  });

  it('shows the row of the open details, however far down it is', async () => {
    const intoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    const app = await AppDriver.open('/prs/all?pr=240', crowd);
    expect(app.titles).toContain('Change 240');
    expect(intoView.mock.contexts).toEqual([app.row('Change 240')]);
  });

  it('is not drawn as far as the open details after sorting, only when the focus returns there', async () => {
    const app = await AppDriver.open('/prs/all?pr=240', crowd);
    await app.click(app.button('Created'));
    expect(app.rows).toHaveLength(100);
    await app.press('Escape');
    expect(text(document.activeElement!)).toBe('Change 240');
  });

  it('can be walked through to the end with the keyboard', async () => {
    const app = await AppDriver.open('/prs/all?pr=100', crowd);
    app.button('Change 100', table(app)).focus();
    await app.press('ArrowDown');
    expect(text(document.activeElement!)).toBe('Change 101');
  });
});

describe('details', () => {
  it('shows what GitHub knows about the chosen pull request', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs[0] = {
        ...backend.prs[0],
        headBranch: 'faster-cache',
        baseBranch: 'develop',
        reviewStatus: 'changes_requested',
        reviewers: [reviewer('bob', 'changes_requested'), { ...reviewer('acme/platform'), kind: 'team' }],
      };
    });
    expect(app.region('Details')).toBeNull();

    await app.click(app.button('Improve caching'));

    const details = text(app.region('Details')!);
    for (const part of [
      'Improve caching',
      'acme/api',
      '#101',
      'ana',
      'faster-cache into develop',
      'Changes requested',
    ]) {
      expect(details).toContain(part);
    }
    expect(details).toContain('bob asked for changes');
    expect(details).toContain('acme/platform was asked to review');

    await app.click(app.button('Open on GitHub', app.region('Details')!));
    expect(app.backend.openedOnGitHub).toEqual([1]);
    await app.click(app.button('Close details'));
    expect(app.region('Details')).toBeNull();
  });

  it('stay open when an edit takes the pull request out of the list', async () => {
    const app = await AppDriver.open('/prs/blocked', (backend) => {
      team(backend);
      backend.prs[0].local.isBlocked = true;
    });
    await app.click(app.button('Improve caching'));
    await app.click(app.field('Blocked', app.region('Details')!));
    expect(app.titles).toEqual([]);
    expect(text(app.region('Details')!)).toContain('Improve caching');
  });

  it('close when the pull request is merged', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    expect(text(app.region('Details')!)).toContain('Improve caching');
    app.backend.prs = app.backend.prs.filter((pr) => pr.id !== 1);
    app.backend.report({ isRunning: true, done: 0, total: 1 });
    app.backend.report({ isRunning: false, done: 1 });
    await app.settle();
    expect(app.region('Details')).toBeNull();
  });
});

describe('the keyboard', () => {
  const focused = () => text(document.activeElement!);

  it('moves through the list, opens details and comes back', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.press('ArrowDown');
    expect(focused()).toBe('Improve caching');
    await app.press('j');
    expect(focused()).toBe('New header');
    await app.press('ArrowDown');
    await app.press('k');
    expect(focused()).toBe('New header');

    await app.press('Enter');
    const details = app.region('Details')!;
    expect(text(details)).toContain('New header');
    expect(details.contains(document.activeElement)).toBe(true);

    await app.press('Escape');
    expect(app.region('Details')).toBeNull();
    expect(focused()).toBe('New header');
  });

  it('keeps the details in step while moving, once they are open', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.click(app.button('Improve caching'));
    await app.press('ArrowDown');
    expect(text(app.region('Details')!.querySelector('h2')!)).toBe('New header');
  });

  it('opens on GitHub with o and searches with /', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.press('ArrowDown');
    await app.press('o');
    expect(app.backend.openedOnGitHub).toEqual([1]);

    await app.press('/');
    const search = app.field('Search pull requests');
    expect(document.activeElement).toBe(search);
    await app.press('o');
    await app.press('j');
    expect(document.activeElement).toBe(search);
    expect(app.backend.openedOnGitHub).toEqual([1]);
  });

  it('leaves a text field first, and closes the details after that', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    await app.type(app.field<HTMLTextAreaElement>('Notes'), 'Ask Bob');
    await app.press('Escape');
    expect(app.region('Details')).not.toBeNull();
    expect(local(app, 1).notes).toBe('Ask Bob');
    await app.press('Escape');
    expect(app.region('Details')).toBeNull();
  });
});

describe('what lives only on this PC', () => {
  it('has a priority', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    await app.click(app.field('Critical', app.region('Priority')!));
    expect(local(app, 1).priority).toBe('critical');
    expect(text(app.row('Improve caching'))).toContain('Critical');
  });

  it('has labels, and new ones can be made on the spot', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    const labels = app.region('Labels')!;
    await app.click(app.field('Production', labels));
    expect(local(app, 1).labelIds).toEqual([2]);
    expect(text(app.row('Improve caching'))).toContain('Production');

    await app.type(app.field('New label', labels), 'Needs Follow-up');
    await app.click(app.button('Add', labels));
    expect(app.backend.labelList.map((label) => label.name)).toEqual(['Backend', 'Production', 'Needs Follow-up']);
    expect(local(app, 1).labelIds).toEqual([2, 3]);

    await app.type(app.field('New label', labels), 'backend');
    app.backend.failNextWith = {
      kind: 'validation',
      message: 'You already have a label named Backend.',
      retryAt: null,
    };
    await app.click(app.button('Add', labels));
    expect(text(labels)).toContain('You already have a label named Backend.');
  });

  it('has notes, saved when the field is left and when they are cleared', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    const notes = app.field<HTMLTextAreaElement>('Notes');
    await app.type(notes, 'Check the migration first');
    await app.leave(notes);
    expect(local(app, 1).notes).toBe('Check the migration first');
    await app.type(notes, '');
    await app.leave(notes);
    expect(local(app, 1).notes).toBe('');
  });

  it('keeps a note that is still being typed when another pull request is chosen', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    const notes = app.field<HTMLTextAreaElement>('Notes');
    notes.value = 'Half a sente';
    notes.dispatchEvent(new Event('input', { bubbles: true }));
    await app.click(app.button('New header'));
    expect(local(app, 1).notes).toBe('Half a sente');
    expect(local(app, 2).notes).toBe('');
    expect(app.field<HTMLTextAreaElement>('Notes').value).toBe('');
  });

  it('saves notes a moment after the typing stops', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    await app.type(app.field<HTMLTextAreaElement>('Notes'), 'Still here');
    expect(local(app, 1).notes).toBe('');
    await vi.waitFor(() => expect(local(app, 1).notes).toBe('Still here'), { timeout: 3000 });
  });

  it('never loses typed text to a sync that ends meanwhile', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    const notes = app.field<HTMLTextAreaElement>('Notes');
    await app.type(notes, 'Not saved yet');
    app.backend.report({ isRunning: true, done: 0, total: 1 });
    app.backend.report({ isRunning: false, done: 1 });
    await app.settle();
    expect(app.field<HTMLTextAreaElement>('Notes')).toBe(notes);
    expect(notes.value).toBe('Not saved yet');
  });

  it('can be blocked, with a reason, and cleared again', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    const details = app.region('Details')!;
    expect(app.has('field', 'Reason', details)).toBe(false);
    await app.click(app.field('Blocked', details));
    expect(local(app, 1)).toMatchObject({ isBlocked: true, blockReason: '' });

    const reason = app.field('Reason', details);
    await app.type(reason, 'Waits for the database upgrade');
    await app.leave(reason);
    expect(local(app, 1).blockReason).toBe('Waits for the database upgrade');

    await app.click(app.link(/^Blocked/, app.navigation));
    expect(app.titles).toEqual(['Improve caching']);
    await app.click(app.button('Improve caching'));
    await app.click(app.field('Blocked', app.region('Details')!));
    expect(local(app, 1)).toMatchObject({ isBlocked: false, blockReason: '' });
  });

  it('can have a follow-up date, in local time', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    await app.choose(app.field('Follow up on'), '2026-12-31T09:30');
    expect(local(app, 1).followUpAt).toBe(new Date(2026, 11, 31, 9, 30).toISOString());

    await app.click(app.button('Tomorrow'));
    expect(local(app, 1).followUpAt).toBe(new Date(2026, 11, 30, 9, 0).toISOString());
    expect(app.field('Follow up on').value).toBe('2026-12-30T09:00');

    await app.click(app.button('Clear follow-up'));
    expect(local(app, 1).followUpAt).toBeNull();
    expect(app.field('Follow up on').value).toBe('');
  });
});

describe('filters', () => {
  it('combine, and can be cleared in one go', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.click(app.field(/^acme\/api/, app.region('Filter by repository')!));
    expect(app.titles).toEqual(['Improve caching', 'Fix login']);
    await app.click(app.field(/^acme\/web/, app.region('Filter by repository')!));
    expect(app.titles).toEqual(['Improve caching', 'New header', 'Fix login']);
    await app.click(app.field(/^Approved/, app.region('Filter by review status')!));
    expect(app.titles).toEqual(['Fix login']);

    await app.click(app.button('Clear filters'));
    expect(app.titles).toHaveLength(4);
    expect(app.has('button', 'Clear filters')).toBe(false);
  });

  it('offer one choice for age and for drafts', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs[0].isDraft = true;
    });
    const drafts = app.region('Filter by draft')!;
    await app.click(app.field(/^Only drafts/, drafts));
    expect(app.titles).toEqual(['Improve caching']);
    await app.click(app.field(/^No drafts/, drafts));
    expect(app.titles).toEqual(['New header', 'Faster build', 'Fix login']);
    await app.click(app.field(/^Less than 24 hours/, app.region('Filter by age')!));
    expect(app.titles).toEqual(['Faster build', 'Fix login']);
  });

  it('cover reviewer, priority, label and author', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs[1].reviewers = [reviewer('carl')];
      backend.prs[2].local.priority = 'high';
      backend.prs[3].local.labelIds = [1];
    });
    const only = async (group: string, choice: RegExp) => {
      await app.click(app.field(choice, app.region(group)!));
      const titles = app.titles;
      await app.click(app.button('Clear filters'));
      return titles;
    };
    expect(await only('Filter by reviewer', /^carl/)).toEqual(['New header']);
    expect(await only('Filter by priority', /^High/)).toEqual(['Faster build']);
    expect(await only('Filter by label', /^Backend/)).toEqual(['Fix login']);
    expect(await only('Filter by author', /^bob/)).toEqual(['Fix login']);
  });

  it('offer the labels from GitHub and the own ones, side by side', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.prs[0].labels = githubLabels('bug');
      backend.prs[1].labels = githubLabels('Bug', 'ui'); // the same label to a reader, from another repository
      backend.prs[3].local.labelIds = [1];
    });
    const labels = app.region('Filter by label')!;
    const offered = [...labels.querySelectorAll('h3, li')].map(text);
    expect(offered).toEqual(['From GitHub', 'bug 2', 'ui 1', 'Only on this PC', 'Backend 1', 'Production 0']);

    await app.click(app.field(/^bug/, labels));
    expect(app.titles).toEqual(['Improve caching', 'New header']);
    expect(app.has('button', /^Label\s*bug$/)).toBe(true);
    await app.click(app.field(/^Backend/, labels));
    expect(app.titles).toEqual(['Improve caching', 'New header', 'Fix login']);
  });

  it('search by title, author, repository or number', async () => {
    const app = await AppDriver.open('/prs/all', team);
    const search = app.field('Search pull requests');
    for (const [query, titles] of [
      ['cach', ['Improve caching']],
      ['bob', ['Fix login']],
      ['labs/tools', ['Faster build']],
      ['#102', ['New header']],
    ] as const) {
      await app.type(search, query);
      expect(app.titles).toEqual(titles);
    }
  });

  it('start fresh on another page', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.type(app.field('Search pull requests'), 'login');
    await app.click(app.link(/^Team PRs/, app.navigation));
    expect(app.titles).toHaveLength(4);
    expect(app.field('Search pull requests').value).toBe('');
  });
});

describe('an empty list says why', () => {
  it('when GitHub is not connected', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      backend.account = DISCONNECTED;
    });
    await app.click(app.link('Connect GitHub', app.main));
    expect(app.path).toBe('/settings');
  });

  it('when no repository is chosen', async () => {
    const app = await AppDriver.open('/prs/all');
    await app.click(app.link('Choose repositories', app.main));
    expect(app.path).toBe('/settings');
  });

  it('when the first sync is still running, and when it failed', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      backend.monitored = monitored('acme/api', 'acme/web').map((repository) => ({
        ...repository,
        lastSuccessAt: null,
      }));
      backend.status = { ...backend.status, isRunning: true, done: 0, total: 2, currentRepository: 'acme/api' };
    });
    expect(text(app.main)).toContain('Getting your pull requests');

    app.backend.report({
      isRunning: false,
      error: { kind: 'offline', message: 'PRFlow could not reach GitHub.', retryAt: null },
    });
    await app.settle();
    expect(text(app.main)).toContain('PRFlow could not reach GitHub.');
  });

  it('when the first sync is about to begin', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => (backend.monitored = monitored('acme/api')));
    expect(text(app.main)).toContain('Getting your pull requests');
  });

  it('when nothing belongs in this view', async () => {
    const app = await AppDriver.open('/prs/blocked', team);
    expect(text(app.main)).toContain('You have not marked any pull request as blocked.');
  });

  it('when a person has nothing open any more', async () => {
    const app = await AppDriver.open('/people/zoe', team);
    expect(app.heading).toBe('zoe');
    expect(text(app.main)).toContain('zoe has no open pull requests');
    expect(text(app.main)).not.toContain('0 open pull requests');
  });

  it('when the filters hide everything', async () => {
    const app = await AppDriver.open('/prs/all', team);
    await app.type(app.field('Search pull requests'), 'nothing like this');
    expect(text(app.main)).toContain('No match');
    await app.click(app.button('Clear filters', app.main));
    expect(app.titles).toHaveLength(4);
  });
});
