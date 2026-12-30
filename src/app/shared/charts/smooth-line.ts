interface Point {
  x: number;
  y: number;
}

/**
 * The path of a curve through all points, for an SVG. It never swings beyond them, so it
 * shows no value that is not there. (Fritsch and Carlson, for points at equal distances.)
 */
export function smoothLine(points: readonly Point[]): string {
  if (!points.length) return '';
  const slopes = points.slice(1).map((point, index) => (point.y - points[index].y) / (point.x - points[index].x));
  // Flat where the line turns around, and nowhere steeper than its flatter side allows.
  const tangents = points.map((_, index) => {
    const [before, after] = [slopes[index - 1], slopes[index]];
    if (before === undefined || after === undefined) return before ?? after;
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  const bends = slopes.map((_, index) => {
    const [from, to] = [points[index], points[index + 1]];
    const third = (to.x - from.x) / 3;
    const leave = { x: from.x + third, y: from.y + tangents[index] * third };
    const arrive = { x: to.x - third, y: to.y - tangents[index + 1] * third };
    return `C${[leave, arrive, to].map(write).join(' ')}`;
  });
  return `M${write(points[0])}${bends.join('')}`;
}

function write({ x, y }: Point): string {
  return `${Number(x.toFixed(2))},${Number(y.toFixed(2))}`;
}
