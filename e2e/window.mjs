// Starts PRFlow and works its window the way a person does: by real clicks and key presses, at what is on screen.
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';

const PATIENCE = 15_000;

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Repeats a question until the answer is true. Fails with the last answer in the message. */
export async function until(what, ask, patience = PATIENCE) {
  const end = Date.now() + patience;
  let last;
  do {
    last = await ask();
    if (last === true) return;
    await pause(50);
  } while (Date.now() < end);
  throw new Error(
    `Waited ${patience / 1000} s for: ${what}\nLast seen: ${typeof last === 'string' ? last : JSON.stringify(last)}`,
  );
}

export async function startPRFlow(exe, environment) {
  const port = await freePort();
  const started = Date.now();
  const app = spawn(exe, {
    env: { ...process.env, ...environment, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  });
  const output = [];
  app.stdout.on('data', (data) => output.push(data));
  app.stderr.on('data', (data) => output.push(data));
  const exited = new Promise((resolve) => app.on('exit', (code) => resolve(code)));

  const main = await openPage(port, false, 60_000).catch((error) => {
    app.kill();
    throw error;
  });
  return {
    ...main,
    readyAfter: Date.now() - started,
    process: app.pid,
    output: () => Buffer.concat(output).toString(),
    /** The page in the small window that is there while PRFlow is minimized or behind another window. */
    widget: () => openPage(port, true),

    /** Waits for the end after the window was told to close. Resolves to the exit code and how long it took. */
    async ended() {
      const asked = Date.now();
      let patience;
      const tooLong = new Promise((resolve) => (patience = setTimeout(resolve, 10_000, 'still running')));
      const code = await Promise.race([exited, tooLong]);
      clearTimeout(patience); // or the test itself would wait for it at its end
      if (code === 'still running') app.kill();
      return { code, after: Date.now() - asked };
    },
    /** Closes the window like its close button does. */
    close() {
      execFileSync('taskkill', ['/PID', String(app.pid)], { stdio: 'ignore' });
      return this.ended();
    },
    kill: () => app.kill(),
  };
}

async function openPage(port, isWidget, patience) {
  let target;
  await until(
    isWidget ? 'the widget' : 'the window',
    async () => {
      const targets = await fetch(`http://127.0.0.1:${port}/json`)
        .then((r) => r.json())
        .catch(() => []);
      target = targets.find(
        ({ type, url }) =>
          type === 'page' && url.startsWith('http://tauri.localhost') && url.endsWith('/widget') === isWidget,
      );
      return target !== undefined;
    },
    patience,
  );

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  const waiting = new Map();
  const problems = [];
  let count = 0;
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) waiting.get(id)?.(error ? Promise.reject(new Error(error.message)) : result);
    if (method === 'Runtime.exceptionThrown')
      problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push(params.entry.text);
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type))
      problems.push(params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      waiting.set(++count, resolve);
      socket.send(JSON.stringify({ id: count, method, params }));
    });
  await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable'].map((method) => send(method)));

  const ask = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await until('the page', () => ask(`document.querySelector('h1') !== null`));
  await ask(`window.__e2e = (${inPage})(); true`);

  const window = {
    problems,
    ask,

    /** What a person can read in the window. */
    text: () => ask('__e2e.text()'),
    see: (words) =>
      until(`"${words}" on screen`, async () => {
        const text = await window.text();
        return text.includes(words) || text;
      }),
    notSee: (words) =>
      until(`"${words}" gone`, async () => {
        const text = await window.text();
        return !text.includes(words) || text;
      }),

    /** The middle of a control with this name. Fails if something else covers it. */
    async find(name, within = 'body') {
      let spot;
      await until(`"${name}" to click`, async () => {
        spot = await ask(`__e2e.find(${JSON.stringify(name)}, ${JSON.stringify(within)})`);
        return spot.x !== undefined || spot;
      });
      return spot;
    },
    async click(name, within) {
      const spot = await window.find(name, within);
      const at = { x: spot.x, y: spot.y, button: 'left', clickCount: 1 };
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at });
      await pause(60);
    },
    /** Clicks into a field, replaces what is in it, and types. */
    async type(name, words, within) {
      await window.click(name, within);
      await window.press('a', { ctrl: true });
      await send('Input.insertText', { text: words });
    },
    async press(key, { ctrl = false } = {}) {
      const code =
        { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 }[key] ?? key.toUpperCase().charCodeAt(0);
      const event = { key, windowsVirtualKeyCode: code, modifiers: ctrl ? 2 : 0 };
      const text = key === 'Enter' ? '\r' : key.length === 1 && !ctrl ? key : undefined;
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        ...event,
        text,
        commands: ctrl && key === 'a' ? ['selectAll'] : [],
      });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
      await pause(60);
    },

    /** Lays the page out as in a window of this size. Without a size, as in its own again. */
    resize: (width, height) =>
      width
        ? send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false })
        : send('Emulation.clearDeviceMetricsOverride'),

    async picture(file) {
      const { data } = await send('Page.captureScreenshot');
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
  };
  return window;
}

/** Runs inside the page. */
function inPage() {
  const tidy = (text) => text.replace(/\s+/g, ' ').trim();
  const textOf = (element) => {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('[aria-hidden="true"]').forEach((decoration) => decoration.remove());
    return copy.textContent;
  };
  const nameOf = (element) =>
    tidy(
      element.getAttribute('aria-label') ??
        (element.labels?.length ? [...element.labels].map(textOf).join(' ') : textOf(element)),
    );
  return {
    text: () => tidy(document.body.innerText),
    find(name, within) {
      const controls = [...document.querySelectorAll(within)]
        .flatMap((region) => [...region.querySelectorAll('a, button, input, select, summary, textarea')])
        .filter((control) => control.checkVisibility());
      const found = controls.filter((control) => nameOf(control) === name || nameOf(control).startsWith(`${name} `));
      const exact = found.filter((control) => nameOf(control) === name);
      const [control] = exact.length ? exact : found;
      if (!control) return { missing: name, controls: controls.map(nameOf).join(' | ') };
      const look = () => {
        const box = control.getBoundingClientRect();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const top = document.elementFromPoint(x, y);
        return control.contains(top) || top?.closest('label')?.contains(control)
          ? { x, y }
          : { covered: name, by: top?.outerHTML.slice(0, 200) };
      };
      const spot = look();
      if (!spot.covered) return spot;
      control.scrollIntoView({ block: 'center' });
      return look();
    },
  };
}
