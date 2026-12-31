// A line for the mouse: round through the points a model gave, straight away from real
// corners, in steps so small that a drawing app shows no edges.
const STEP = 4; // points of the screen
const MOST = 1000; // steps, so that one line takes a few seconds at most
const CORNER = Math.cos((50 * Math.PI) / 180);

const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const length = ({ x, y }) => Math.hypot(x, y);

/** [{ x, y }, …] -> many more points on one line through all of them. */
function lineThrough(given) {
  const points = given.filter(
    (p, i) => !i || length(minus(p, given[i - 1])) >= 1,
  );
  if (points.length < 2) return points;
  const last = points.length - 1;
  const isClosed = last > 2 && length(minus(points[0], points[last])) < STEP;
  const before = (i) => points[i - 1] ?? (isClosed ? points[last - 1] : null);
  const after = (i) => points[i + 1] ?? (isClosed ? points[1] : null);
  /** The direction of the line at a point. `along`: of the piece that is drawn. */
  const bend = (i, along) => {
    const [a, b] = [before(i), after(i)];
    if (!a || !b) return along;
    const [into, out] = [minus(points[i], a), minus(b, points[i])];
    const turn = (into.x * out.x + into.y * out.y) / length(into) / length(out);
    if (turn < CORNER) return along;
    const way = minus(b, a);
    const scale = length(along) / length(way);
    return { x: way.x * scale, y: way.y * scale };
  };
  const pieces = points.slice(1).map((to, i) => [points[i], to, i]);
  const whole = pieces.reduce((sum, [a, b]) => sum + length(minus(b, a)), 0);
  const step = Math.max(STEP, whole / MOST);
  return [
    points[0],
    ...pieces.flatMap(([a, b, i]) => {
      const along = minus(b, a);
      const [m, n] = [bend(i, along), bend(i + 1, along)];
      const count = Math.max(1, Math.ceil(length(along) / step));
      return Array.from({ length: count }, (_, k) => {
        const t = (k + 1) / count;
        const [h, j, l] = [
          t * t * (3 - 2 * t),
          t * (1 - t) ** 2,
          t * t * (t - 1),
        ];
        const on = (axis) =>
          a[axis] + along[axis] * h + m[axis] * j + n[axis] * l;
        return { x: on("x"), y: on("y") };
      });
    }),
  ];
}

module.exports = { lineThrough };
