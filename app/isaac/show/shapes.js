// The geometry of the marks: from a place in the marks window to lines, and
// where its words go. Runs in the page, tested without one.
const AIR = 5; // between a thing and the line around it
const EDGE = 8; // words stay this far inside the screen
const APART = 5; // between two points of a sketch. Closer ones say nothing
const LONG = 16; // a corner has two sides at least this long, a small circle has none
// A circle of eight points turns by 45° at each, the wall of a house to its roof by more.
const CORNER = Math.cos((50 * Math.PI) / 180);

const right = (b) => b.x + b.w;
const bottom = (b) => b.y + b.h;
const middle = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const grow = (b, by) => ({
  x: b.x - by,
  y: b.y - by,
  w: b.w + 2 * by,
  h: b.h + 2 * by,
});
const overlap = (a, b) =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);
const holds = (a, b) =>
  a.x <= b.x && a.y <= b.y && right(a) >= right(b) && bottom(a) >= bottom(b);
const within = (value, low, high) => Math.max(low, Math.min(value, high));

/** On the edge of the screen half of the line would be missing. */
function onScreen(area, room) {
  const x = Math.max(2, area.x);
  const y = Math.max(2, area.y);
  return {
    x,
    y,
    w: Math.min(room.w - 2, right(area)) - x,
    h: Math.min(room.h - 2, bottom(area)) - y,
  };
}

/** The round line around a box: every corner lies just inside it. */
function ellipse(box, least) {
  const { x, y } = middle(box);
  const rx = Math.max(box.w / Math.SQRT2 + AIR, least);
  const ry = Math.max(box.h / Math.SQRT2 + AIR, least);
  return { x, y, rx, ry };
}
const boxOf = ({ x, y, rx, ry }) => ({
  x: x - rx,
  y: y - ry,
  w: 2 * rx,
  h: 2 * ry,
});

/**
 * An arrow to the nearest edge of a box, from the side with the most room.
 * The tip is exact: it touches the edge and never lies on the thing.
 */
