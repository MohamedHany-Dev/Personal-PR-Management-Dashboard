import { FakeBackend } from '../core/backend/fake-backend';
import { AppError, DISCONNECTED } from '../core/models';
import { AppDriver, text } from '../testing/app-driver';
import { hoursAgo, monitored, pullRequest } from '../testing/fixtures';

function threePullRequests(backend: FakeBackend) {
  backend.prs = [
    pullRequest({ attention: { waitingForMe: true } }),
    pullRequest(),
    pullRequest({ attention: { waitingForReview: false } }),
  ];
  backend.monitored = monitored('acme/api');
  backend.status = { ...backend.status, lastSuccessAt: hoursAgo(0.1) };
}

const offline: AppError = {
  kind: 'offline',
  message: 'PRFlow could not reach GitHub. Check your internet connection.',
  retryAt: null,
};

const numbers = (app: AppDriver) => [...app.window.querySelectorAll('li')].map(text);
const headline = (app: AppDriver) => text(app.window.querySelector('header')!);

function mouse(target: Element, type: string, x: number, buttons = 1) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, buttons, screenX: x, screenY: 500 }));
}

describe('the widget', () => {
  it('shows how many wait for me, how many are open, and how many wait for a review', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    expect(numbers(app)).toEqual(['1 for you', '3 open', '2 to review']);
  });

  it('counts again when a sync brings something new', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    app.backend.report({ isRunning: true, done: 0, total: 1 });
    app.backend.prs = [...app.backend.prs, pullRequest({ attention: { waitingForMe: true } })];
    app.backend.report({ isRunning: false, done: 1 });
    await app.settle();
    expect(numbers(app)).toEqual(['2 for you', '4 open', '3 to review']);
  });

  it('leaves the pictures of people alone, because it shows nobody', async () => {
    const pictures = vi.spyOn(FakeBackend.prototype, 'avatars');
    const app = await AppDriver.openWidget(threePullRequests);
    app.backend.report({ isRunning: true });
    app.backend.report({ isRunning: false });
    await app.settle();
    expect(pictures).not.toHaveBeenCalled();
  });

  it('opens the list behind a number, or PRFlow as it was', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    for (const name of ['1 for you', '3 open', '2 to review', 'Open PRFlow']) await app.click(app.button(name));
    expect(app.backend.openedFromWidget).toEqual(['my-turn', 'all', 'review', null]);
  });

  it('can be closed', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    await app.click(app.button('Close'));
    expect(app.backend.widgetClosings).toBe(1);
    expect(app.backend.openedFromWidget).toEqual([]);
  });

  it('is moved by pulling at any part of it, also at a number', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    for (const part of [app.window.querySelector('h1')!, app.button('3 open')]) {
      app.backend.widgetDrags = 0;
      mouse(part, 'mousedown', 500);
      for (const x of [502, 506, 515, 530]) mouse(part, 'mousemove', x);
      expect(app.backend.widgetDrags).toBe(1); // from there on, Windows moves it
    }
  });

  it('stays where it is when the hand only trembles, or when no button is held', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    const number = app.button('3 open');
    mouse(number, 'mousedown', 500);
    mouse(number, 'mousemove', 502);
    mouse(number, 'mouseup', 502, 0);
    mouse(number, 'mousemove', 560, 0);
    mouse(number, 'mousemove', 640); // pressed somewhere else, and moved in from there
    expect(app.backend.widgetDrags).toBe(0);
  });

  it('says in one sentence why the numbers may be old, and leads to PRFlow, which says more', async () => {
    const app = await AppDriver.openWidget(threePullRequests);
    expect(headline(app)).toBe('PRFlow');

    app.backend.report({ error: offline });
    await app.settle();
    expect(headline(app)).toContain('PRFlow could not reach GitHub.');
    expect(numbers(app)).toEqual(['1 for you', '3 open', '2 to review']);
    await app.click(app.button('PRFlow could not reach GitHub.'));
    expect(app.backend.openedFromWidget).toEqual([null]);
  });

  it.each<[string, (backend: FakeBackend) => void]>([
    ['Not connected to GitHub.', (backend) => (backend.account = DISCONNECTED)],
    [
      'GitHub no longer accepts your token.',
      (backend) => (backend.account = { ...backend.account, isTokenRejected: true }),
    ],
    [
      '1 repository could not be synced.',
      (backend) => (backend.monitored = [{ ...backend.monitored[0], error: offline }]),
    ],
    [
      'PRFlow could not reach GitHub.', // the reason, rather than how many repositories that concerns
      (backend) => {
        backend.monitored = [{ ...backend.monitored[0], error: offline }];
        backend.status = { ...backend.status, error: offline };
      },
    ],
  ])('says: %s', async (words, prepare) => {
    const app = await AppDriver.openWidget((backend) => {
      threePullRequests(backend);
      prepare(backend);
    });
    expect(headline(app)).toContain(words);
  });

  it('shows no numbers before the first sync has brought an answer', async () => {
    const app = await AppDriver.openWidget((backend) => {
      backend.monitored = monitored('acme/api');
      backend.status = { ...backend.status, isRunning: true, total: 1 };
    });
    expect(numbers(app)).toEqual([]);
    await app.click(app.button('Getting your pull requests 0 of 1 repository done.'));
    expect(app.backend.openedFromWidget).toEqual([null]);
  });
});
