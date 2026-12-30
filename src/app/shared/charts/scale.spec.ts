import { AMOUNTS, DURATIONS, ticks } from './scale';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('the marks on an axis', () => {
  it('are round numbers from zero up to the highest value, and few', () => {
    expect(ticks(4, AMOUNTS)).toEqual([0, 1, 2, 3, 4]);
    expect(ticks(9, AMOUNTS)).toEqual([0, 3, 6, 9]);
    expect(ticks(17, AMOUNTS)).toEqual([0, 5, 10, 15, 20]);
    expect(ticks(130, AMOUNTS)).toEqual([0, 50, 100, 150]);
    expect(ticks(9000, AMOUNTS)).toEqual([0, 3000, 6000, 9000]);
  });

  it('are there even if everything is zero', () => {
    expect(ticks(0, AMOUNTS)).toEqual([0, 1]);
  });

  it('are whole hours or days for durations', () => {
    expect(ticks(0.4 * HOUR, DURATIONS)).toEqual([0, HOUR]);
    expect(ticks(20 * HOUR, DURATIONS)).toEqual([0, 6 * HOUR, 12 * HOUR, 18 * HOUR, 24 * HOUR]);
    expect(ticks(4.4 * DAY, DURATIONS)).toEqual([0, 2 * DAY, 4 * DAY, 6 * DAY]);
    expect(ticks(300 * DAY, DURATIONS)).toEqual([0, 100 * DAY, 200 * DAY, 300 * DAY]);
  });
});
