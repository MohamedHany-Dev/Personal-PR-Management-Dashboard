// PRFlow from end to end: the real window, database and Credential Manager, against a made-up GitHub on this PC.
//
//   npm run e2e:build     builds the app as a debug build, which accepts the test's settings
//   npm run e2e           runs this file; add a folder to keep pictures: npm run e2e -- pictures
//
// It uses a throw-away data folder and its own credential, so it never touches your PRFlow or your token.
// For the widget it takes the real mouse, three times for less than a second. If you use the mouse as well, it stops.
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
import { hoursAgo, label, pullRequest, repository, startGitHub } from './mock-github.mjs';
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
];

let prflow;
let wasDark;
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
const isDark = () => prflow.ask(`matchMedia('(prefers-color-scheme: dark)').matches`);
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

  await step('shows all that one person opened, from every repository, on one page', async () => {
    await prflow.click('priya', 'nav');
    await prflow.see('3 open pull requests in 3 repositories');
    const page = await prflow.ask(`document.querySelector('main').innerText`);
    for (const words of ['Retry failed payments', 'acme/api', 'Show totals in the cart', 'acme/web'])
      assert.ok(page.includes(words), words);
    for (const words of ['Renew certificates early', 'globex/infra']) assert.ok(page.includes(words), words);
    assert.ok(!page.includes('tomasz') && !page.includes('Drop the old endpoint'), 'only that person');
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
    await until('the end of the sync', () => prflow.ask(`!document.querySelector('app-sync-panel progress')`));
    assert.equal(await prflow.ask(`document.querySelector('dd.labels').innerText.trim()`), 'ready');
    assert.deepEqual(await localPart(), MINE);
    await prflow.click('Dashboard', 'nav');
    await prflow.see('Merged Cache exchange rates');
    await prflow.see('Open 5');
  });

  await step('asks GitHub for no more than what changed', async () => {
    github.requests.length = 0;
    await prflow.click('Sync now');
    await until('the end of the sync', () => prflow.ask(`!document.querySelector('app-sync-panel progress')`));
    await prflow.see('Updated just now');
    // Lists that fit on one page are answered with "not modified". Longer ones have to be read again.
    const paths = github.requests.map(({ path }) => path);
    assert.ok(!paths.some((path) => path.endsWith('/reviews')), `reviews read again: ${paths.join(', ')}`);
    assert.equal(
      github.requests.filter(({ path, status }) => path === '/repos/acme/web/pulls' && status === 304).length,
      1,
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

  await step('wears the colours that were chosen, not those of Windows', async () => {
    wasDark = await isDark();
    await prflow.click('Settings');
    await prflow.click(wasDark ? 'Light' : 'Dark', 'main');
    await until('the other colours', async () => (await isDark()) !== wasDark);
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
    assert.notEqual(await isDark(), wasDark, 'still the chosen colours');
    await prflow.see('Open 5');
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
    assert.equal(github.requests.length, 1);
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
    }
    await prflow.resize();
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
  let place;

  await step('shows the numbers in a widget while it is minimized, on top but out of the way', async () => {
    const widget = await minimize();
    await widget.see('2 for you 5 open 2 to review');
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
    const sync = () => prflow.ask(`document.querySelector('app-sync-panel button').click()`);
    github.pullRequests.push(pullRequest(104, api, 10, 'Log slow queries', { author: 'tomasz', requested: ['mona'] }));
    await sync();
    await widget.see('3 for you 6 open 3 to review');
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
    const box = 'Show a widget with your numbers while PRFlow is minimized';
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

  await step('takes over the data of version 0.1, and brings in the labels it did not have', async () => {
    const list = (headers) =>
      fetch(`${github.url}repos/acme/web/pulls`, { headers: { authorization: `Bearer ${github.token}`, ...headers } });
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
    await prflow.click('Show totals in the cart', 'main');
    assert.equal(await valueOf('#notes'), 'From before');
    assert.ok(existsSync(join(folder, 'prflow.v1.bak.db')), 'a copy from before the update');

    assert.deepEqual(prflow.problems, []);
    await prflow.close();
    prflow = await start();
    await prflow.click('Settings');
  });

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
  desktop.close();
  github.close();
  if (storedCredentials().includes(CREDENTIAL)) {
    execFileSync('cmdkey', [`/delete:github-token.${CREDENTIAL}`], { stdio: 'ignore' });
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
