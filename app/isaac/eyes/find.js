// The Finder: from "button 14", "these words" or a position in a picture to an
// exact place on the screen as it is now. For "act" it says "I don't know" rather
// than guess. For "show" it may be loose, and says so.
const areas = require("./areas");

const NEAR = 10; // points. How far beside a control a model's position may lie
const NEAR_WORDS = 24; // the words of a button are smaller than the button
const SURE = 0.5;
const PART = 0.3; // of its window. Something larger is no one thing that a mark could mean

const none = (why, matches) => ({
  none: why,
  ...(matches != null && { matches }),
});
const plain = (text) =>
  (text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const letters = (text) =>
  plain(text)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const contains = (name, words) =>
  letters(words) !== "" && ` ${letters(name)} `.includes(` ${letters(words)} `);
/** "Send" begins "Send to Priya", but not "Sender". A lone "+" begins nothing. */
const begins = (name, words) =>
  letters(words) !== "" && `${letters(name)} `.startsWith(`${letters(words)} `);
const NOT =
  /(?:^| )(?:\p{L}+n t|dont|cant|cannot|not|no|never|without|nicht|keine?|ne|sans|sin) $/u;
/**
 * Can this control be called by these words? A row is named after everything in it,
 * so there they may stand anywhere, but "Don't Save" is never "Save".
 */
function mayMean({ role, name, near }, words) {
  const full = name || near;
  if (begins(full, words)) return true;
  if (!contains(full, words) || !["row", "item"].includes(role)) return false;
  const text = ` ${letters(full)} `;
  return !NOT.test(text.slice(0, text.indexOf(` ${letters(words)} `) + 1));
}
const isNamed = (words) => (c) => plain(c.name) === plain(words);

/** The same things say the same at the same places. */
const isUnmoved = (seen, frame) =>
  seen.print === frame.print && seen.said === frame.said;

/**
 * changed(frame, at) -> true if it no longer looks the same there. same(frame, areas) ->
 * for each, if it does. newest() -> the last frame.
 */
function createFinder({ computer, sight, changed, same, newest }) {
  const found = (frame, box, by, more) => {
    const { x, y, w, h } = box;
    return { place: { x, y, w, h, frameId: frame.frameId }, by, ...more };
  };

  /** Do the words mean this control? */
  async function fits(words, control, frame) {
    const named = frame.shown.filter(isNamed(words));
    if (named.length) return named.includes(control);
    if (mayMean(control, words)) return true;
    if (contains(control.name || control.near, words)) return false;
    // Its name can be another one than the words on it, so read the screen there.
    const box = await computer.frame(control.ref);
    const seen = await sight.look(frame.app.pid);
    const hits = await sight.findWords(seen, words, box);
    return hits.some((h) => h.sure >= SURE && areas.has(box, areas.middle(h)));
  }

  /** A control from the picture, at the place where it is now. */
  async function byControl(control, frame, use, loose) {
    if (control.pid) {
      // In the Dock or in another window. The mouse finds out by itself if anything is on top.
      const box = await computer.frame(control.ref);
      const { ref, name, pid } = control;
      return found(frame, box, "element", { ref, name, pid });
    }
    const { pid } = frame.app;
    // Lists use the same "Delete" again for another row. What stands beside it tells.
    if (control.near) {
      const { controls } = await sight.look(pid);
      const same = controls.find((c) => c.ref === control.ref);
      if (same?.near !== control.near) return none("gone");
    }
    // Fails if it is gone or has another name or role by now.
    let now = await computer.frame(control.ref);
    // A menu is above everything and may reach out of its window.
    if (control.role !== "menu item") {
      now = await sight.inWindow(now, frame);
      if (!now) return { none: "offscreen", ref: control.ref };
      if (now.cover === "other") return none("gone");
      if (now.cover && use !== "show") return none("unsure");
    }
    return found(frame, now, "element", {
      ref: control.ref,
      name: control.name,
      ...(loose && { loose }),
    });
  }

  async function byNumber({ ref, words, at }, frame, use) {
    const control = frame.controls[ref - 1];
    if (!control) return none("unsure");
    const agree =
      (!at || areas.has(control, at, NEAR)) &&
      (!words || (await fits(words, control, frame)));
    if (!agree && use !== "show") return none("disagree");
    return byControl(control, frame, use, !agree);
  }

  async function byWords({ words, at }, frame, use) {
    // Words and a position together name one control of the picture.
    const meant = at
      ? areas
          .innermost(frame.controls.filter(isNamed(words)))
          .filter((c) => areas.has(c, at, NEAR))
      : [];
    if (meant.length === 1) return byControl(meant[0], frame, use);

    const seen = await sight.look(frame.app.pid);
    if (seen.page !== frame.page) {
      // After a tab was closed another page is there, but the tabs and the address bar
      // are still the ones of the picture. Then the words mean the same as its number.
      const isInPage = (c) =>
        [...frame.webAreas, ...seen.webAreas].some((a) =>
          areas.has(a, areas.middle(c)),
        );
      const same = frame.controls.filter(isNamed(words));
      return same.length === 1 && !at && !isInPage(same[0])
        ? byControl(same[0], frame, use)
        : none("gone");
    }
    // There can be a second one that wasn't read, or a window on top that nobody sees.
    if ((!seen.complete || !seen.found) && use !== "show")
      return none("unsure");
    let hits = areas
      .innermost(seen.controls.filter(isNamed(words)))
      .map((c) => [c, "element", { ref: c.ref, name: c.name }]);
    const docked = frame.controls.filter((c) => c.pid && isNamed(words)(c));
    if (!hits.length && docked.length === 1)
      return byControl(docked[0], frame, use);
    // A button that was renamed. The same words elsewhere are something else.
    const renamed = frame.shown
      .filter((c) => !c.pid)
      .filter((c) => isNamed(words)(c) || mayMean(c, words))
      .some(
        (c) =>
          !seen.controls.some(
            (now) => now.ref === c.ref && now.name === c.name,
          ),
      );
    if (!hits.length && renamed) return none("gone");
    if (!hits.length)
      hits = (await sight.findWords(seen, words))
        .filter((h) => h.sure >= SURE)
        .map((h) => [h, "words", { name: words }]);
    if (!hits.length) return none("gone");
    // A dialog lies over it, so a press there would mean something else.
    const isUnder = ([box]) =>
      box.role !== "menu item" &&
      seen.above.some((w) => areas.has(w, areas.middle(box)));
    if (use !== "show" && hits.some(isUnder)) return none("unsure");
    const near = at
      ? hits.filter(([box]) => areas.has(box, at, NEAR_WORDS))
      : [];
    // After scrolling, an old position can lie on the same words of another row.
    if (hits.length > 1)
      return near.length === 1 && isUnmoved(seen, frame)
        ? found(frame, ...near[0])
        : none("several", hits.length);
    const [box, by, more] = hits[0];
    if (!at || near.length) return found(frame, box, by, more);
    if (use !== "show") return none("disagree");
    return found(frame, box, by, { ...more, loose: true });
  }

  /** All that has a place in the picture: controls, and words that are none. */
  const thingsIn = ({ shown, texts = [], others = [] }) =>
    [...shown, ...texts, ...others.flatMap((o) => o.texts)].filter(
      areas.proper,
    );
  const sizeOf = ({ w, h }) => w * h;
  /**
   * For a mark: the edges of what a model points at, or null. A model is a few points
   * off, and the computer knows exactly where a thing ends.
   */
  function shownAt(frame, at, wanted) {
    const things = thingsIn(frame);
    if (!wanted) {
      const most = sizeOf(frame.window) * PART;
      return things
        .filter((t) => sizeOf(t) < most && areas.has(t, at, NEAR))
        .toSorted((a, b) => sizeOf(a) - sizeOf(b))[0];
    }
    if (!areas.proper(wanted)) return null;
    const inside = things.filter(
      (t) =>
        areas.has(wanted, areas.middle(t)) && areas.holds(wanted, t, 2 * NEAR),
    );
    if (!inside.length) return wanted; // a picture, or a part of one
    const all = areas.around(inside);
    return sizeOf(all) > sizeOf(wanted) / 3 ? all : wanted;
  }

  /** The weakest kind of target, with the strictest rule. */
  async function byPosition({ at, to }, frame, use) {
    if (!areas.has(frame.area, at)) return none("unsure");
    if (use === "show") {
      const wanted =
        to && areas.around([at, to].map((p) => ({ ...p, w: 0, h: 0 })));
      const box = shownAt(frame, at, wanted);
      const [isSame] = await same(frame, [
        box ?? { x: at.x - NEAR, y: at.y - NEAR, w: 2 * NEAR, h: 2 * NEAR },
      ]);
      if (!isSame) return none("gone");
      return box
        ? found(frame, box, "pixels")
        : found(frame, { ...at, w: 0, h: 0 }, "pixels", { loose: true });
    }
    // Nobody can choose a place that is black in the picture.
    if (frame.black.some((b) => areas.has(b, at))) return none("unsure");
    if ((await changed(frame, at)) || frame !== newest()) return none("unsure");
    // What lies there, so that the gate can judge it.
    const hit = areas
      .innermost(frame.shown.filter((c) => areas.has(c, at)))
      .at(-1);
    return found(frame, { ...at, w: 0, h: 0 }, "pixels", {
      ...(hit?.name && { name: hit.name }),
      ...(hit?.pid && { pid: hit.pid }),
    });
  }

  /** target: a Step or a Mark, or the same fields. Always number, then words, then position. */
  async function first(target, frame, use) {
    const point = (x, y) =>
      x == null || y == null ? null : areas.toScreen(frame, { x, y });
    const wanted = {
      ref: target.ref,
      words: plain(target.words) ? target.words : null,
      at: point(target.x, target.y),
      // An arrow has two ends. For other marks both points are one area.
      to: target.tool === "arrow" ? null : point(target.x2, target.y2),
    };
    if (wanted.ref != null) return byNumber(wanted, frame, use);
    if (wanted.words) {
      const hit = await byWords(wanted, frame, use);
      // Misread, or there more than once: for a mark the place in the picture still counts.
      const isLost = hit.none || hit.loose;
      return use === "show" && isLost && wanted.at
        ? byPosition(wanted, frame, use)
        : hit;
    }
    if (wanted.at) return byPosition(wanted, frame, use);
    return none("unsure");
  }

  /** With the second place, where a drag or an arrow ends. */
  return async function find(target, frame, use) {
    const found = await first(target, frame, use);
    const isPair = use === "act" || target.tool === "arrow";
    if (found.none || target.x2 == null || !isPair) return found;
    const at = areas.toScreen(frame, { x: target.x2, y: target.y2 });
    // Dragged out of the Dock it lands nowhere, whatever lies there.
    if (found.pid && areas.has(frame.area, at))
      return { ...found, to: { ...at, w: 0, h: 0, frameId: frame.frameId } };
    const end = await byPosition({ at }, frame, use);
    if (end.none) return end;
    // It begins at an empty place: then only what it points at counts.
    return found.loose && !end.loose ? end : { ...found, to: end.place };
  };
}

module.exports = { createFinder, isUnmoved, none };
