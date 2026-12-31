// The marks: what may be drawn, where, and for how long. It never clicks,
// scrolls or opens anything. If a place isn't sure, it draws nothing and says so.
const { check } = require("../contracts");
const { displayOf } = require("./layout");
const { calm, placed } = require("./sketch");

const LOOK_EVERY = 400; // ms between two looks if the screen is still the same
const LOOK_LIMIT = 3000; // without an answer by then, nobody knows, so they go
const ALONE = 30_000; // ms for a mark whose answer has no text to close
const NEAR = 4; // points around a thing that belong to it
const NAME = 40; // characters of a name in a message

const around = ({ x, y, w, h }) => ({
  x: x - NEAR,
  y: y - NEAR,
  w: w + 2 * NEAR,
  h: h + 2 * NEAR,
});
const aims = (m) =>
  m.ref != null || m.words != null || m.x != null || m.points != null;
const short = (text) =>
  [...text].length > NAME ? [...text].slice(0, NAME - 1).join("") + "…" : text;

/** Why there is no mark, in words for the user (SHW-5, SHW-10). */
function whyNot(mark, found) {
  if (mark.tool === "freehand")
    return found?.none === "gone"
      ? "The screen changed, so I didn’t sketch on it."
      : "I couldn’t draw that sketch.";
  const name = (mark.words || mark.label || "").replace(/\s+/g, " ").trim();
  const it = name && `“${short(name)}”`;
  if (found?.none === "offscreen")
    return `${it || "That"} is out of view. Say “take me there”.`;
  if (found?.none === "several")
    return `${it || "That"} is there ${found.matches > 1 ? `${found.matches} times` : "more than once"}, so I marked none of them.`;
  if (found?.none === "gone")
    return `I can’t see ${it || "that"} here, so I drew nothing.`;
  return `I’m not sure where ${it || "that"} is, so I drew nothing.`;
}

const within = (ms, promise, wait) =>
  Promise.race([promise, wait(ms).then(() => Promise.reject(Error("late")))]);

/**
 * eyes: same(frameId, [area]), latest(). displays(): the displays now.
 * draw(list): every mark on the screen, each time something is different.
 * say(answerId, text): beside the answer. isShown(answerId): can the user close it?
 */
function createMarks({ eyes, displays, draw, say, isShown, wait, now }) {
  let marks = [];
  let count = 0;
  let isWatching = false;

  function keep(wanted) {
    const left = marks.filter(wanted);
    if (left.length === marks.length) return;
    marks = left;
    draw(marks);
  }
  const frames = () => [...new Set(marks.map((m) => m.frameId))];
  /** The marks whose thing no longer looks as it did. Elsewhere the screen may go on. */
  async function oldOnes(frameId) {
    const mine = marks.filter((m) => m.frameId === frameId && m.box);
    const places = mine.flatMap((m) => [m.box, m.to ?? m.box].map(around));
    if (!mine.length) return [];
    try {
      const same = await within(LOOK_LIMIT, eyes.same(frameId, places), wait);
      return mine.filter((_, i) => !same[2 * i] || !same[2 * i + 1]);
    } catch {
      return mine;
    }
  }
  /** While there are marks: are the things still there? */
  async function watch() {
    if (isWatching) return;
    isWatching = true;
    while (marks.length) {
      const started = now();
      for (const frameId of frames()) {
        const old = await oldOnes(frameId);
        keep((m) => !old.includes(m));
      }
      keep((m) => now() - m.at < ALONE || isShown(m.answerId));
      // A slow look must not keep the computer busy.
      if (marks.length) await wait(Math.max(LOOK_EVERY, 2 * (now() - started)));
    }
    isWatching = false;
  }

  /** The part of a mark that says where: { display, box } or { corner }, or null. */
  function spot(mark, found) {
    if (found?.place) {
      const display = displayOf(displays(), found.place);
      const { frameId } = found.place;
      const boxOf = ({ x, y, w, h }) => ({ x, y, w, h });
      return (
        display && {
          display: display.id,
          box: boxOf(found.place),
          ...(found.to && { to: boxOf(found.to) }), // where an arrow points
          frameId,
        }
      );
    }
    if (mark.tool !== "write" || aims(mark)) return null;
    // A note without a thing: in the corner the user named, on the display that
    // the picture showed.
    const view = eyes.latest();
    const display = view && displayOf(displays(), view.area);
    return (
      display && {
        display: display.id,
        corner: mark.corner ?? "top right",
        frameId: view.frameId,
      }
    );
  }

  return {
    mark(answerId, mark, found) {
      try {
        check("Mark", mark);
        if (found != null) check("Found", found);
      } catch {
        // A broken mark must not cost the answer.
        return say(answerId, "I couldn’t draw one of the marks.");
      }
      if (mark.tool === "clear") return keep(() => false);
      const words = mark.label?.trim();
      if (mark.tool === "write" && !words) return;
      const at = spot(mark, found);
      if (!at)
        return say(
          answerId,
          mark.tool === "write" && !aims(mark) ? words : whyNot(mark, found),
        );
      // For a sketch, `found` is the place of the area around all its points.
      const isSketch = mark.tool === "freehand";
      const line = isSketch && calm(placed(mark.points ?? [], at.box));
      if (isSketch && !line) return say(answerId, whyNot(mark));
      const loose = !isSketch && found?.loose === true;
      marks = [
        ...marks,
        {
          id: `mark-${++count}`,
          answerId,
          tool: mark.tool,
          ...at,
          ...(line && { line }),
          at: now(),
          loose,
          n: mark.n ?? null,
          label: loose
            ? words
              ? `${words} · around here`
              : "Around here"
            : (words ?? ""),
        },
      ];
      draw(marks);
      watch();
    },
    /** Without an answer: all of them. */
    clear: (answerId) =>
      keep((m) => answerId !== undefined && m.answerId !== answerId),
    has: () => marks.length > 0,
    list: () => marks,
  };
}

module.exports = { createMarks, whyNot };
