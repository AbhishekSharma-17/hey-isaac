// Areas are { x, y, w, h }, from the top left. On the screen they are in points
// of the whole desktop, so a display on the left has negative numbers.
const proper = (a) =>
  [a?.x, a?.y, a?.w, a?.h].every(Number.isFinite) && a.w > 0 && a.h > 0;
const touches = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const holds = (outer, inner, margin = 0) =>
  outer.x - margin <= inner.x &&
  outer.y - margin <= inner.y &&
  outer.x + outer.w + margin >= inner.x + inner.w &&
  outer.y + outer.h + margin >= inner.y + inner.h;
const has = (area, at, margin = 0) =>
  holds(area, { x: at.x, y: at.y, w: 0, h: 0 }, margin);
const middle = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });

const LARGE = 250;
/**
 * The part of a control that can be used in this window, or null. If its middle is
 * outside, a large part must be left. A strip of a button could lie under a toolbar.
 */
function partIn(area, window) {
  const x = Math.max(area.x, window.x);
  const y = Math.max(area.y, window.y);
  const w = Math.min(area.x + area.w, window.x + window.w) - x;
  const h = Math.min(area.y + area.h, window.y + window.h) - y;
  if (w <= 0 || h <= 0) return null;
  const at = middle(area);
  const beside = at.x < window.x || at.x > window.x + window.w;
  const above = at.y < window.y || at.y > window.y + window.h;
  if (beside && w < Math.min(LARGE, window.w / 2)) return null;
  if (above && h < Math.min(LARGE, window.h / 2)) return null;
  return { x, y, w, h };
}

/** What is left of an area without this part of it, as up to four areas. */
function without(area, hole) {
  if (!touches(area, hole)) return [area];
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  const x = Math.max(area.x, hole.x);
  const w = Math.min(right, hole.x + hole.w) - x;
  const under = hole.y + hole.h;
  return [
    { x: area.x, y: area.y, w: x - area.x, h: area.h },
    { x: x + w, y: area.y, w: right - x - w, h: area.h },
    { x, y: area.y, w, h: hole.y - area.y },
    { x, y: under, w, h: bottom - under },
  ].filter(proper);
}

/** The smallest area around all of them. */
function around(areas) {
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  return {
    x,
    y,
    w: Math.max(...areas.map((a) => a.x + a.w)) - x,
    h: Math.max(...areas.map((a) => a.y + a.h)) - y,
  };
}

/** The ones that hold no other of them. A row and its only button often share a name. */
const innermost = (list) =>
  list.filter(
    (a, i) =>
      !list.some((b, j) => i !== j && holds(a, b) && (!holds(b, a) || j < i)),
  );

// Width and height each have their own scale, because both were rounded.
const toPicture = ({ area, width, height }, a) => ({
  x: Math.round(((a.x - area.x) * width) / area.w),
  y: Math.round(((a.y - area.y) * height) / area.h),
  w: Math.max(1, Math.round((a.w * width) / area.w)),
  h: Math.max(1, Math.round((a.h * height) / area.h)),
});
const toScreen = ({ area, width, height }, { x, y }) => ({
  x: area.x + (x * area.w) / width,
  y: area.y + (y * area.h) / height,
});

module.exports = {
  proper,
  touches,
  holds,
  has,
  middle,
  partIn,
  without,
  around,
  innermost,
  toPicture,
  toScreen,
};
