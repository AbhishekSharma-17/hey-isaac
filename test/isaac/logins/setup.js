// The real gate, Eyes and logins in front of a pretend computer whose library fills
// in made-up logins. A pretend person answers the questions.
const { part } = require("../../../app/isaac/parts");
const { createEyes } = require("../../../app/isaac/eyes");
const { createGate } = require("../../../app/isaac/hands");
const { createLogins } = require("../../../app/isaac/logins");
const { english } = require("../../../app/isaac/personal/texts");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");

const user = { ref: "u", role: "text box", name: "Email", login: "username" };
const password = { ref: "p", role: "password box", name: "Password" };
const place = (control, i) => ({
  x: 20,
  y: 60 + i * 40,
  w: 200,
  h: 24,
  ...control,
});
const page = (url, ...controls) => ({
  page: { url },
  controls: controls.map(place),
});
const amazonUrl = "https://www.amazon.in/ap/signin";
const onePage = () => page(amazonUrl, user, password);
/** The username first. What the Return opens is `next`. */
const twoPages = (next) => ({
  ...page(amazonUrl, user),
  onEnter: (c) => c.change({ ...next, onEnter: undefined }),
});
const chrome = { pid: 300, name: "Chrome", bundle: "com.google.Chrome" };

async function until(what, check) {
  for (let i = 0; i < 2000; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw Error("This never came: " + what);
}

/**
 * setup({ logins, shows, answer, from }) -> what a test needs.
 * answer: "yes", "no", or a function that gets { ask, onAnswer, late }.
 * skip(ms): the clock of the logins and of the library jumps.
 */
function setup({
  logins: vault = {},
  shows = onePage(),
  answer = "yes",
  from = "you",
  isOn = true,
  limits,
} = {}) {
  let skipped = 0;
  const clock = () => Date.now() + skipped;
  const mac = computer({
    app: chrome,
    window: { x: 0, y: 0, w: 1000, h: 700, title: "Sign in", modal: false },
    ...shows,
    ...(vault && { logins: { clock, ...vault } }),
  });
  let task = {
    id: "t1",
    epoch: 1,
    request: "order it",
    corrections: [],
    state: "running",
    lock: "screen",
    needs: [],
    results: [],
    from,
    steps: [],
    ...(from === "tool" && { caller: "Claude Code" }),
  };
  let mayAct = true;
  const tasks = pretend("tasks", {
    mayAct: ({ epoch }) => mayAct && epoch === task.epoch,
    list: () => [task],
  });
  const settings = { passwords: isOn };
  const personal = pretend("personal", {
    active: {
      id: "general",
      name: "Everyday",
      instructions: "",
      facts: [],
      usesGeneral: false,
      recordings: [],
    },
    playbooks: [],
    get: (key) => settings[key],
  });
  const told = [];
  const asked = [];
  const openWindow = (ask, hooks) => {
    asked.push(ask);
    queueMicrotask(async () => {
      hooks.onShown();
      await new Promise((resolve) => setTimeout(resolve, 430));
      if (typeof answer === "function") return answer({ ask, ...hooks });
      hooks.onAnswer({ answer, lasts: "once" });
    });
    return { close() {} };
  };
  const late = {}; // the gate and the logins need each other
  const bridge = Object.fromEntries(
    ["isOn", "isWatching", "fill", "save", "mayLeave"].map((name) => [
      name,
      (...args) => late.logins[name](...args),
    ]),
  );
  // The clock of Eyes doesn't jump, so what it says jumps here.
  bridge.mayLeave = (given) =>
    late.logins.mayLeave({ ...given, at: given.at + skipped });
  const eyes = part(
    "eyes",
    createEyes({
      computer: mac,
      gate: { ask: (...args) => late.gate.ask(...args) },
      store: { get: () => undefined, set: async () => ({ ok: true }) },
      settleMs: 1,
      limitMs: 2000,
      mayLeave: bridge.mayLeave,
    }),
  );
  late.gate = part(
    "gate",
    createGate({
      computer: mac,
      tasks,
      eyes,
      commands: pretend("commands"),
      personal,
      ear: pretend("ear"),
      logins: bridge,
      openWindow,
    }),
  );
  late.logins = part(
    "logins",
    createLogins({
      computer: mac,
      gate: late.gate,
      personal,
      tell: (text) => told.push(text),
      tr: english,
      now: clock,
      limits: { again: 5, ...limits },
    }),
  );
  return {
    ...late,
    mac,
    eyes,
    vault: mac.vault,
    personal,
    tasks,
    told,
    asked,
    settings,
    skip: (ms) => (skipped += ms),
    perform: (step, more) =>
      late.gate.perform({
        taskId: task.id,
        epoch: task.epoch,
        frameId: eyes.latest()?.frameId ?? 1,
        origin: "model",
        step: { effect: "none", ...step },
        ...more,
      }),
    signIn: (hint) =>
      late.gate.perform({
        taskId: task.id,
        epoch: task.epoch,
        origin: "model",
        step: {
          action: "use_login",
          effect: "none",
          ...(hint && { input: { hint } }),
        },
      }),
    save: (name) =>
      late.gate.perform({
        taskId: task.id,
        epoch: task.epoch,
        origin: "model",
        step: {
          action: "save_login",
          effect: "none",
          ...(name && { input: { name } }),
        },
      }),
    /** Stop, Pause and a correction all do this. */
    async stop() {
      mayAct = false;
      await mac.releaseAll();
    },
    /** The user said “carry on”. */
    carryOn() {
      mayAct = true;
      task = { ...task, epoch: task.epoch + 1 };
    },
    otherTask: () => (task = { ...task, id: "t2", epoch: 9 }),
    /** How often the library was asked for something. */
    count: (name) =>
      mac.vault.calls.filter(([called]) => called === "logins." + name).length,
    text: (ref) => mac.now().controls.find((c) => c.ref === ref)?.text ?? "",
    pauses: () =>
      tasks.calls.filter(([name]) => name === "pause").map(([, ...a]) => a),
  };
}

module.exports = {
  amazonUrl,
  onePage,
  page,
  password,
  setup,
  twoPages,
  until,
  user,
};
