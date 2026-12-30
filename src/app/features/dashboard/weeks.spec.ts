import { NOW, past } from '../../testing/fixtures';
import { WEEKS, averageFirstReview, weeksUntil } from './weeks';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A moment in 2026 on this PC, wherever it is. */
const local = (month: number, day: number, hour = 0, minute = 0) => new Date(2026, month - 1, day, hour, minute);
const at = (...moment: Parameters<typeof local>) => local(...moment).toISOString();

describe('the last twelve weeks', () => {
  it('have seven whole days each, and the last one ends today', () => {
    const weeks = weeksUntil(NOW, []);
    expect(weeks).toHaveLength(WEEKS);
    expect(weeks[11]).toMatchObject({ firstDay: local(12, 23).getTime(), lastDay: local(12, 29).getTime() });
    expect(weeks[10]).toMatchObject({ firstDay: local(12, 16).getTime(), lastDay: local(12, 22).getTime() });
    expect(weeks[0]).toMatchObject({ firstDay: local(10, 7).getTime(), lastDay: local(10, 13).getTime() });
  });

  it('count what happened on their days, from midnight to midnight', () => {
    const weeks = weeksUntil(NOW, [
      past({ createdAt: at(12, 23), closedAt: at(12, 29, 23, 59) }),
      past({ createdAt: at(12, 22, 23, 59), closedAt: at(12, 23, 1) }),
      past({ createdAt: at(12, 20), closedAt: at(12, 22, 12), state: 'closed' }),
      past({ createdAt: at(12, 24), closedAt: null, state: 'open' }),
      past({ createdAt: at(3, 1), closedAt: at(10, 6, 23, 59) }), // the day before the first week
    ]);
    const counts = weeks.map(({ opened, merged, closed }) => [opened, merged, closed]);
    expect(counts.slice(10)).toEqual([
      [2, 0, 1],
      [2, 2, 0],
    ]);
    expect(counts.slice(0, 10)).toEqual(Array(10).fill([0, 0, 0]));
  });

  it('average the time from opening to merging over what was merged', () => {
    const weeks = weeksUntil(NOW, [
      past({ createdAt: at(12, 23, 9), closedAt: at(12, 24, 9) }),
      past({ createdAt: at(12, 23, 9), closedAt: at(12, 26, 9) }),
      past({ createdAt: at(11, 1), closedAt: at(12, 28), state: 'closed' }),
      past({ createdAt: at(11, 1), closedAt: null, state: 'open' }),
    ]);
    expect(weeks[11].cycleTime).toBe(2 * DAY);
    expect(weeks[10].cycleTime).toBeNull();
  });

  it('average the time until someone looked at a pull request for the first time', () => {
    const [week] = weeksUntil(NOW, []).slice(-1);
    const looked = [
      past({ createdAt: at(12, 23, 9), firstReviewAt: at(12, 23, 11) }),
      past({ createdAt: at(12, 23, 9), firstReviewAt: at(12, 23, 15), closedAt: null, state: 'open' }),
      past({ createdAt: at(12, 1), firstReviewAt: at(12, 22, 23) }),
      past({ createdAt: at(12, 1) }),
    ];
    expect(averageFirstReview(week, looked)).toBe(4 * HOUR);
    expect(averageFirstReview(week, [])).toBeNull();
  });
});
