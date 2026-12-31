// When the microphone is on. The user decides. It goes off by itself when the
// Mac locks or sleeps, and when another app begins to use the microphone (MIC-2).
const { within } = require("./wait");

const lookEvery = 1000;
const silentFor = 5000; // even a silent room sends sound every 20 ms
const longestWait = 15_000; // between two tries

/**
 * open({ onBlock, onEnd, signal }) -> { close() } as soon as sound comes.
 * exempt(): names of apps that may use the microphone at the same time.
 * onBlock(sound). onOff(why): it went off, whatever is under way was cut.
 * onState(MicState), only if it is another one.
 */
function createSwitch({
  computer,
  open,
  exempt,
  now,
  onBlock,
  onOff,
  onState,
}) {
  let want = false;
  let why = "user"; // why it is off
  let attempt = null; // { signal, mic, done }: opening or open
  let trouble = false;
  let others = false;
  let before = []; // apps that used it already when the user switched it on
  let looking = false;
  let failures = 0;
  let retryAt = 0;
  let lastBlock = 0;
  let timer = null;
  let told = "";

  function state() {
    const on = !!attempt?.mic;
    const reason = on ? trouble && "error" : why;
    return { on, ...(reason && { reason }) };
  }
  function say() {
    const next = state();
    if (JSON.stringify(next) === told) return;
    told = JSON.stringify(next);
    onState(next);
  }

  function shut(reason) {
    const old = attempt;
    attempt = null;
    why = reason;
    trouble = false;
    old?.controller.abort();
    old?.mic?.close();
    if (old) onOff(reason);
    say();
  }
  /** Off until the user turns it on again. */
  function off(reason) {
    want = others = false;
    clearInterval(timer);
    timer = null;
    shut(reason);
    return state();
  }
  /** Off for now. It comes back by itself. */
  function broken() {
    failures++;
    retryAt = now() + Math.min(longestWait, 1000 * 2 ** (failures - 1));
    shut("error");
  }

  async function othersUse() {
    try {
      const apps = await within(3000, computer.mic.usedByOthers());
      const names = apps.map((a) => a.name.toLowerCase());
      // The user switched it on beside these, so only a new one shuts it.
      before = before ? before.filter((n) => names.includes(n)) : names;
      const allowed = [...before, ...exempt().map((n) => n.toLowerCase())];
      others = names.some((name) => !allowed.includes(name));
    } catch {
      // Nobody knows, so what was true a moment ago still counts.
    }
    return others;
  }

  function bring() {
    if (attempt) return attempt.done;
    const mine = { controller: new AbortController(), mic: null };
    const { signal } = mine.controller;
    attempt = mine;
    const start = async () => {
      // This also makes the Mac tell when it locks. Without that it stays off.
      const { locked } = await within(3000, computer.lockState());
      if (signal.aborted) return;
      if (locked) return off("locked");
      if (await othersUse()) return !signal.aborted && shut("other_app");
      if (signal.aborted) return;
      const mic = await open({
        signal,
        onBlock: (block) => {
          if (signal.aborted) return;
          lastBlock = now();
          onBlock(block);
        },
        onEnd: () => !signal.aborted && broken(),
      });
      if (signal.aborted) return mic.close();
      mine.mic = mic;
      lastBlock = now();
      failures = 0;
      why = null;
      say();
    };
    mine.done = start().catch((error) => {
      if (signal.aborted) return;
      if (error?.code === "no_permission") off("no_permission");
      else broken();
    });
    return mine.done;
  }

  async function look() {
    if (looking) return;
    looking = true;
    try {
      const busy = await othersUse();
      if (!want) return;
      if (busy) {
        if (attempt || why !== "other_app") shut("other_app");
      } else if (!attempt) {
        if (why === "other_app" || now() >= retryAt) bring();
      } else if (attempt.mic && now() - lastBlock > silentFor) broken();
    } finally {
      looking = false;
    }
  }

  computer.on("lock", ({ state: s }) => {
    if ((s === "locked" || s === "sleeping") && want) off("locked");
  });

  return {
    /** Off is at once, on takes until sound comes. */
    async set(wanted) {
      if (!wanted) return off("user");
      want = true;
      before = null;
      if (!timer) {
        timer = setInterval(look, lookEvery);
        timer.unref?.();
      }
      await bring();
      say();
      return state();
    },
    off,
    wanted: () => want,
    state,
    /** The sound comes, but nothing can turn it into words. */
    trouble(is) {
      trouble = is;
      say();
    },
  };
}

module.exports = { createSwitch };
