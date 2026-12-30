const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ROUND = [1, 10, 100, 1000, 10_000].flatMap((size) => [1, 2, 3, 5].map((digit) => digit * size));

/** How far apart the marks on an axis can be, for numbers of things and for milliseconds. */
export const AMOUNTS: readonly number[] = ROUND;
export const DURATIONS: readonly number[] = [
  ...[1, 2, 3, 6, 12].map((hours) => hours * HOUR),
  ...ROUND.map((days) => days * DAY),
];

/** Marks at round numbers, from zero to where the highest value fits below. At most five. */
export function ticks(max: number, steps: readonly number[]): number[] {
  const step = steps.find((step) => max <= 4 * step) ?? steps[steps.length - 1];
  const amount = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: amount + 1 }, (_, index) => index * step);
}
