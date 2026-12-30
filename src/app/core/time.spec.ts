import { NOW, hoursAgo } from '../testing/fixtures';
import { formatAge, formatDuration, formatRelative } from './time';

describe('time', () => {
  it('shows age in the largest unit that stays precise', () => {
    expect(formatAge(hoursAgo(0.005), NOW)).toBe('<1 min');
    expect(formatAge(hoursAgo(0.5), NOW)).toBe('30 min');
    expect(formatAge(hoursAgo(5), NOW)).toBe('5 h');
    expect(formatAge(hoursAgo(23.9), NOW)).toBe('23 h');
    expect(formatAge(hoursAgo(24), NOW)).toBe('1 d');
    expect(formatAge(hoursAgo(24 * 17 + 3), NOW)).toBe('17 d');
  });

  it('never shows a negative age when the clocks disagree', () => {
    expect(formatAge(hoursAgo(-1), NOW)).toBe('<1 min');
    expect(formatRelative(hoursAgo(-0.01), NOW)).toBe('just now');
  });

  it('shows how long something took in two units at most', () => {
    const hours = (amount: number) => formatDuration(amount * 3_600_000);
    expect(hours(0.001)).toBe('<1m');
    expect(hours(0.75)).toBe('45m');
    expect(hours(0.995)).toBe('1h');
    expect(hours(5.4)).toBe('5h');
    expect(hours(23.7)).toBe('1d');
    expect(hours(51)).toBe('2d 3h');
    expect(hours(120)).toBe('5d');
    expect(hours(24 * 12 + 20)).toBe('13d');
  });

  it('describes past and future moments', () => {
    expect(formatRelative(hoursAgo(0.25), NOW)).toBe('15 minutes ago');
    expect(formatRelative(hoursAgo(3), NOW)).toBe('3 hours ago');
    expect(formatRelative(hoursAgo(24 * 3), NOW)).toBe('3 days ago');
    expect(formatRelative(hoursAgo(-2), NOW)).toBe('in 2 hours');
  });
});
