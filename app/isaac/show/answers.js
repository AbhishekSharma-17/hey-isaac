// The answers: which one is in the bar, which one on a card, and which one
// waits. No windows here. Text starts in the bar and moves to the card once,
// when it gets too long for the bar or needs lines of its own (SHW-2).
const { fitsBar } = require("./format");

const JUST_NOW = 5000; // ms. An answer that just ended was hardly read yet
const IN_BAR = 30_000; // ms after its end
const PINS = 3;
const SHORT = 3; // short answers in the bar at once
const KEPT = 100; // closed answers that late text or a late mark may still name

/** changed(): something is different. gone(id): its marks must go too. */
function createAnswers({ changed, gone, now }) {
  const all = new Map(); // id -> answer, the oldest first
  let bar = [];
  let cards = [];
  let queue = [];
  let isHidden = false; // while it is quiet nobody has seen anything

  const patch = (id, more) => all.set(id, { ...all.get(id), ...more });
  const isPinned = (id) => all.get(id).pinned;
  /** Since when it could be read to its end. */
  const readable = (id) => Math.max(all.get(id).endedAt, all.get(id).shownAt);
  /** Still being written, not seen yet, or finished only a moment ago. */
  const isFresh = (id) =>
    isHidden || all.get(id).endedAt == null || now() - readable(id) < JUST_NOW;
  const without = (list, id) => list.filter((one) => one !== id);

  function known(id) {
    if (!all.has(id)) {
      all.set(id, { id, text: "", notes: [], pinned: false, endedAt: null });
      for (const [old, { closed }] of all) {
        if (all.size <= KEPT) break;
        if (closed) all.delete(old);
      }
    }
    return all.get(id);
  }
  function close(id) {
    if (!all.has(id) || all.get(id).closed) return;
    patch(id, { closed: true, text: "", pinned: false });
    [bar, cards, queue] = [bar, cards, queue].map((list) => without(list, id));
    gone(id);
  }
  function toCard(id) {
    const open = cards.filter((c) => !isPinned(c));
    if (open.some(isFresh)) return (queue = [...queue, id]);
    // The newest one is what you just asked for. Older ones that still wait
    // stay behind "1 more answer".
    open.forEach(close);
    put(id);
  }
  function put(id) {
    patch(id, { shownAt: now() });
    cards = [...cards, id];
  }
  /** The next one that waits, once no open card is in its way. */
  function next() {
    if (!queue.length || cards.some((c) => !isPinned(c))) return;
    const [first, ...rest] = queue;
    queue = rest;
    put(first);
  }
  function show(id) {
    const { text, notes, closed } = known(id);
    if (closed || cards.includes(id) || queue.includes(id)) return;
    if (!fitsBar(text)) {
      bar = without(bar, id);
      return toCard(id);
    }
    if (bar.includes(id) || !(text.trim() || notes.length)) return;
    bar.filter((b) => !isFresh(b)).forEach(close);
    bar.slice(0, -(SHORT - 1)).forEach(close);
    patch(id, { shownAt: now() });
    bar = [...bar, id];
  }

  return {
    start(id) {
      known(id);
    },
    append(id, text) {
      if (typeof text !== "string" || known(id).closed) return;
      patch(id, { text: all.get(id).text + text });
      show(id);
      changed();
    },
    end(id) {
      if (known(id).closed || all.get(id).endedAt != null) return;
      patch(id, { endedAt: now() });
      changed();
    },
    /** Something Isaac adds itself, such as why it drew nothing. */
    note(id, text) {
      const { closed, notes } = known(id);
      if (closed || notes.includes(text)) return;
      patch(id, { notes: [...notes, text] });
      show(id);
      changed();
    },
    isClosed: (id) => !!all.get(id)?.closed,
    close(id) {
      close(id);
      next();
      changed();
    },
    /** All but the pinned ones. */
    closeAll() {
      for (const id of [...all.keys()]) if (!isPinned(id)) close(id);
      changed();
    },
    closeBar() {
      bar.forEach(close);
      changed();
    },
    /** After the quiet time everything gets its full time from now on. */
    hidden(is) {
      if (isHidden && !is)
        for (const id of [...bar, ...cards]) patch(id, { shownAt: now() });
      isHidden = is;
    },
    /** What was in the bar long enough. Returns when to ask again, or null. */
    expire() {
      const left = bar
        .filter((id) => all.get(id).endedAt != null)
        .map((id) => [id, readable(id) + IN_BAR - now()]);
      const over = left.filter(([, ms]) => ms <= 0);
      over.forEach(([id]) => close(id));
      if (over.length) changed();
      const rest = left.filter(([, ms]) => ms > 0).map(([, ms]) => ms);
      return rest.length ? Math.min(...rest) : null;
    },
    /** false if three are pinned already. */
    pin(id) {
      if (!cards.includes(id)) return false;
      const pinned = !isPinned(id);
      if (pinned && cards.filter(isPinned).length >= PINS) return false;
      patch(id, { pinned });
      next();
      changed();
      return true;
    },
    get: (id) => all.get(id) ?? null,
    bar: () => bar.map((id) => all.get(id)),
    cards: () => cards.map((id) => all.get(id)),
    waiting: () => queue.length,
  };
}

module.exports = { IN_BAR, JUST_NOW, PINS, createAnswers };
