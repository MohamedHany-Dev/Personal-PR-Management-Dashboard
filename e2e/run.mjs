// PRFlow from end to end: the real window, database and Credential Manager, against a made-up GitHub on this PC.
//
//   npm run e2e:build     builds the app as a debug build, which accepts the test's settings
//   npm run e2e           runs this file; add a folder to keep pictures: npm run e2e -- pictures
//
// It uses a throw-away data folder and its own credential, so it never touches your PRFlow or your token.
// For the widget it takes the real mouse, three times for less than a second, and presses Alt + Tab once.
// If you use the mouse as well, it stops.
// It also puts a few notifications into the notification center, and takes them back at the end.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDesktop } from './desktop.mjs';
import { comment, hoursAgo, label, pastPullRequest, pullRequest, repository, startGitHub } from './mock-github.mjs';
import { pause, startPRFlow, until } from './window.mjs';

const EXE = resolve(import.meta.dirname, '../src-tauri/target/debug/prflow.exe');
const CREDENTIAL = 'PRFlow-end-to-end-test';
const pictures = process.argv[2] ? resolve(process.argv[2]) : null;

if (!existsSync(EXE)) {
  console.error('Build the app first: npm run e2e:build');
  process.exit(1);
}
if (pictures) mkdirSync(pictures, { recursive: true });

const data = mkdtempSync(join(tmpdir(), 'prflow-e2e-'));
const github = await startGitHub();
const desktop = openDesktop();
await desktop.forgetNotifications(); // from a run that was cut off
const start = (folder = data) =>
  startPRFlow(EXE, { PRFLOW_DATA_DIR: folder, PRFLOW_CREDENTIAL: CREDENTIAL, PRFLOW_GITHUB_API_URL: github.url });

const api = repository(11, 'acme/api');
const attic = repository(12, 'acme/attic', { archived: true });
const web = repository(13, 'acme/web');
const infra = repository(21, 'globex/infra');
const payments = pullRequest(101, api, 7, 'Retry failed payments', {
  author: 'priya',
  requested: ['mona'],
  labels: [label('bug', 'd73a4a'), label('payments', '0e8a16')],
});
const rates = pullRequest(102, api, 8, 'Cache exchange rates', { author: 'tomasz', requested: ['priya'] });
github.repositories = [api, attic, web, infra];
github.pullRequests = [
  payments,
  rates,
  pullRequest(103, api, 9, 'Drop the old endpoint', { author: 'mona', reviews: [['tomasz', 'CHANGES_REQUESTED', 3]] }),
  pullRequest(201, web, 3, 'Show totals in the cart', {
    author: 'priya',
    reviews: [['mona', 'APPROVED', 2]],
    labels: [label('Bug', 'b60205')],
  }),
  pullRequest(301, infra, 5, 'Renew certificates early', { author: 'priya', draft: true }),
  pullRequest(302, infra, 6, 'Leads somewhere else', { author: 'tomasz', html_url: 'https://example.com/pull/6' }),
  // What is over, on three pages. The last page is from before the time that PRFlow looks at.
  pastPullRequest(95, api, 6, 'Log every request', {
    author: 'mona',
    opened: 5,
    merged: 3,
    reviews: [
      ['mona', 'COMMENTED', 119], // her own, which is no review
      ['priya', 'APPROVED', 96],
    ],
  }),
  pastPullRequest(94, api, 5, 'Name the queues', { author: 'tomasz', opened: 12, merged: 9 }),
  pastPullRequest(93, api, 4, 'Split the worker', { author: 'tomasz', opened: 104, merged: 100 }),
  pastPullRequest(92, api, 3, 'Try another cache', { author: 'priya', opened: 130, closed: 120 }),
  pastPullRequest(91, api, 2, 'Use one logger', { author: 'priya', opened: 210, merged: 200 }),
  pastPullRequest(200, web, 2, 'Round the buttons', { author: 'tomasz', opened: 11, closed: 10 }),
];

