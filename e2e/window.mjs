// Starts PRFlow and works its window the way a person does: by real clicks and key presses, at what is on screen.
import { execFileSync, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';

const PATIENCE = 15_000;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

  let target;
  await until(
    'the window',
    async () => {
      const targets = await fetch(`http://127.0.0.1:${port}/json`)
        .then((r) => r.json())
        .catch(() => []);
      target = targets.find(({ type, url }) => type === 'page' && url.startsWith('http://tauri.localhost'));
      return target !== undefined;
    },
    60_000,
  ).catch((error) => {
    app.kill();
    throw error;
  });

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
  const readyAfter = Date.now() - started;
  await ask(`window.__e2e = (${inPage})(); true`);

  const window = {
    readyAfter,
    problems,
    ask,
    output: () => Buffer.concat(output).toString(),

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

    /** Clicks the middle of a control with this name. Fails if something else covers it. */
    async click(name, within = 'body') {
      let spot;
      await until(`"${name}" to click`, async () => {
        spot = await ask(`__e2e.find(${JSON.stringify(name)}, ${JSON.stringify(within)})`);
        return spot.x !== undefined || spot;
      });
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

    async picture(file) {
      const { data } = await send('Page.captureScreenshot');
      writeFileSync(file, Buffer.from(data, 'base64'));
    },

    /** Closes the window like its close button does. Resolves to the exit code and how long it took. */
    async close() {
      const asked = Date.now();
      execFileSync('taskkill', ['/PID', String(app.pid)], { stdio: 'ignore' });
      const code = await Promise.race([exited, pause(10_000).then(() => 'still running')]);
      if (code === 'still running') app.kill();
      return { code, after: Date.now() - asked };
    },
    kill: () => app.kill(),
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
      control.scrollIntoView({ block: 'center' });
      const box = control.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      const top = document.elementFromPoint(x, y);
      if (!control.contains(top) && !top?.closest('label')?.contains(control))
        return { covered: name, by: top?.outerHTML.slice(0, 200) };
      return { x, y };
    },
  };
}
