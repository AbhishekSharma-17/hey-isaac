// One window per card: the open answer, the steps of the task, pinned answers.
const { cardAt, displayOf, keepInside, overlap } = require("./layout");

const WIDTH = 380;
const HIGHEST = 420;
const START = { width: WIDTH, height: 120 };

/**
 * avoid(): what a new card must not cover, in points of the screen.
 * marks(): the part of it that a card has to make room for later as well.
 * act: copy, pin, close, next, keep, remove, bar, each with the id of the card.
 */
function createCards({ openWindow, screen, avoid, marks, marked, act }) {
  const open = new Map(); // id -> { win, view, placed, wasMoved, keyboard }
  let isQuiet = false;

  const areaOf = (bounds) => screen.getDisplayMatching(bounds).workArea;
  function firstArea() {
    const place = marked();
    const display =
      (place && displayOf(screen.getAllDisplays(), place)) ??
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    return display.workArea;
  }
  function put(card, bounds) {
    card.placed = bounds;
    card.win.place(bounds);
  }
  function resize(card, size) {
    const { x, y, height } = card.placed;
    const area = areaOf(card.placed);
    // A card at the bottom of the screen grows upwards.
    const isLow = y + height / 2 > area.y + area.height / 2;
    const at = { x, y: isLow ? y + height : y };
    const bounds = keepInside(area, at, size, isLow);
    put(card, isInTheWay(card, bounds) ? elsewhere(card, bounds) : bounds);
  }
  /** It lies on a mark, and the user hasn't put it there. */
  const isInTheWay = (card, bounds) =>
    !card.wasMoved && marks().some((b) => overlap(bounds, b));
  function elsewhere(card, bounds) {
    const others = [...open.values()].filter((c) => c !== card);
    const taken = [...avoid(), ...others.map((c) => c.placed)];
    return cardAt(areaOf(bounds), bounds, taken);
  }
  function paint({ win, view, keyboard, placed }) {
    const room = Math.min(HIGHEST, areaOf(placed).height - 32);
    win.show({ ...view, keyboard, room });
  }
  function create(id) {
    const others = [...open.values()].map((c) => c.placed);
    const card = { keyboard: 0, wasMoved: false };
    card.placed = cardAt(firstArea(), START, [...avoid(), ...others]);
    const to = (name) => (value) => act[name](id, value);
    card.win = openWindow("card", {
      bounds: card.placed,
      moved() {
        const now = card.win.bounds();
        // The system rounds, so a point more or less is nobody's hand.
        const far = (a, b) => Math.abs(a - b) > 2;
        if (far(now.x, card.placed.x) || far(now.y, card.placed.y))
          card.wasMoved = true;
        card.placed = now;
      },
      left() {},
      on: {
        size({ height } = {}) {
          if (!Number.isFinite(height) || height <= 0) return;
          resize(card, {
            width: WIDTH,
            height: Math.min(Math.ceil(height), HIGHEST),
          });
          if (!isQuiet) card.win.reveal();
        },
        copy: to("copy"),
        pin: to("pin"),
        close: to("close"),
        next: to("next"),
        keep: to("keep"),
        remove: to("remove"),
        bar: to("bar"),
        done: () => card.win.giveBack(),
      },
    });
    open.set(id, card);
    return card;
  }

  return {
    /** views: [{ id, … }], all cards that should be there now. */
    update(views) {
      for (const [id, { win }] of open)
        if (!views.some((v) => v.id === id)) {
          win.close();
          open.delete(id);
        }
      for (const view of views) {
        // While the screen is shared nothing is even made.
        if (isQuiet && !open.has(view.id)) continue;
        const card = open.get(view.id) ?? create(view.id);
        card.view = view;
        paint(card);
      }
    },
    /** A mark appeared below a card that the user hasn't put there: move it. */
    makeRoom() {
      for (const card of open.values())
        if (isInTheWay(card, card.placed))
          put(card, elsewhere(card, card.placed));
    },
    ids: () => [...open.keys()],
    /** The user wants to read with the keyboard. */
    focus(id) {
      const card = open.get(id);
      if (!card || isQuiet) return false;
      card.keyboard++;
      paint(card);
      card.win.takeKeyboard();
      return true;
    },
    quiet(on) {
      isQuiet = on;
      for (const { win } of open.values()) {
        if (on) win.giveBack();
        if (on) win.hide();
        else win.reveal();
      }
    },
    moved() {
      for (const card of open.values())
        put(card, keepInside(areaOf(card.placed), card.placed, card.placed));
    },
  };
}

module.exports = { HIGHEST, WIDTH, createCards };
