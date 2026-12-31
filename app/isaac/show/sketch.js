// A freehand sketch: from the points a model gave to one calm line on the screen.
// The page draws it with `pathOf` in shapes.js.
const { APART, distance, spanOf } = require("./shapes");

const SHAKY = 16; // within this distance a bend is a shaky hand and not a shape

/** Points of the picture as points of the screen. `box`: where their extent lies there. */
function placed(points, box) {
  const from = spanOf(...points);
  const [across, down] = [box.w / (from.w || 1), box.h / (from.h || 1)];
  return points.map(({ x, y }) => ({
    x: box.x + (x - from.x) * across,
    y: box.y + (y - from.y) * down,
  }));
}

/** Each point becomes the middle of those close around it, the same number on both sides. */
function smooth(points, reach) {
  return points.map((p, i) => {
    let n = 0;
    const isNear = (q) => q && distance(p, q) <= reach;
    while (isNear(points[i - n - 1]) && isNear(points[i + n + 1])) n++;
    const near = points.slice(i - n, i + n + 1);
    const middle = (side) =>
      near.reduce((sum, q) => sum + q[side], 0) / near.length;
    return { x: middle("x"), y: middle("y") };
  });
}

/** Fewer points and no shaking. Null if that leaves no line. */
function calm(points) {
  const { w, h } = spanOf(...points);
  // Less for something small, or an eye would shrink to a dot.
  const reach = Math.min(SHAKY, Math.max(w, h) / 6);
  const steady = smooth(smooth(points, reach), reach);
  const few = [];
  for (const p of steady)
    if (!few.length || distance(few.at(-1), p) >= APART) few.push(p);
  if (few.length < 2) return null;
  // The line ends where it was meant to end.
  return few.length > 2 ? [...few.slice(0, -1), steady.at(-1)] : few;
}

module.exports = { calm, placed };
