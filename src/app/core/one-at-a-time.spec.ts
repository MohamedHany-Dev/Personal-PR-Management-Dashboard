import { oneAtATime } from './one-at-a-time';

describe('oneAtATime', () => {
  function slowRun() {
    const finish: ((error?: Error) => void)[] = [];
    const run = vi.fn(
      () => new Promise<void>((resolve, reject) => finish.push((error) => (error ? reject(error) : resolve()))),
    );
    return { run, finish };
  }

  it('answers all calls that come in during a run with one more run', async () => {
    const { run, finish } = slowRun();
    const load = oneAtATime(run);
    let answered = 0;
    const calls = [load(), load(), load()].map((call) => call.then(() => answered++));
    expect(run).toHaveBeenCalledTimes(1);

    finish[0]();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(answered).toBe(0);
    finish[1]();
    await Promise.all(calls);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('starts anew once it has finished, also after a failure', async () => {
    const { run, finish } = slowRun();
    const load = oneAtATime(run);
    const failing = load();
    finish[0](new Error('no answer'));
    await expect(failing).rejects.toThrow('no answer');

    const next = load();
    expect(run).toHaveBeenCalledTimes(2);
    finish[1]();
    await next;
  });
});
