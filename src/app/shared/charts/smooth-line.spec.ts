import { smoothLine } from './smooth-line';

/** The height of every point the path names, the ones that bend it included. */
function heights(path: string): number[] {
  return [...path.matchAll(/-?[\d.]+,(-?[\d.]+)/g)].map(([, height]) => Number(height));
}

describe('a smooth line', () => {
  it('goes through every point', () => {
    const path = smoothLine([
      { x: 0, y: 10 },
      { x: 30, y: 40 },
      { x: 60, y: 20 },
    ]);
    expect(path).toMatch(/^M0,10C.+ 30,40C.+ 60,20$/);
  });

  it('shows no value that is not there: it stays between its points', () => {
    const path = smoothLine([0, 0, 90, 90, 10, 80].map((y, index) => ({ x: index * 10, y })));
    const [first, ...bends] = path.split('C').map(heights);
    expect(first).toEqual([0]);
    const [flat, up, high, down] = bends;
    expect(flat).toEqual([0, 0, 0]);
    expect(high).toEqual([90, 90, 90]);
    for (const bend of [up, down]) {
      expect(Math.min(...bend)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...bend)).toBeLessThanOrEqual(90);
    }
    expect(down[1]).toBe(10); // it does not dip below the lowest point before it rises again
  });

  it('is a point when there is only one, and nothing without any', () => {
    expect(smoothLine([{ x: 50, y: 5 }])).toBe('M50,5');
    expect(smoothLine([])).toBe('');
  });
});
