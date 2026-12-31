// What Ear tells before the words are there: that someone speaks, that it was
// only a sound, and that the user has called Isaac.

/** Its sleepers also wake when a task halts. */
function createListening(desk) {
  const { limits, ear } = desk;
  const speaking = new Map(); // utteranceId -> when it began and the last sign
  const heard = new Set(); // sentences that were handled already
  const sleepers = new Set();
  let calledAt = -Infinity; // "Hey Isaac"
  let openedAt = -Infinity; // the user switched the microphone on
  let mic = { on: false };
  // The key that is held to talk. The words of a press may come after the next one.
  let talks = [];

  function wake() {
    for (const up of [...sleepers]) up();
  }
  /** Until something changed, at most `ms`. */
  function wait(ms) {
    return new Promise((resolve) => {
      const up = () => {
        clearTimeout(timer);
        sleepers.delete(up);
        resolve();
      };
      const timer = setTimeout(up, ms);
      timer.unref?.();
      sleepers.add(up);
    });
  }

  // ---- Holding back while someone speaks (CTL-9)

  /** Speech that goes on right after the request, with a breath in between. */
  const goesOn = (memo, at) =>
    memo.spokenAt != null &&
    at >= memo.spokenAt &&
    at - memo.spokenAt < limits.join;
  // Everything else begins while they still speak, like a person who listens.
  // allowedAt: they said yes to it while they spoke. Only what they say since counts.
  const mustWait = (risky, allowedAt = 0) =>
    risky && [...speaking.values()].some((s) => s.at > allowedAt);
  const lastSign = () =>
    Math.max(0, ...[...speaking.values()].map((s) => s.sign));

  function forgetSpeech() {
    speaking.clear();
    wake();
  }
  function announce(utteranceId, at) {
    const isCalled = Date.now() - calledAt < limits.called;
    speaking.set(utteranceId, { at, sign: Date.now(), isCalled });
  }
  /** False if that sentence was heard before. */
  function begin({ utteranceId, startedAt }) {
    if (heard.has(utteranceId)) return false;
    heard.add(utteranceId);
    if (!speaking.has(utteranceId)) announce(utteranceId, startedAt);
    // Sentences come in their order, so the name was in this one.
    if (calledAt >= startedAt) speaking.get(utteranceId).isCalled = true;
    return true;
  }
  function done(utteranceId) {
    heard.add(utteranceId);
    if (heard.size > 200) heard.delete(heard.values().next().value);
    speaking.delete(utteranceId);
    desk.early.end(utteranceId);
    desk.macQuestion.end(utteranceId);
    wake();
  }

  // ---- Ear

  /**
   * The user surely speaks to Isaac: typed, with the key held, after its name, or
   * right after they switched the microphone on.
   */
  const isCalled = ({ utteranceId, source, startedAt, endedAt }) =>
    source === "typed" ||
    (startedAt >= openedAt && startedAt - openedAt < limits.opened) ||
    talks.some((t) => endedAt >= t.from && startedAt <= t.to) ||
    !!speaking.get(utteranceId)?.isCalled;

  /** What is said soon after a sentence for Isaac is for Isaac too. */
  function stayOpen({ source, endedAt }) {
    if (source === "spoken" && mic.on) openedAt = Math.max(openedAt, endedAt);
  }

  /** The words sounded like "stop". A sound without words never pauses. */
  function maybeStop(at) {
    if (desk.active().some(desk.isRunning))
      desk.pause("voice", "Paused. Did you say stop?", at);
  }

  function listen() {
    ear?.on("SpeechStarted", ({ utteranceId, at }) => {
      if (heard.has(utteranceId)) return;
      announce(utteranceId, at);
      desk.early.start(utteranceId);
      desk.macQuestion.start(utteranceId);
    });
    ear?.on("Partial", ({ utteranceId, text, open }) => {
      const s = speaking.get(utteranceId);
      if (s) speaking.set(utteranceId, { ...s, sign: Date.now() });
      if (!open) desk.early.hear(utteranceId, text);
    });
    ear?.on("NoWords", ({ utteranceId }) => done(utteranceId));
    ear?.on("MicState", (next) => {
      // After another app was done with it, it comes back by itself.
      const isBack = ["other_app", "error"].includes(mic.reason);
      if (next.on && !mic.on && !isBack) openedAt = Date.now();
      mic = next;
    });
    ear?.on("Call", ({ action, phase, source }) => {
      if (action === "open" && source === "wake") calledAt = Date.now();
      if (action !== "talk") return;
      const now = Date.now();
      if (phase === "down")
        talks = [...talks.slice(-1), { from: now, to: Infinity }];
      if (phase === "up")
        talks = talks.map((t) => ({ ...t, to: Math.min(t.to, now) }));
    });
  }

  return {
    listen,
    begin,
    done,
    stayOpen,
    goesOn,
    mustWait,
    lastSign,
    forgetSpeech,
    wait,
    wake,
    isCalled,
    maybeStop,
  };
}

module.exports = { createListening };
