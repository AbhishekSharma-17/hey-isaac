// Where Isaac's windows go. Only numbers, no windows.
const MARGIN = 16;

const overlap = (a, b) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
const has = (b, { x, y }) =>
  x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
const centre = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });

/** The display a place lies on, or null if it lies on none. */
const displayOf = (displays, place) =>
  displays.find((d) => has(d.bounds, centre(place))) ?? null;

/**
 * The first corner of the work area that covers nothing in `avoid`: marks, the
 * pointer, the bar and pinned cards. If every corner covers something, the one
 * that covers the fewest.
 */
function cardAt(area, size, avoid) {
  const width = Math.min(size.width, area.width - 2 * MARGIN);
  const height = Math.min(size.height, area.height - 2 * MARGIN);
  const xs = [area.x + area.width - MARGIN - width, area.x + MARGIN];
  const ys = [area.y + MARGIN, area.y + area.height - MARGIN - height];
  const spots = [
    { x: xs[0], y: ys[0] },
    { x: xs[0], y: ys[1] },
    { x: xs[1], y: ys[1] },
    { x: xs[1], y: ys[0] },
  ].map((at) => ({ ...at, width, height }));
  const covered = (spot) => avoid.filter((b) => overlap(spot, b)).length;
  return spots.toSorted((a, b) => covered(a) - covered(b))[0];
}

/** The card where it is, after it grew or the screen changed. */
function keepInside(area, { x, y }, size, isLow) {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  const top = isLow ? y - height : y;
  const within = (value, low, high) => Math.max(low, Math.min(value, high));
  return {
    x: within(x, area.x, area.x + area.width - width),
    y: within(top, area.y, area.y + area.height - height),
    width,
    height,
  };
}

module.exports = { cardAt, displayOf, keepInside, overlap };
