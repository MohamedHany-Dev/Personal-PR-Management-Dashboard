import { NOW, hoursAgo } from '../testing/fixtures';
import { formatAge, formatRelative } from './time';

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

  it('describes past and future moments', () => {
    expect(formatRelative(hoursAgo(0.25), NOW)).toBe('15 minutes ago');
    expect(formatRelative(hoursAgo(3), NOW)).toBe('3 hours ago');
    expect(formatRelative(hoursAgo(24 * 3), NOW)).toBe('3 days ago');
    expect(formatRelative(hoursAgo(-2), NOW)).toBe('in 2 hours');
  });
});
