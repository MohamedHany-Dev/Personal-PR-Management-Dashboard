// What only Windows knows about PRFlow's windows, and what a hand does to them.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export function openDesktop() {
  const script = join(import.meta.dirname, 'desktop.ps1');
  const shell = spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiting = [];
  createInterface({ input: shell.stdout }).on('line', (line) => waiting.shift()(JSON.parse(line)));

  /** Null when the process has no window with this title. */
  const ask = async (process, title, what = {}) => {
    const answer = await new Promise((resolve) => {
      waiting.push(resolve);
      shell.stdin.write(`${JSON.stringify({ process, title, ...what })}\n`);
    });
    if (answer.error) throw new Error(`${title}: ${answer.error}`);
    return answer.isGone ? null : answer;
  };
  return {
    /** Where the window is, in pixels and without its shadow, how it is shown, and whether it flashed since the last look. */
    look: (process, title) => ask(process, title),
    /** 'minimize', 'restore' or 'close', as the window's own buttons do it. */
    command: (process, title, name) => ask(process, title, { do: name }),
    /** Presses Alt + Tab while the window is in front. */
    switchAway: (process, title) => ask(process, title, { do: 'switch' }),
    /** Puts the window in front of all others, as a click on its button in the taskbar does. */
    bringToFront: (process, title) => ask(process, title, { do: 'front' }),
    /** Presses the real mouse at a place in the window and moves it. Without a distance, this is a click. */
    mouse: (process, title, { x, y }, [dx, dy] = [0, 0]) =>
      ask(process, title, { do: 'mouse', x: Math.round(x), y: Math.round(y), dx, dy }),
    /** What PRFlow has in Windows' notification center: the words of each, and where a click leads. */
    notifications: async () => (await ask(null, null, { do: 'notifications' })).notifications,
    forgetNotifications: () => ask(null, null, { do: 'forget' }),
    close: () => shell.stdin.end(),
  };
}
