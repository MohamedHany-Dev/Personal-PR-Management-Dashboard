/**
 * Runs something one at a time. All calls that come in during a run are answered by
 * one more run after it, so nobody ends up with an answer older than their question.
 */
export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let current: Promise<void> | undefined;
  let again = false;

  async function runWhileAsked() {
    try {
      while (again) {
        again = false;
        await run();
      }
    } finally {
      current = undefined;
    }
  }

  return () => {
    again = true;
    return (current ??= runWhileAsked());
  };
}
