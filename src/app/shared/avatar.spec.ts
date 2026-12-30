import { FakeBackend } from '../core/backend/fake-backend';
import { AvatarImage } from '../core/models';
import { AppDriver } from '../testing/app-driver';
import { hoursAgo, monitored, pullRequest, reviewer } from '../testing/fixtures';

const ANA = 'data:image/png;base64,iVBORw0KGgo=';
const CARL = 'data:image/jpeg;base64,/9j/4A==';

/** Ana and Carl have a picture on GitHub, Bob has none, and one team is called like Carl. */
function team(backend: FakeBackend) {
  backend.monitored = monitored('acme/api');
  backend.status = { ...backend.status, lastSuccessAt: hoursAgo(1) };
  backend.avatarImages = [
    { login: 'ana', image: ANA },
    { login: 'carl', image: CARL },
  ];
  backend.prs = [
    pullRequest({ id: 1, title: 'Improve caching', author: 'Ana', reviewers: [reviewer('bob'), reviewer('carl')] }),
    pullRequest({ id: 2, title: 'Fix login', author: 'bob', reviewers: [{ ...reviewer('carl'), kind: 'team' }] }),
  ];
}

/** What is in each circle for a person: the address of a picture, or initials. */
function circles(within: ParentNode): string[] {
  const all = [...within.querySelectorAll('app-avatar')];
  return all.map((circle) => circle.querySelector('img')?.getAttribute('src') ?? circle.textContent!.trim());
}

describe('the pictures people have on GitHub', () => {
  it('are shown wherever these people appear, with initials for everyone else', async () => {
    const app = await AppDriver.open('/prs/all?pr=1', team);
    expect(circles(app.region('People')!)).toEqual([ANA, 'BO']);
    expect(circles(app.row('Improve caching'))).toEqual([ANA, 'BO', CARL]);
    expect(circles(app.region('Details')!)).toEqual([ANA, 'BO', CARL]);
  });

  it('never stand for a team, even if it is called like a person', async () => {
    const app = await AppDriver.open('/prs/all?pr=2', team);
    expect(circles(app.row('Fix login'))).toEqual(['BO', 'CA']);
    expect(circles(app.region('Details')!)).toEqual(['BO', 'CA']);
  });

  it('are at the top of the page about one person', async () => {
    const app = await AppDriver.open('/people/ana', team);
    expect(circles(app.main.querySelector('header')!)).toEqual([ANA]);
    await app.click(app.link(/^bob/, app.navigation));
    expect(circles(app.main.querySelector('header')!)).toEqual(['BO']);
    await app.click(app.link(/^All open/, app.navigation));
    expect(circles(app.main.querySelector('header')!)).toEqual([]);
  });

  it('are on the dashboard: of whoever opened what waits there, and of whoever did something lately', async () => {
    const app = await AppDriver.open('/dashboard', (backend) => {
      team(backend);
      backend.prs.push(pullRequest({ id: 3, title: 'From an account that is gone', author: null }));
      const about = { at: hoursAgo(1), pullRequestId: 9, number: 9, title: 'Closed by now', repository: 'acme/api' };
      backend.activity = [
        { ...about, kind: 'merged', actor: null },
        { ...about, kind: 'approved', actor: 'carl' },
        { ...about, kind: 'commented', actor: 'bob' },
      ];
    });
    expect(circles(app.region('Review queue')!)).toEqual([ANA, 'BO', '?']);
    expect(circles(app.region('Recent activity')!)).toEqual([CARL, 'BO']);
  });

  it('come in with a sync', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.avatarImages = [];
    });
    expect(circles(app.region('People')!)).toEqual(['AN', 'BO']);

    app.backend.report({ isRunning: true });
    app.backend.avatarImages = [{ login: 'Bob', image: ANA }];
    app.backend.report({ isRunning: false });
    await app.settle();
    expect(circles(app.region('People')!)).toEqual(['AN', ANA]);
  });

  it('come in with a sync that was already running when the window opened', async () => {
    const app = await AppDriver.open('/prs/all', (backend) => {
      team(backend);
      backend.status = { ...backend.status, isRunning: true };
      backend.avatarImages = [];
    });
    app.backend.avatarImages = [{ login: 'bob', image: ANA }];
    app.backend.report({ isRunning: false });
    await app.settle();
    expect(circles(app.region('People')!)).toEqual(['AN', ANA]);
  });

  it('are those of the last sync, even if an earlier answer takes longer', async () => {
    const app = await AppDriver.open('/prs/all', team);
    let answer!: (images: AvatarImage[]) => void;
    vi.spyOn(app.backend, 'avatars').mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    app.backend.report({ isRunning: true });
    app.backend.report({ isRunning: false });

    app.backend.report({ isRunning: true });
    app.backend.avatarImages = [{ login: 'bob', image: ANA }];
    app.backend.report({ isRunning: false });
    await app.settle();
    answer([]);
    await app.settle();
    expect(circles(app.region('People')!)).toEqual(['AN', ANA]);
  });
});