function arrowTo(box, room, reach) {
  const { x, y } = middle(box);
  const sides = [
    { free: room.h - bottom(box), tip: [x, bottom(box)], out: [0, 1] },
    { free: box.y, tip: [x, box.y], out: [0, -1] },
    { free: room.w - right(box), tip: [right(box), y], out: [1, 0] },
    { free: box.x, tip: [box.x, y], out: [-1, 0] },
  ];
  // Below if it fits there, because the words then read on from the thing.
  const { tip, out } =
    sides.find((s) => s.free > reach + 50) ??
    sides.toSorted((a, b) => b.free - a.free)[0];
  const gap = 3;
  const end = { x: tip[0] + out[0] * gap, y: tip[1] + out[1] * gap };
  const start = { x: end.x + out[0] * reach, y: end.y + out[1] * reach };
  return { start, end, out };
}
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
/** The area that holds all points. */
const spanOf = (...points) => {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** An arrow from one thing to another. Both ends stay outside the things. */
function arrowBetween(from, to) {
  const [a, b] = [middle(from), middle(to)];
  const long = Math.hypot(b.x - a.x, b.y - a.y);
  if (overlap(grow(from, 3), grow(to, 3)) || long < 1) return null;
  const [ux, uy] = [(b.x - a.x) / long, (b.y - a.y) / long];
  /** How far the line runs inside a box, from its middle. */
  const inside = ({ w, h }) =>
    Math.min(w / 2 / (Math.abs(ux) || 1e-9), h / 2 / (Math.abs(uy) || 1e-9)) +
    3;
  const [out, back] = [inside(from), inside(to)];
  return {
    start: { x: a.x + ux * out, y: a.y + uy * out },
    end: { x: b.x - ux * back, y: b.y - uy * back },
  };
}

/** The line of a sketch as an SVG path: round through its points, except at real corners. */
function pathOf(line) {
  const isClosed =
    line.length > 3 && distance(line[0], line.at(-1)) < 2 * APART;
  /** The direction of the curve at a point. None at an end or a corner. */
  const direction = (i) => {
    const p = line[i];
    const before = line[i - 1] ?? (isClosed && line.at(-2));
    const after = line[i + 1] ?? (isClosed && line[1]);
    if (!before || !after) return { x: 0, y: 0 };
    const [a, b] = [distance(before, p), distance(p, after)];
    const turn =
      ((p.x - before.x) * (after.x - p.x) +
        (p.y - before.y) * (after.y - p.y)) /
      (a * b || 1);
    if (Math.min(a, b) >= LONG && turn < CORNER) return { x: 0, y: 0 };
    const long = distance(before, after) || 1;
    return { x: (after.x - before.x) / long, y: (after.y - before.y) / long };
  };
  const at = (x, y) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const curves = line.slice(1).map((q, i) => {
    const p = line[i];
    const third = distance(p, q) / 3;
    const [from, to] = [direction(i), direction(i + 1)];
    return `C${at(p.x + from.x * third, p.y + from.y * third)} ${at(q.x - to.x * third, q.y - to.y * third)} ${at(q.x, q.y)}`;
  });
  return `M${at(line[0].x, line[0].y)}${curves.join("")}`;
}

/**
 * shape({ tool, box, to, line, loose }, room) -> { draw, area, side? }
 * draw: what to draw. area: what it covers, so that the words stay off it.
 */
function shape({ tool, box, to, line, loose }, room) {
  // Not sure of the exact place: always a loose circle, whatever was asked for.
  if (loose) {
    const e = ellipse(box, 30);
    return { draw: { kind: "ring", loose: true, ...e }, area: boxOf(e) };
  }
  // A real circle around a wide text would go through everything above and below it.
  const isWide = Math.max(box.w / (box.h || 1), box.h / (box.w || 1)) > 2.2;
  if (tool === "circle" && isWide) {
    const area = onScreen(grow(box, AIR + 3), room);
    const round = Math.min(area.w, area.h) / 2;
    return { draw: { kind: "box", ...area, round }, area };
  }
  if (tool === "circle") {
    const e = ellipse(box, 14);
    return { draw: { kind: "ring", ...e }, area: boxOf(e) };
  }
  if (tool === "box" || tool === "step") {
    const area = onScreen(grow(box, AIR), room);
    return { draw: { kind: "box", ...area }, area };
  }
  if (tool === "underline") {
    const y = Math.min(bottom(box) + 2, room.h - 3);
    const line = { x: box.x, y, w: box.w, h: 0 };
    return {
      draw: { kind: "line", ...line },
      area: spanOf(box, { x: right(box), y: y + 3 }),
    };
  }
  if (tool === "highlight")
    return { draw: { kind: "fill", ...grow(box, 2) }, area: grow(box, 2) };
  if (tool === "write") return { draw: null, area: box };
  if (tool === "freehand")
    return { draw: { kind: "sketch", line }, area: grow(box, 3) };
  const pair = to && arrowBetween(box, to);
  if (pair)
    return {
      draw: { kind: "arrow", ...pair },
      area: grow(spanOf(pair.start, pair.end), 7),
      keep: to,
    };
  const long = tool === "arrow";
  const { start, end, out } = arrowTo(box, room, long ? 76 : 30);
  return {
    draw: { kind: long ? "arrow" : "point", start, end },
    area: grow(spanOf(start, end), 7),
    keep: box, // the words must not cover the thing it points at
    side: out,
  };
}

const NEXT = {
  "0,1": "below",
  "0,-1": "above",
  "1,0": "right",
  "-1,0": "left",
};
/**
 * Where the words go: beside the mark, on the screen, and off everything else.
 * `size` is that of the words, `taken` the other marks and words. Words of an
 * arrow continue it on its far end.
 */
function wordsAt({ area, side, keep }, size, room, taken) {
  const { x, y } = middle(area);
  const { w, h } = size;
  const gap = 8;
  const spots = {
    below: { x: x - w / 2, y: bottom(area) + gap },
    above: { x: x - w / 2, y: area.y - gap - h },
    right: { x: right(area) + gap, y: y - h / 2 },
    left: { x: area.x - gap - w, y: y - h / 2 },
  };
  const order = [NEXT[String(side)], "below", "above", "right", "left"].filter(
    Boolean,
  );
  const inside = { x: EDGE, y: EDGE, w: room.w - 16, h: room.h - 16 };
  const all = order.map((name) => {
    const s = spots[name];
    return {
      x: within(s.x, EDGE, Math.max(EDGE, room.w - EDGE - w)),
      y: within(s.y, EDGE, Math.max(EDGE, room.h - EDGE - h)),
      w,
      h,
    };
  });
  const own = [area, ...(keep ? [keep] : [])];
  const free = (spot, others) => !others.some((b) => overlap(spot, b));
  return (
    all.find((s) => holds(inside, s) && free(s, [...own, ...taken])) ??
    all.find((s) => free(s, own)) ??
    all[0]
  );
}

/** The number of a step: on the corner of its box, but never off the screen. */
const badgeAt = (area, size, room) => ({
  x: within(area.x - size / 2, 2, room.w - size - 2),
  y: within(area.y - size / 2, 2, room.h - size - 2),
  w: size,
  h: size,
});

/** A note in a corner of the screen, below the notes that are there already. */
function cornerAt(corner, size, room, taken) {
  const margin = 24;
  const isTop = corner.startsWith("top");
  const x = corner.endsWith("left") ? margin : room.w - margin - size.w;
  const from = isTop ? margin : room.h - margin - size.h;
  const step = isTop ? 12 : -12;
  const tries = Math.ceil(room.h / 12);
  const spots = Array.from({ length: tries }, (_, i) => ({
    x,
    y: from + i * step,
    ...size,
  })).filter((s) => s.y >= 0 && bottom(s) <= room.h);
  return (
    spots.find((s) => !taken.some((b) => overlap(s, b))) ?? {
      x,
      y: from,
      ...size,
    }
  );
}

if (typeof module !== "undefined")
  module.exports = {
    APART,
    badgeAt,
    cornerAt,
    distance,
    ellipse,
    overlap,
    pathOf,
    shape,
    spanOf,
    wordsAt,
  };
