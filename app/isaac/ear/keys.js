// The user's own shortcuts (CAL-1 to CAL-3), and noticing that the user takes
// over the app Isaac works in. Shortcuts are written as the Mac library reads
// them: "ctrl+alt+i", "f13", and also "rightOption", "mouse3" or "rightOption twice".
const { createTaps, tapOf } = require("./taps");
const { within } = require("./wait");

const standard = [{ action: "open", keys: "ctrl+alt+i" }];
const actions = "open mic talk pause stop new_task playbook".split(" ");
const pressWithin = 5000;
const moment = 150; // until another app is in front after a click on it
const own = 300; // ms around one of our shortcuts, whose keys aren't a takeover
const trying = "ear-try";

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const isShortcut = (s) =>
  actions.includes(s?.action) &&
  typeof s.keys === "string" &&
  (s.action === "playbook") === !!s.playbookId;

function createKeys({ computer, personal, isWorking, onCall, onTakeover }) {
  const registered = new Map(); // id -> { shortcut } the Mac tells us about
  let taps = []; // shortcuts the Mac has no function for
  let trial = null; // the shortcut that is being tried out
  let listening = false;
  let refused = false; // macOS doesn’t allow it, and nobody chose such a key
  let lastOwn = 0;
  let turn = Promise.resolve(); // one change after the other

  const saved = () =>
    (personal.get("shortcuts") ?? standard).filter(isShortcut);
  const idOf = ({ action, keys, playbookId }) =>
    ["ear", action, playbookId, keys].filter(Boolean).join(":");

  function call({ action, playbookId }, phase) {
    if (phase === "up" && action !== "talk") return;
    const asked = action === "talk" ? phase : "once";
    onCall({
      action,
      phase: asked,
      source: "key",
      ...(playbookId && { playbookId }),
    });
  }

  // ---- What the Mac tells

  computer.on("hotkey", ({ id, phase, at }) => {
    if (id === trying) return trial?.received();
    const shortcut = registered.get(id);
    if (!shortcut) return;
    lastOwn = at;
    call(shortcut, phase);
  });
  const tapping = createTaps({
    has: (keys, action) =>
      (trial && same(trial.keys, keys) && action !== "talk") ||
      taps.some((s) => same(s.keys, keys) && (!action || s.action === action)),
    fire(keys, phase) {
      if (trial && same(trial.keys, keys)) return trial.received();
      for (const s of taps)
        if (same(s.keys, keys) && (s.action === "talk") === (phase !== "once"))
          call(s, phase);
    },
  });
  computer.on("key", (event) => {
    // Command and Shift come here too, also as part of what the user types.
    if ([trial, ...taps].some((s) => s && tapOf(s.keys)?.key === event.key))
      lastOwn = event.at;
    tapping.key(event);
  });

  let looking = false;
  computer.on("user", async ({ what, at, app }) => {
    if (what === "key" || what === "click") tapping.other();
    // Passing over a window with the mouse changes nothing in it.
    if (what === "move" || app?.pid === process.pid) return;
    if (looking || !isWorking()) return;
    looking = true;
    try {
      // Where the system doesn't say where it was, we look who is in front.
      await new Promise((resolve) => setTimeout(resolve, moment));
      if (Math.abs(at - lastOwn) < own) return;
      const front = app ?? (await within(3000, computer.apps.front()));
      if (front?.name) onTakeover({ app: front.name, at });
    } catch (error) {
      console.error("Couldn’t see which app is in front:", error);
    } finally {
      looking = false;
    }
  });

  // ---- Which keys count

  async function listen() {
    const needed = taps.length > 0 || !!(trial && tapOf(trial.keys));
    const wanted = needed || isWorking();
    if (wanted === listening || (refused && !needed)) return;
    try {
      await within(3000, computer.listenKeys(wanted));
      listening = wanted;
      refused = false;
    } catch (error) {
      refused = error.code === "no_permission";
      throw error;
    }
  }
  async function release(id) {
    registered.delete(id);
    await within(3000, computer.hotkeys.release(id));
  }
  async function apply() {
    const all = saved();
    taps = all.filter((s) => tapOf(s.keys));
    const wanted = new Map(
      all.filter((s) => !tapOf(s.keys)).map((s) => [idOf(s), s]),
    );
    for (const id of [...registered.keys()])
      if (!wanted.has(id)) await release(id).catch(report);
    for (const [id, shortcut] of wanted) {
      if (registered.has(id)) continue;
      registered.set(id, shortcut);
      const halts = ["pause", "stop"].includes(shortcut.action);
      await within(
        3000,
        computer.hotkeys.register(id, shortcut.keys, { halts }),
      ).catch((error) => {
        registered.delete(id); // tried again with the next change
        report(error);
      });
    }
    await listen().catch(report);
  }
  const report = (error) => console.error("A shortcut doesn’t work:", error);
  const next = (what) => {
    const done = turn.then(what);
    turn = done.catch(() => {});
    return done;
  };

  // ---- "Press it now"

  /** Waits for the real key press. */
  async function tryOut(keys) {
    const { promise, resolve } = Promise.withResolvers();
    trial = { keys, received: () => resolve(true) };
    const timer = setTimeout(() => resolve(false), pressWithin);
    try {
      if (tapOf(keys)) await listen();
      else await within(3000, computer.hotkeys.register(trying, keys, {}));
      return await promise;
    } finally {
      clearTimeout(timer);
      trial = null;
      if (!tapOf(keys)) await release(trying).catch(report);
    }
  }

  async function record(action, keys, playbookId) {
    const shortcut = { action, keys, ...(playbookId && { playbookId }) };
    const no = (reason, more) => ({ keys, received: false, reason, ...more });
    if (!isShortcut(shortcut)) throw Error("No such action or no keys");
    if (action === "talk" && tapOf(keys)?.twice) return no("unsuitable");
    // Esc alone pauses while Isaac works. Any other meaning would take that away.
    if (/^esc(?:ape)?$/i.test(keys)) return no("reserved");
    const user = saved().find((s) => same(s.keys, keys));
    if (user && idOf(user) !== idOf(shortcut))
      return no("used", { by: user.action });
    if (user && registered.has(idOf(user))) await release(idOf(user));
    try {
      if (!(await tryOut(keys))) return no("not_received");
      const list = [...saved().filter((s) => !same(s.keys, keys)), shortcut];
      const answer = await personal.set("shortcuts", list);
      if (answer?.error) return no("unsaved");
      return { keys, received: true };
    } catch (error) {
      if (error.code === "no_permission")
        return no("no_permission", { needsPermission: true });
      if (error.code === "taken") return no("taken");
      if (error.code === "bad_request") return no("unsuitable");
      throw error;
    } finally {
      await apply(); // the ones from before, or the new one
    }
  }

  return {
    refresh: () => next(apply),
    record: (...wanted) => next(() => record(...wanted)),
  };
}

module.exports = { createKeys };