let prflow;
let done = 0;
const step = async (name, act) => {
  const began = Date.now();
  await act();
  console.log(`  ok  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
  if (pictures && prflow)
    await prflow.picture(join(pictures, `${String(++done).padStart(2, '0')}.png`)).catch(() => {});
};
const storedCredentials = () => execFileSync('cmdkey', ['/list'], { encoding: 'utf8' });
const valueOf = (selector) => prflow.ask(`document.querySelector(${JSON.stringify(selector)})?.value`);
/** Everyone in a part of the window, by default the left: the width of each picture, or the initials. */
const seePeople = (expected, part = 'nav') =>
  until(`the pictures ${expected}`, async () => {
    const seen = await prflow.ask(
      `[...document.querySelectorAll('${part} app-avatar')]
        .map((circle) => circle.querySelector('img')?.naturalWidth ?? circle.textContent.trim()).join(' ')`,
    );
    return seen === expected || seen;
  });
const isDark = (page = prflow) => page.ask(`matchMedia('(prefers-color-scheme: dark)').matches`);
/** The numbers at the top of the dashboard, such as "Open 6 1 draft". */
const seeCards = async (...cards) => {
  for (const card of cards) await prflow.see(card);
};
/** The last week of a chart, from the table for those who cannot see it. */
const lastWeek = (chart) =>
  prflow.ask(
    `[...document.querySelectorAll('${chart} tbody tr:last-child td')].map((cell) => cell.textContent.trim())`,
  );
const syncIsOver = () =>
  until('the end of the sync', () => prflow.ask(`!document.querySelector('app-sync-panel progress')`));
const localPart = async () => ({
  notes: await valueOf('#notes'),
  reason: await valueOf('input[aria-label="Reason"]'),
  priority: await prflow.ask(`document.querySelector('app-priority-picker .chosen')?.textContent.trim()`),
  labels: await prflow.ask(
    `[...document.querySelectorAll('app-label-picker .chosen app-label-chip')].map((l) => l.textContent.trim())`,
  ),
  hasFollowUp: (await valueOf('#follow-up')) !== '',
});
const MINE = {
  notes: 'Ask about the limits',
  reason: 'The bank',
  priority: 'Critical',
  labels: ['Urgent'],
  hasFollowUp: true,
};

try {
  await step('starts empty and asks for an account', async () => {
    prflow = await start();
    await prflow.see('Connect PRFlow to GitHub');
    assert.ok(await isDark(), 'dark, as long as nobody chose anything else');
    console.log(`      first start: ready after ${prflow.readyAfter} ms`);
  });

  await step('says why a token was refused, and asks GitHub only once', async () => {
    await prflow.type('Personal access token', 'github_pat_wrong');
    await prflow.press('Enter');
    await prflow.see('GitHub did not accept this token');
    assert.equal(await valueOf('#token'), '');
    assert.deepEqual(
      github.requests.map(({ path, status }) => [path, status]),
      [['/user', 401]],
    );
  });

  await step('connects, and finds the repositories of every owner', async () => {
    await prflow.type('Personal access token', github.token);
    await prflow.click('Connect', 'main');
    await prflow.see('Choose the repositories to follow');
    for (const name of ['acme', 'api', 'web', 'attic', 'globex', 'infra']) await prflow.see(name);
  });

  await step('follows them all with one click', async () => {
    await prflow.click('Select all 3');
    await prflow.click('Show my dashboard');
    await prflow.see('2 pull requests are waiting for you');
    await prflow.see('Open 6');
    await prflow.see('Updated just now');
  });

  await step('shows what was merged and closed in the last 12 weeks, in numbers and in charts', async () => {
    await seeCards('Total 9', 'Open 6', 'Merged 2', 'Closed 1', 'Waiting for review 3', 'Blocked 0');
    assert.deepEqual(await lastWeek('app-velocity-chart'), ['7', '1', '0'], 'opened, merged, closed');
    assert.deepEqual(await lastWeek('app-cycle-time-chart'), ['2d, 1 merged']);
    const pages = github.requests
      .filter(({ path, query }) => path === '/repos/acme/api/pulls' && query.get('state') === 'closed')
      .map(({ query }) => query.get('page') ?? '1');
    assert.deepEqual(pages, ['1', '2'], 'it stops where the 12 weeks end');
    const reviewsOf = (number) =>
      github.requests.some(({ path }) => path === `/repos/acme/api/pulls/${number}/reviews`);
    assert.ok(reviewsOf(6) && reviewsOf(5) && !reviewsOf(4), 'reviews of the last two weeks only');
  });

  await step('copies the week as text', async () => {
    // Not into the clipboard of whoever uses this PC.
    await prflow.ask(`navigator.clipboard.writeText = async (text) => void (window.copied = text); 1`);
    const { state } = await prflow.ask(
      `navigator.permissions.query({ name: 'clipboard-write' }).then(({ state }) => ({ state }))`,
    );
    assert.equal(state, 'granted', 'without a question');
    await prflow.click('Copy', 'main');
    await prflow.see('Copied');
    const [title, ...lines] = (await prflow.ask('window.copied')).split('\n');
    assert.match(title, /^Pull requests, .+ – .+$/);
    assert.deepEqual(lines, [
      '• Merged: 1 (as many as the week before)',
      '• Open: 6, 1 of them a draft',
      '• Average cycle time: 2d',
      '• Average time to first review: 1d 14h', // 24, 45 and 46 hours
    ]);
  });

  await step('shows all that one person opened, from every repository, on one page', async () => {
    await prflow.click('priya', 'nav');
    await prflow.see('3 open pull requests in 3 repositories');
    const page = await prflow.ask(`document.querySelector('main').innerText`);
    for (const words of ['Retry failed payments', 'acme/api', 'Show totals in the cart', 'acme/web'])
      assert.ok(page.includes(words), words);
    for (const words of ['Renew certificates early', 'globex/infra']) assert.ok(page.includes(words), words);
    assert.ok(!page.includes('tomasz') && !page.includes('Drop the old endpoint'), 'only that person');
  });

  await step('shows the pictures people have on GitHub, and initials for everyone else', async () => {
    await seePeople('128 TO 128');
    assert.equal(await prflow.ask(`document.querySelector('main header img').naturalWidth`), 128);
    assert.deepEqual(
      github.pictureRequests.sort((a, b) => a.login.localeCompare(b.login)),
      ['mona', 'priya', 'tomasz'].map((login) => ({ login, size: '80', hasToken: false })),
    );
    await prflow.click('All open', 'nav');
    await prflow.see('Drop the old endpoint');
    assert.ok(
      await prflow.ask(`[...document.querySelectorAll('tbody tr')].every((row) =>
        new Set([...row.querySelectorAll('app-avatar')].map((circle) => circle.getBoundingClientRect().y)).size === 1)`),
      'they are level, with a picture or without',
    );
    await prflow.click('Dashboard', 'nav');
    await seePeople('128 128 TO TO', 'app-review-queue');
    await prflow.see('mona approved Show totals in the cart');
    await seePeople('128', 'app-recent-activity li:first-child');
  });

  await step('shows the labels from GitHub, and finds pull requests by them', async () => {
    await prflow.click('All open', 'nav');
    await prflow.see('acme/api #7 bug payments');
    await prflow.click('Label', 'main');
    await prflow.see('From GitHub');
    await prflow.click('bug', 'main'); // in both repositories, however it is written there
    await prflow.press('Escape');
    await prflow.see('2 of 6');
    await prflow.see('acme/web #3 Bug');
    await prflow.click('Clear filters', 'main');
  });

  await step('keeps a priority, a label, a reason, notes and a follow-up', async () => {
    await prflow.click('Retry failed payments', 'main');
    await prflow.click('Critical', 'aside');
    await prflow.click('Edit labels', 'aside');
    await prflow.type('New label', 'Urgent', 'aside');
    await prflow.click('Add', 'aside');
    await until('the label', () => prflow.ask(`document.querySelector('.chosen app-label-chip') !== null`));
    await prflow.press('Escape');
    await prflow.click('Blocked', 'aside');
    await prflow.type('Reason', MINE.reason, 'aside');
    await prflow.type('Notes', MINE.notes, 'aside');
    await prflow.click('Tomorrow', 'aside');
    await prflow.see('Due in');
    assert.deepEqual(await localPart(), MINE);
  });

  await step('brings in what changed on GitHub and leaves the local part alone', async () => {
    Object.assign(payments, {
      title: 'Retry failed payments twice',
      updated_at: hoursAgo(0),
      labels: [label('ready', '0e8a16')],
    });
    Object.assign(rates, { state: 'closed', merged_at: hoursAgo(0), closed_at: hoursAgo(0), updated_at: hoursAgo(0) });
    await prflow.click('Sync now');
    await prflow.see('Retry failed payments twice');
    await syncIsOver();
    assert.equal(await prflow.ask(`document.querySelector('dd.labels').innerText.trim()`), 'ready');
    assert.deepEqual(await localPart(), MINE);
    await prflow.click('Dashboard', 'nav');
    await prflow.see('Merged Cache exchange rates');
    await seeCards('Total 9', 'Open 5', 'Merged 3', 'Closed 1', 'Blocked 1', '1 more than the week before');
    assert.deepEqual(await lastWeek('app-velocity-chart'), ['7', '2', '0']);
    assert.deepEqual(await lastWeek('app-cycle-time-chart'), ['2d, 2 merged']);
  });

  await step('stops waiting for me once I have commented, until the author answers', async () => {
    const write = async (login) => {
      payments.timeline.push(comment(login));
      payments.updated_at = hoursAgo(0);
      await prflow.click('Sync now');
    };
    await prflow.click('Waiting for me', 'nav');
    await prflow.see('Retry failed payments twice');
    await write('mona');
    await prflow.notSee('Retry failed payments twice');
    await prflow.see('Waiting for me 1');
    await prflow.click('Waiting for author', 'nav');
    await prflow.see('Retry failed payments twice');

    await write('priya');
    await prflow.notSee('Retry failed payments twice');
    await prflow.see('Waiting for me 2');
    await prflow.click('Waiting for me', 'nav');
    await prflow.see('Retry failed payments twice');
    await syncIsOver();
  });

  await step('asks GitHub for no more than what changed', async () => {
    github.requests.length = 0;
    github.pictureRequests.length = 0;
    await prflow.click('Sync now');
    await syncIsOver();
    await prflow.see('Updated just now');
    assert.deepEqual(github.pictureRequests, []);
    // Two lists of every repository, and GitHub answers that nothing in them has changed.
    assert.deepEqual(
      github.requests.map(({ path, query, status }) => `${path} ${query.get('state')} ${status}`).sort(),
      ['acme/api', 'acme/web', 'globex/infra'].flatMap((name) =>
        ['closed', 'open'].map((state) => `/repos/${name}/pulls ${state} 304`),
      ),
    );
  });

  await step('keeps everything in sight without a connection, and says so', async () => {
    github.isDown = true;
    await prflow.click('All open', 'nav');
    await prflow.click('Sync now');
    await prflow.see('could not reach GitHub');
    for (const words of ['Retry failed payments twice', 'Renew certificates early', 'Updated']) await prflow.see(words);
  });

  await step('opens no other site than GitHub', async () => {
    await prflow.click('Leads somewhere else', 'main');
    await prflow.click('Open on GitHub', 'aside');
    await prflow.see('PRFlow only opens pages on github.com.');
    await prflow.click('Dismiss');
  });

  await step('wears the colours that were chosen', async () => {
    await prflow.click('Settings');
    assert.equal(
      await prflow.ask(`document.querySelector('main input[type=radio]:checked').labels[0].innerText`),
      'Dark',
    );
    await prflow.click('Light', 'main');
    await until('light colours', async () => !(await isDark()));
  });

  await step('closes at once, even in the middle of a sync', async () => {
    assert.deepEqual(prflow.problems, [], 'errors in the window');
    Object.assign(github, { isDown: false, delay: 8000 });
    await prflow.click('Sync now');
    await prflow.see('Syncing…');
    const { code, after } = await prflow.close();
    prflow = undefined;
    assert.equal(code, 0);
    assert.ok(after < 3000, `it took ${after} ms`);
    Object.assign(github, { isDown: true, delay: 0 });
  });

  await step('leaves the token in Credential Manager and nowhere else', async () => {
    assert.ok(storedCredentials().includes(CREDENTIAL), 'the token is in Credential Manager');
    const files = readdirSync(data, { recursive: true })
      .map((file) => join(data, file))
      .filter((file) => statSync(file).isFile());
    assert.ok(files.some((file) => file.endsWith('prflow.db')));
    for (const file of files) {
      const content = readFileSync(file);
      for (const encoding of ['utf8', 'utf16le'])
        assert.ok(!content.includes(Buffer.from(github.token, encoding)), `the token is in ${file}`);
    }
    console.log(`      looked through ${files.length} files`);
  });

  await step('has everything again after a restart, still without a connection', async () => {
    prflow = await start();
    console.log(`      next start: ready after ${prflow.readyAfter} ms`);
    assert.ok(!(await isDark()), 'still the chosen colours');
    await seeCards('Total 9', 'Open 5', 'Merged 3', 'Closed 1');
    await seePeople('128 128 TO');
    await prflow.click('All open', 'nav');
    await prflow.click('Retry failed payments twice', 'main');
    await prflow.see('Only on this PC');
    assert.deepEqual(await localPart(), MINE);
  });

  await step('stops asking once the token is revoked, and says what to do', async () => {
    await prflow.see('could not reach GitHub'); // the sync at the start has given up
    Object.assign(github, { isDown: false, token: 'github_pat_the_next_one' });
    github.requests.length = 0;
    await prflow.click('Sync now');
    await prflow.see('GitHub no longer accepts your token.');
    await pause(3000);
    assert.deepEqual(
      github.requests.map(({ path, query, status }) => `${path} ${query.get('state')} ${status}`).sort(),
      ['/repos/acme/api/pulls closed 401', '/repos/acme/api/pulls open 401'],
      'no further than the two lists of the first repository',
    );
  });

  await step('goes on with a new token', async () => {
    await prflow.click('Replace token', 'app-sidebar');
    await prflow.notSee('Next sync');
    await prflow.click('Replace token', 'main');
    await prflow.type('Personal access token', github.token);
    await prflow.click('Connect', 'main');
    await prflow.see('Connected as Mona Lisa');
    await prflow.notSee('GitHub no longer accepts');
    await prflow.see('Updated just now');
  });

  await step('keeps every page inside the window, even the smallest', async () => {
    await prflow.resize(960, 600);
    for (const page of ['Dashboard', 'All open', 'Settings']) {
      await prflow.click(page, 'app-sidebar');
      assert.ok(await prflow.ask('document.documentElement.scrollHeight <= innerHeight'), page);
      const wider = `[...document.querySelectorAll('main, main *')].filter((part) => part.scrollWidth > part.clientWidth + 1
        && ['auto', 'scroll'].includes(getComputedStyle(part).overflowX)).map((part) => part.localName).join(' ')`;
      assert.equal(await prflow.ask(wider), '', `nothing to scroll sideways: ${page}`);
    }
    await prflow.resize();
    await prflow.click('Dark', 'main');
    await until('dark colours', () => isDark());
  });

  const MAIN = 'PRFlow';
  const WIDGET = 'PRFlow widget';
  const look = (title) => desktop.look(prflow.process, title);
  const command = (name) => desktop.command(prflow.process, MAIN, name);
  const minimize = async () => {
    await command('minimize');
    await until('the widget', async () => (await look(WIDGET))?.isVisible ?? 'none');
    return prflow.widget();
  };
  const restore = async () => {
    await command('restore');
    await desktop.bringToFront(prflow.process, MAIN);
    await until('PRFlow without its widget', async () => {
      const [main, widget] = [await look(MAIN), await look(WIDGET)];
      return (!main.isMinimized && widget === null) || { main, widget };
    });
  };
  /** Presses the real mouse on something in the widget, and pulls it as far. */
  const useMouse = async (widget, name, distance) => {
    const scale = await widget.ask('devicePixelRatio');
    const { x, y } = await widget.find(name);
    await desktop.mouse(prflow.process, WIDGET, { x: x * scale, y: y * scale }, distance);
  };
  const placeOfWidget = async () => {
    const { x, y } = await look(WIDGET);
    return { x, y };
  };
  /** Syncs without a click, for when PRFlow is minimized. */
  const sync = () => prflow.ask(`document.querySelector('app-sync-panel button').click()`);
  const TELL_ME = 'Tell me when others open a pull request';
  let place;

  await step('shows the numbers in a widget while it is minimized, on top but out of the way', async () => {
    await prflow.click(TELL_ME, 'main'); // off, until the steps about notifications
    const widget = await minimize();
    await widget.see('2 for you 5 open 2 to review');
    assert.ok(await isDark(widget), 'in the same colours');
    const { x, y, width, height, isOnTop, isInFront } = await look(WIDGET);
    assert.ok(isOnTop, 'above the program that is being used');
    assert.ok(!isInFront, 'which keeps the keyboard');
    const { right, bottom, scale } = await widget.ask(
      `({ right: screen.availLeft + screen.availWidth, bottom: screen.availTop + screen.availHeight, scale: devicePixelRatio })`,
    );
    assert.deepEqual(
      [right - (x + width) / scale, bottom - (y + height) / scale].map(Math.round),
      [16, 16],
      'in the corner of the screen',
    );
    assert.deepEqual(widget.problems, []);
    if (pictures) await widget.picture(join(pictures, 'widget.png'));
  });

  await step('counts again while it stays minimized, and says when it cannot', async () => {
    const widget = await prflow.widget();
    github.pullRequests.push(pullRequest(104, api, 10, 'Log slow queries', { author: 'tomasz', requested: ['mona'] }));
    await sync();
    await widget.see('3 for you 6 open 3 to review');
    assert.deepEqual(await desktop.notifications(), [], 'they are switched off');
    github.pullRequests.pop();
    github.isDown = true;
    await sync();
    await widget.see('PRFlow could not reach GitHub. 3 for you');
    github.isDown = false;
    await sync();
    await widget.see('PRFlow 2 for you 5 open 2 to review');
  });

  await step('moves it with the mouse, also when that is on a number', async () => {
    const before = await placeOfWidget();
    await useMouse(await prflow.widget(), '5 open', [-300, -200]);
    place = await placeOfWidget();
    const missing = Math.hypot(before.x - 300 - place.x, before.y - 200 - place.y);
    assert.ok(missing < 12, `it follows from the first pixels on, but ${missing} are missing`);
    assert.ok(!(await look(WIDGET)).isInFront, 'the keyboard is still elsewhere');
    assert.ok((await look(MAIN)).isMinimized, 'the number was not clicked');
  });

  await step('goes from a number to its list, in front of everything else', async () => {
    await useMouse(await prflow.widget(), '2 for you');
    await until('PRFlow in front', async () => (await look(MAIN)).isInFront);
    await until('no widget', async () => (await look(WIDGET)) === null);
    assert.equal(await prflow.ask('location.pathname'), '/prs/my-turn');
  });

  await step('has its widget as well after Alt + Tab, until it is in front again', async () => {
    await desktop.switchAway(prflow.process, MAIN);
    await until('the widget', async () => (await look(WIDGET))?.isVisible ?? 'none');
    const main = await look(MAIN);
    assert.ok(!main.isInFront && !main.isMinimized, 'PRFlow is only behind another window');
    assert.ok(!(await look(WIDGET)).isInFront, 'the keyboard is where Alt + Tab led');
    assert.deepEqual(await placeOfWidget(), place);
    await desktop.bringToFront(prflow.process, MAIN);
    await until('no widget', async () => (await look(WIDGET)) === null);
    assert.ok((await look(MAIN)).isInFront);
  });

  await step('leaves the widget closed until PRFlow was open again, and finds its place', async () => {
    const widget = await minimize();
    assert.deepEqual(await placeOfWidget(), place);
    await useMouse(widget, 'Close');
    await pause(700);
    assert.equal(await look(WIDGET), null);
    assert.ok((await look(MAIN)).isMinimized);
    await restore();
    await minimize();
  });

  await step('has its widget as well when it comes back only for an instant', async () => {
    await command('restore');
    await command('minimize');
    await pause(700);
    await until('the widget', async () => (await look(WIDGET))?.isVisible ?? 'none');
    await restore();
  });

  await step('does without the widget when it is switched off', async () => {
    const box = 'Show a widget with your numbers while PRFlow is minimized or behind another window';
    await prflow.click('Settings');
    await prflow.click(box, 'main');
    await command('minimize');
    await pause(700);
    assert.ok((await look(MAIN)).isMinimized);
    assert.equal(await look(WIDGET), null);
    await restore();
    await prflow.click(box, 'main');
  });

  await step('ends together with its widget, and puts it back in its place after a restart', async () => {
    assert.deepEqual(prflow.problems, []);
    await minimize();
    await command('close');
    const { code, after } = await prflow.ended();
    assert.equal(code, 0);
    assert.ok(after < 3000, `it took ${after} ms`);
    prflow = await start();
    console.log(`      closed after ${after} ms, next start: ready after ${prflow.readyAfter} ms`);
    await minimize();
    assert.deepEqual(await placeOfWidget(), place);
    await restore();
    await prflow.click('Settings');
  });

  /** Waits until this is the latest of PRFlow's notifications. */
  const seeNotification = async (words, link) => {
    let latest;
    await until(`the notification "${words}"`, async () => {
      [latest] = await desktop.notifications();
      return latest?.words === words || (latest ?? 'none');
    });
    assert.equal(latest.link, link);
  };

  await step('shows what a notification looks like as soon as they are switched on', async () => {
    await prflow.click(TELL_ME, 'main');
    await seeNotification(
      'Notifications are on | This is how PRFlow tells you about new pull requests. | Click one to open it on GitHub.',
      'https://github.com/pulls',
    );
  });

  await step('tells about a new pull request while it is minimized, and flashes in the taskbar', async () => {
    await minimize();
    await look(MAIN); // from here on, only a new flash counts
    github.pullRequests.push(
      pullRequest(106, api, 12, 'Warm up the cache', { author: 'tomasz' }),
      pullRequest(107, api, 13, 'Improve caching', { author: 'mona' }),
    );
    await sync();
    await seeNotification(
      'New pull request from tomasz | Warm up the cache | acme/api #12',
      'https://github.com/acme/api/pull/12',
    );
    await until('a flash in the taskbar', async () => (await look(MAIN)).hasFlashed);
  });

  await step('stops flashing once it is opened, and does not start again while it is in front', async () => {
    const widget = await prflow.widget();
    await widget.see('7 open');
    await widget.click('7 open');
    await until('PRFlow in front', async () => (await look(MAIN)).isInFront);
    await pause(1500); // from one flash to the next, it takes about a second
    assert.ok(!(await look(MAIN)).hasFlashed, 'it stopped');

    github.pullRequests.push(pullRequest(108, api, 14, 'Round the corners', { author: 'priya' }));
    await sync();
    await seeNotification(
      'New pull request from priya | Round the corners | acme/api #14',
      'https://github.com/acme/api/pull/14',
    );
    await pause(300);
    assert.ok(!(await look(MAIN)).hasFlashed, 'it is in sight already');
    await prflow.click('Settings', 'app-sidebar');
  });

  await step('connects in the settings as well, and lists what the account can see by now', async () => {
    await prflow.click('Disconnect', 'main');
    await prflow.click('Yes, disconnect', 'main');
    github.repositories.push(repository(40, 'mona/newcomer'));
    await prflow.type('Personal access token', github.token);
    await prflow.click('Connect', 'main');
    await prflow.see('Connected as Mona Lisa');
    await prflow.see('newcomer');
  });

  const useToken = async (token) => {
    github.token = token;
    await prflow.type('Personal access token', token);
    await prflow.click('Connect', 'main');
    await prflow.see('Connected as Mona Lisa');
  };

  await step('says why an organization is missing when the token covers one owner', async () => {
    github.repositories.push(repository(50, 'initech/payroll'));
    github.covers = ({ owner }) => owner.login === 'acme';
    await prflow.click('Replace token', 'main');
    await useToken('github_pat_for_one_owner');
    await prflow.notSee('newcomer');
    await prflow.notSee('payroll');
    await prflow.click('Is an organization missing?', 'main');
    await prflow.see('Your token covers one owner.');
  });

  await step('leads to a token for several owners, and reports what GitHub still leaves out', async () => {
    await prflow.click('Use a classic token', 'main');
    await prflow.see('Several owners');
    assert.ok(
      await prflow.ask(`(() => {
        const { top } = document.querySelector('app-connect-form').getBoundingClientRect();
        return top >= 0 && top < innerHeight / 2 && document.activeElement.parentElement.innerText.includes('Several');
      })()`),
      'the form is in sight, with the right answer chosen',
    );
    Object.assign(github, { covers: ({ owner }) => owner.login !== 'initech', leftOut: [77] });
    await useToken('ghp_for_several_owners');
    await prflow.see('newcomer');
    await prflow.see('GitHub left out one organization');
    await prflow.notSee('payroll');
  });

  await step('lists that organization once the token is authorized for it', async () => {
    Object.assign(github, { covers: () => true, leftOut: [] });
    await prflow.click('Look again', 'main');
    await prflow.see('payroll');
    await prflow.notSee('left out');
  });

  await step('folds a long list down to what is followed, also from far down in it', async () => {
    const services = Array.from({ length: 60 }, (_, index) => repository(100 + index, `globex/service-${index + 1}`));
    github.repositories.push(...services);
    await prflow.click('Dashboard', 'nav');
    await prflow.click('Settings', 'app-sidebar');
    await prflow.see('globex Following 1 of 61');
    await prflow.notSee('service-');

    const place = () =>
      prflow.ask(`(() => {
        const globex = [...document.querySelectorAll('app-repository-box')].find((b) => b.innerText.includes('globex'));
        const { top, bottom } = globex.getBoundingClientRect();
        return { top, bottom, header: globex.querySelector('header').getBoundingClientRect().top, window: innerHeight };
      })()`);
    await prflow.click('globex', 'main');
    await prflow.click('service-9', 'main'); // the last one
    await prflow.see('globex Following 2 of 61');
    const open = await place();
    assert.ok(open.top < 0 && open.header === 0, `its header stays in sight: ${JSON.stringify(open)}`);
    await prflow.click('globex', 'main');
    await prflow.notSee('service-60');
    await prflow.see('service-9');
    const closed = await place();
    assert.ok(closed.top >= 0 && closed.bottom <= closed.window, `and so does the box: ${JSON.stringify(closed)}`);
  });

  await step(
    'takes over the data of version 0.1, and brings in the labels, pictures and history it did not have',
    async () => {
      const list = (headers) =>
        fetch(`${github.url}repos/acme/web/pulls`, {
          headers: { authorization: `Bearer ${github.token}`, ...headers },
        });
      const etag = (await list()).headers.get('etag');
      assert.equal((await list({ 'if-none-match': etag })).status, 304, 'GitHub has nothing new to say');

      const folder = mkdtempSync(join(data, 'from-0.1-'));
      const database = new DatabaseSync(join(folder, 'prflow.db'));
      database.exec(readFileSync(resolve(import.meta.dirname, '../src-tauri/migrations/0001_initial.sql'), 'utf8'));
      const at = `'${hoursAgo(5)}'`;
      database.exec(`
      PRAGMA user_version = 1;
      INSERT INTO github_account (id, github_id, login, name, connected_at) VALUES (1, 1, 'mona', 'Mona Lisa', ${at});
      INSERT INTO monitored_repositories (id, owner, name, is_private, is_enabled, added_at)
        VALUES (13, 'acme', 'web', 1, 1, ${at});
      INSERT INTO sync_state (repository_id, last_success_at, etag) VALUES (13, ${at}, '${etag}');
      INSERT INTO pull_requests (github_id, repository_id, number, title, author_login, html_url, state, is_draft,
                                 created_at, updated_at, head_branch, base_branch, last_synced_at)
        VALUES (201, 13, 3, 'Show totals in the cart', 'priya', 'https://github.com/acme/web/pull/3', 'open', 0,
                ${at}, ${at}, 'change-3', 'main', ${at});
      INSERT INTO pull_request_metadata (pull_request_id, notes, updated_at) VALUES (201, 'From before', ${at});`);
      database.close();

      assert.deepEqual(prflow.problems, []);
      await prflow.close();
      prflow = await start(folder);
      await prflow.click('All open', 'nav');
      await prflow.see('acme/web #3 Bug');
      await seePeople('128');
      await prflow.click('Show totals in the cart', 'main');
      assert.equal(await valueOf('#notes'), 'From before');
      await prflow.click('Dashboard', 'nav');
      await seeCards('Total 2', 'Open 1', 'Merged 0', 'Closed 1');
      assert.ok(await isDark());
      assert.ok(existsSync(join(folder, 'prflow.v1.bak.db')), 'a copy from before the update');

      assert.deepEqual(prflow.problems, []);
      await prflow.close();
      prflow = await start();
      await prflow.click('Settings');
    },
  );

  await step('forgets the token when disconnecting, but not the pull requests', async () => {
    await prflow.click('Disconnect', 'main');
    await prflow.click('Yes, disconnect', 'main');
    await prflow.see('Not connected');
    assert.ok(!storedCredentials().includes(CREDENTIAL), 'the token is gone from Credential Manager');
    await prflow.click('All open', 'nav');
    await prflow.see('Retry failed payments twice');
  });

  await step('had no errors in the window, and never printed the token', async () => {
    assert.deepEqual(prflow.problems, []);
    assert.ok(!/github_pat|ghp_/.test(prflow.output()));
    assert.equal((await prflow.close()).code, 0);
    prflow = undefined;
  });

  await step('says why it cannot start when its database is damaged, and leaves the file alone', async () => {
    const file = join(mkdtempSync(join(data, 'damaged-')), 'prflow.db');
    writeFileSync(file, 'Not a database any more. '.repeat(400));
    const before = readFileSync(file);
    prflow = await start(dirname(file));
    await prflow.see('PRFlow cannot start');
    console.log(`      ${await prflow.text()}`);
    assert.equal((await prflow.close()).code, 0);
    prflow = undefined;
    assert.ok(readFileSync(file).equals(before));
  });
  console.log('All good.');
} catch (error) {
  console.error(`FAILED: ${error.stack}`);
  if (prflow) {
    console.error(`Errors in the window: ${JSON.stringify(prflow.problems)}\nOutput: ${prflow.output()}`);
    if (pictures) await prflow.picture(join(pictures, 'failed.png')).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  prflow?.kill();
  await desktop.forgetNotifications().catch(() => {});
  desktop.close();
  github.close();
  if (storedCredentials().includes(CREDENTIAL)) {
    execFileSync('cmdkey', [`/delete:github-token.${CREDENTIAL}`], { stdio: 'ignore' });
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
