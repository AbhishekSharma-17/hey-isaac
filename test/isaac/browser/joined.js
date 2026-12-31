// The real Tasks, Eyes and gate around a browser, real or pretend, with a
// pretend computer, a scripted AI and a person who answers questions.
const { part } = require("../../../app/isaac/parts");
const { createEyes } = require("../../../app/isaac/eyes");
const { createGate } = require("../../../app/isaac/hands");
const { createTasks } = require("../../../app/isaac/tasks");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");

const playbook = {
  id: "general",
  name: "Everyday",
  instructions: "",
  facts: [],
  usesGeneral: false,
  recordings: [],
};
const usage = {
  connection: "demo",
  model: "demo/one",
  role: "fast",
  newIn: 1,
  cacheRead: 0,
  cacheWrite: 0,
  out: 1,
};
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * joined({ browser, think(input), answer, …what the computer shows })
 * think gets every round and gives { steps } or { text }. answer(ask): "yes",
 * "no", or nothing to leave the question open. decide(questions): how a sentence
 * is sorted.
 */
function joined({
  browser,
  think,
  answer = () => "yes",
  // Every new sentence is a task of its own.
  decide = ([{ name }]) => [{ name, value: "queue", confidence: 0.95 }],
  commands = {},
  ...shows
}) {
  const w = { asked: [], rounds: [], shown: {} };
  w.mac = computer(shows);
  w.commands = pretend("commands", commands);
  const settings = { picturesOfApps: { "test.demo": "yes" } };
  w.personal = pretend("personal", {
    active: playbook,
    playbooks: () => [playbook],
    get: (key) => settings[key],
    set: (key, value) => void (settings[key] = value),
  });
  // Each part gets the others before they are there, like in main.js.
  const all = {};
  const wire = (name) =>
    new Proxy(
      {},
      {
        get:
          (_, f) =>
          (...args) =>
            all[name][f](...args),
      },
    );
  const [tasks, gate] = [wire("tasks"), wire("gate")];
  all.eyes = part(
    "eyes",
    createEyes({
      computer: w.mac,
      gate,
      store: w.personal,
      browser,
      settleMs: 0,
      pixels: () => ({ width: 1, height: 1, data: Buffer.alloc(4) }),
    }),
  );
  const openWindow = (ask, hooks) => {
    w.asked.push(ask);
    queueMicrotask(async () => {
      hooks.onShown();
      const said = await answer(ask);
      await later(450); // nobody reads faster, and the gate knows that
      if (said) hooks.onAnswer({ answer: said, lasts: "once" });
    });
    return { close() {} };
  };
  all.gate = part(
    "gate",
    createGate({
      computer: w.mac,
      tasks,
      eyes: all.eyes,
      commands: w.commands,
      personal: w.personal,
      browser,
      openWindow,
    }),
  );
  const show = pretend("show", {
    start: (id) => void (w.shown[id] = ""),
    append: (id, text) => void (w.shown[id] += text),
  });
  const brains = pretend("brains", {
    decide: (questions) =>
      questions[0].name === "worked"
        ? { failed: "slow" }
        : { answers: decide(questions), usage },
    think: async (role, input) => {
      const { taskId, epoch, view } = input;
      w.rounds.push(input);
      return {
        taskId,
        epoch,
        ...(view && { frameId: view.frameId }),
        usage,
        ...(await think(input, w.rounds.length)),
      };
    },
  });
  all.tasks = part(
    "tasks",
    createTasks({
      brains,
      gate,
      eyes: all.eyes,
      computer: w.mac,
      show,
      personal: w.personal,
      browser,
      commands: w.commands,
      ear: pretend("ear", { mic: { on: false } }),
      store: {
        read: async () => [],
        write: async () => {},
        clear: async () => {},
      },
      limits: { sort: 60, join: 0 },
    }),
  );
  let words = 0;
  return Object.assign(w, all, {
    actions: () => all.gate.actions("browser").map((a) => a.name),
    type: (text) => {
      const at = Date.now();
      all.tasks.offer({
        utteranceId: `u${++words}`,
        text,
        startedAt: at,
        endedAt: at,
        source: "typed",
      });
    },
    task: (text) => all.tasks.list().findLast((t) => t.request.includes(text)),
    said: () => Object.values(w.shown).join("\n"),
    async until(what, get, ms = 8000) {
      const end = Date.now() + ms;
      for (;;) {
        const value = await get();
        if (value) return value;
        if (Date.now() > end)
          throw Error(
            `Never happened: ${what}\n${JSON.stringify(all.tasks.list(), null, 1)}\n${JSON.stringify(w.asked)}\n${w.said()}`,
          );
        await later(5);
      }
    },
    end: () => all.tasks.list().forEach((t) => all.tasks.stop("test", t.id)),
  });
}

const step = (action, more) => ({ action, effect: "none", ...more });
/** The number a model would give for this control. name: a text or a pattern. */
const refOf = (view, name) => {
  const found = view.controls.find(
    (c) => c.name === name || (name.test?.(c.name) ?? false),
  );
  if (!found)
    throw Error(
      `No “${name}” in ${view.controls.map((c) => c.name).join(", ")}`,
    );
  return found.ref;
};

module.exports = { joined, refOf, step };
