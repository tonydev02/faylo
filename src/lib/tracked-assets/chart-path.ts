// Smooth path through the line's points (R1.2, #70). Each segment is a cubic Bezier whose control points sit at the
// horizontal midpoint with the endpoints' heights, so tangents are horizontal at every point and the curve stays
// between neighbouring values (it never overshoots a balance it does not reach).

export type PathPoint = { x: number; y: number };

function format(value: number): string {
  return value.toFixed(1);
}

export function smoothLinePath(points: readonly PathPoint[]): string {
  const [first, ...rest] = points;
  if (first === undefined) return "";
  let path = `M${format(first.x)} ${format(first.y)}`;
  let previous = first;
  for (const point of rest) {
    const middle = format((previous.x + point.x) / 2);
    path += ` C${middle} ${format(previous.y)} ${middle} ${format(point.y)} ${format(point.x)} ${format(point.y)}`;
    previous = point;
  }
  return path;
}
