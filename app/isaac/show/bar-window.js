// The bar: what it says now, when it is there, and what is typed into it.
const { BarBounds } = require("./bar-bounds");
const { overlap } = require("./layout");
const { MOST_TYPED, length } = require("./format");

const REST = { width: 280, height: 44 };
const UNUSED = 6000; // ms until an idle bar goes away
const LOW = 16; // from the lower edge of the screen
const LEAST = { width: 180, height: 44 };

const whole = (n) => Number.isFinite(n) && n > 0;

/**
 * facts() -> what it shows now. act: what the user can do here.
 * screen: Electron's. openWindow: see windows.js.
 */
function createBar({ openWindow, screen, facts, act, after }) {
  const layout = new BarBounds();
  let win = null;
  let size = REST;
  let isQuiet = false;
  let isCalled = false; // the user opened it and it wasn't used since
  let isTyping = false; // it has the keyboard, because the user wanted to type
  let isHovered = false;
  let hasDraft = false;
  let keyboard = 0;
  let refused = { n: 0, text: "", why: "", pasted: false };
  let typed = 0;
  let resting = null; // stops the timer that hides it
  let marked = []; // what the marks need to have free
  let isAside = false; // it made room for them
  let isListening = false;
  let closedAt = null; // what there was to see when the user closed it. Null: not closed

  const here = () =>
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  /** Where it belongs, or at the lower edge while a mark needs its place. */
  function spot(at = layout.last) {
    if (!isAside) return at;
    const { workArea } = screen.getDisplayMatching(at);
    return { ...at, y: workArea.y + workArea.height - at.height - LOW };
  }
  const same = (a, b) => a.x === b.x && a.y === b.y;
  function put(bounds) {
    // For a moment the system can still report where it was before.
    layout.appeared();
    win.place(bounds);
  }
  function moved() {
    const now = win.bounds();
    const home = layout.last;
    if (same(now, spot()) || same(layout.fit(screen, now), home)) return;
    // The user has put it there, so it stays, marks or not.
    marked = [];
    isAside = false;
  }
  function place() {
    const home = layout.fit(screen, isAside ? layout.last : win.bounds(), size);
    isAside = marked.some((b) => overlap(b, home));
    put(spot());
  }
  function open() {
    if (win) return win;
    layout.fit(screen, layout.place(here().workArea, null, REST));
    win = openWindow("bar", {
      bounds: layout.last,
      moved,
      left() {
        isTyping = false;
        update();
      },
      on: {
        size({ width, height } = {}) {
          if (!whole(width) || !whole(height)) return;
          size = {
            width: Math.max(LEAST.width, width),
            height: Math.max(LEAST.height, height),
          };
          place();
        },
        typed: send,
        draft(has) {
          hasDraft = has === true;
          update();
        },
        keyboard: type,
        done: () => isTyping || win.giveBack(),
        leave,
        hover(is) {
          isHovered = is === true;
          act.hover(isHovered);
          update();
        },
        stop: () => act.stop(),
        pause: () => act.pause(),
        resume: () => act.resume(),
        hide() {
          close();
          act.hide();
        },
        mic: (on) => act.mic(on === true),
        choose: (choice) => act.choose(choice),
        close: (id) => act.close(id),
        keep: () => act.keep(),
        card: () => act.card(),
        steps: () => act.steps(),
      },
    });
    return win;
  }

  function view() {
    const v = { ...facts(), keyboard, refused, quiet: isQuiet };
    if (!isQuiet) return v;
    // While the screen is shared only questions and the buttons stay (SET-7).
    const text = v.look === "asking" ? v.text : "";
    const none = { partial: "", count: null, others: 0, answers: [] };
    return { ...v, ...none, text };
  }
  /** Nobody could answer a question that isn't there (SET-7). */
  const isAsked = (v) => v.look === "asking" || !!v.doubt;
  const isBusy = (v) => ["thinking", "working", "paused"].includes(v.look);
  const isNeeded = (v) =>
    v.look !== "ready" ||
    v.mic.on ||
    v.answers.length > 0 ||
    !!v.doubt ||
    hasDraft ||
    isTyping ||
    isHovered;

  /** Brings back a bar that the user closed: news for them, or new work. */
  function news(v) {
    if (isAsked(v) || v.look === "paused" || v.answers.length)
      return [
        v.look,
        v.text,
        v.doubt?.text,
        ...v.answers.map((a) => a.id),
      ].join();
    return isBusy(v) ? "busy" : "";
  }
  function isClosed(v) {
    if (closedAt === null || news(v) === closedAt) return closedAt !== null;
    closedAt = news(v) ? null : "";
    return closedAt !== null;
  }

  function hide() {
    isCalled = false;
    win?.hide();
  }
  /** Shows what is true now, and shows or hides the bar itself. */
  function update() {
    resting?.();
    resting = null;
    const v = view();
    const wasListening = isListening;
    isListening = v.mic.on;
    if (isListening && !wasListening) closedAt = null; // nobody listens unseen
    const isUnused = isQuiet
      ? !isAsked(v) && !isBusy(v)
      : !isCalled && !isNeeded(v);
    if (isClosed(v) || isUnused) {
      win?.show(v);
      return win?.hide();
    }
    open().show(v);
    win.reveal();
    if (!isNeeded(v)) resting = after(UNUSED, hide);
  }
  function type() {
    if (isQuiet && !isAsked(view())) return;
    isTyping = true;
    open().takeKeyboard();
  }
  /** The user called: on the display they are at, unless they moved the bar. */
  function call(withKeyboard) {
    isCalled = true;
    closedAt = null;
    if (isQuiet) return;
    const isNew = !win;
    open();
    if (!isNew && !win.isVisible()) {
      const to = layout.open(here().workArea, win.bounds());
      if (to) put(to);
    }
    if (withKeyboard) {
      keyboard++;
      type();
    }
    update();
  }
  /** The shortcut once more. A draft stays, and a running task goes on. */
  function close() {
    isTyping = false;
    isHovered = false;
    win.giveBack();
    act.leave();
    hide();
    closedAt = news(view());
    update();
  }
  function leave() {
    isTyping = false;
    win.giveBack();
    if (!act.leave()) hide();
    update();
  }

  function refuse(text, why, pasted) {
    refused = { n: refused.n + 1, text, why, pasted };
    update();
  }
  /** What was typed goes the same way as what was said, whole or not at all. */
  async function send({ text, startedAt, pasted: isPasted } = {}) {
    if (typeof text !== "string" || !text.trim()) return;
    const pasted = isPasted !== false; // only the page can say that it was typed
    // The page says so first. This is the check that counts.
    if (length(text) > MOST_TYPED)
      return refuse(
        text,
        `Isaac takes up to ${MOST_TYPED.toLocaleString("en")} characters at once. Nothing was sent.`,
        pasted,
      );
    const endedAt = Date.now();
    isTyping = false;
    hasDraft = false;
    isCalled = false;
    win.giveBack();
    act.asked();
    try {
      const answer = await act.typed({
        utteranceId: `typed-${endedAt}-${++typed}`,
        text,
        startedAt: whole(startedAt) ? Math.min(startedAt, endedAt) : endedAt,
        endedAt,
        source: "typed",
        pasted,
      });
      if (answer === "pass")
        refuse(text, "Isaac didn’t know what to do with this.", pasted);
    } catch {
      refuse(text, "That didn’t reach Isaac. Try again.", pasted);
    }
  }

  return {
    update,
    call,
    close,
    hasKeyboard: () => isTyping && !!win?.isVisible(),
    leave,
    quiet(on) {
      isQuiet = on;
      if (on) win?.giveBack();
      isTyping = false;
      isCalled = false;
      update();
    },
    /** The displays changed. */
    moved() {
      if (win) place();
    },
    /** boxes: what the marks need to have free. None: back to where it was. */
    makeRoom(boxes) {
      marked = boxes;
      if (win) place();
    },
    bounds: () => (win?.isVisible() ? win.bounds() : null),
  };
}

module.exports = { UNUSED, createBar };
