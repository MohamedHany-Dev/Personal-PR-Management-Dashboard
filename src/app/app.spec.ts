import { FakeBackend } from './core/backend/fake-backend';
import { DISCONNECTED } from './core/models';
import { AppDriver, text } from './testing/app-driver';
import { hoursAgo, monitored, pullRequest } from './testing/fixtures';

function synced(backend: FakeBackend) {
  backend.monitored = monitored('acme/api', 'acme/web');
  backend.status = { ...backend.status, lastSuccessAt: hoursAgo(1) };
  backend.prs = [pullRequest({ id: 1, title: 'Improve caching' })];
}

describe('the window', () => {
  it('says why when the database cannot be opened', async () => {
    const message = 'PRFlow could not open its database.';
    const app = await AppDriver.open('/prs/all', (backend) => {
      backend.syncStatus = () => Promise.reject({ kind: 'storage', message, retryAt: null });
    });
    expect(text(app.main)).toContain(message);
    expect(app.navigation).toBeNull();
  });

  it('goes to the list whose number was clicked in the widget', async () => {
    const app = await AppDriver.open('/settings', synced);
    app.backend.openView('my-turn');
    await app.settle();
    expect(app.path).toBe('/prs/my-turn');
    expect(app.heading).toBe('Waiting for me');
  });

  it('shows what went wrong until it is dismissed', async () => {
    const app = await AppDriver.open('/prs/all', synced);
    app.backend.failNextWith = { kind: 'internal', message: 'The browser could not be opened.', retryAt: null };
    await app.click(app.button('Open on GitHub'));
    expect(text(app.window.querySelector('[role="alert"]')!)).toContain('The browser could not be opened.');
    await app.click(app.button('Dismiss'));
    expect(app.window.querySelector('[role="alert"]')).toBeNull();
  });

  it('counts the pull requests of each view', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      synced(backend);
      backend.prs.push(pullRequest({ id: 2, isMine: true, author: 'mona', reviewStatus: 'approved' }));
    });
    expect(text(app.link(/^All open/, app.navigation))).toBe('All open 2');
    expect(text(app.link(/^My PRs/, app.navigation))).toBe('My PRs 1');
    expect(text(app.link(/^Approved, not merged/, app.navigation))).toBe('Approved, not merged 1');
    expect(text(app.link(/^Blocked/, app.navigation))).toBe('Blocked'); // a zero would only be noise
    expect(app.link(/^All open/, app.navigation).getAttribute('aria-current')).toBe('page');
  });
});

describe('the sync status', () => {
  const panel = (app: AppDriver) => app.region('Synchronization')!;

  it('tells when it last worked, and starts one on request', async () => {
    const app = await AppDriver.open('/prs/all', synced);
    expect(text(panel(app))).toContain('Updated 1 hour ago');
    await app.click(app.button('Sync now', panel(app)));
    expect(app.backend.syncRequests).toBe(1);
  });

  it('shows how far a running sync is', async () => {
    const app = await AppDriver.open('/prs/all', synced);
    app.backend.report({ isRunning: true, done: 1, total: 3, currentRepository: 'acme/web' });
    await app.settle();
    expect(text(panel(app))).toContain('1 of 3');
    expect(text(panel(app))).toContain('acme/web');
    expect(app.button(/^Syncing/, panel(app)).disabled).toBe(true);
  });

  it('keeps showing the last good sync next to an error', async () => {
    const app = await AppDriver.open('/prs/all', synced);
    app.backend.report({ error: { kind: 'offline', message: 'PRFlow could not reach GitHub.', retryAt: null } });
    await app.settle();
    expect(text(panel(app))).toContain('PRFlow could not reach GitHub.');
    expect(text(panel(app))).toContain('Updated 1 hour ago');
    expect(app.titles).toEqual(['Improve caching']);
  });

  it('leads to the settings when the token is refused or missing', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      synced(backend);
      backend.account = { ...backend.account, isTokenRejected: true };
    });
    expect(text(panel(app))).toContain('GitHub no longer accepts your token');
    await app.click(app.link('Replace token', panel(app)));
    expect(app.path).toBe('/settings');
  });

  it('works offline from saved data without an account', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      synced(backend);
      backend.account = DISCONNECTED;
    });
    expect(app.titles).toEqual(['Improve caching']);
    expect(text(panel(app))).toContain('Not connected');
    expect(app.has('link', 'Connect GitHub', panel(app))).toBe(true);
    expect(app.has('button', 'Sync now', panel(app))).toBe(false);
  });

  it('points at single repositories that could not be synced', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      synced(backend);
      backend.monitored[1].error = { kind: 'forbidden', message: 'The token has no access.', retryAt: null };
    });
    expect(text(app.link('1 repository could not be synced', panel(app)))).toBeTruthy();
  });
});
