// A small world around the real Tasks: pretend Eyes, Brains, gate, Ear, Show
// and computer. The gate behaves like the real one: it may ask, takes a moment,
// and asks mayAct right before it does something. `did` holds what really happened.
const { afterEach } = require("node:test");
const { createTasks } = require("../../../app/isaac/tasks");
const { part } = require("../../../app/isaac/parts");
const { pretend } = require("../pretend/part");
const { computer } = require("../pretend/computer");

// No task outlives its test.
let worlds = [];
afterEach(() => {
  for (const w of worlds) {
    if (w.brains.next) w.brains.think = () => new Promise(() => {});
    for (const t of w.tasks.list()) w.tasks.stop("test", t.id);
  }
  worlds = [];
});

const later = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** Until something is true. Fails after a second and names it. */
async function until(what, ms = 1000) {
  const end = Date.now() + ms;
  while (!what()) {
    if (Date.now() > end) throw Error("never happened: " + what);
    await later(1);
  }
}

const usage = {
  connection: "demo",
  model: "demo/one",
  role: "fast",
  newIn: 1,
  cacheRead: 0,
  cacheWrite: 0,
  out: 1,
};
const spec = (name, risk, lock) => ({
  name,
  description: name,
  version: 1,
  input: {},
  risk,
  lock,
  undo: false,
});
const actions = [
  spec("press", 1, "app"),
  spec("fill", 1, "app"),
  spec("scroll", 0, "app"),
  spec("open_app", 1, "screen"),
  spec("press_keys", 1, "screen"),
  spec("send", "ask", "app"),
  spec("find_files", 0, "none"),
  spec("find_person", 0, "none"),
  spec("volume", 1, "none"),
  spec("use_login", 2, "screen"),
];
const button = (ref, name) => ({
  ref,
  role: "button",
  name,
  x: ref * 10,
  y: 0,
  w: 10,
  h: 10,
});
const press = (words, more) => ({
  action: "press",
  words,
  effect: "none",
  ...more,
});
const send = (text = "Hello") => ({ action: "send", text, effect: "send" });
const planned = (id, needs = [], more) => ({
  id,
  needs,
  goal: `Goal ${id}`,
  expect: "",
  who: "decide",
  approval: false,
  ...more,
});

// What the real think() reads (app/isaac/brains/index.js). Anything else is lost.
const known = [
  "taskId",
  "epoch",
  "request",
  "corrections",
  "words",
  "view",
  "held",
  "playbookId",
  "plan",
  "stepId",
  "last",
  "talk",
  "browser",
  "read",
  "results",
  "failed",
];
/** The same input in the words of these tests. */
function understood(input, tasks) {
  const lost = Object.keys(input).filter((k) => !known.includes(k));
  if (lost.length) throw Error("Brains doesn't read " + lost);
  const { last = "", plan, stepId, taskId } = input;
  const part = (what) =>
    last.match(new RegExp(`${what}: (.*?)(?:\\. |$)`))?.[1].split("; ") ?? [];
  return {
    corrections: [],
    ...input,
    step: plan?.find((s) => s.id === stepId),
    checklist: tasks.find((t) => t.id === taskId)?.steps ?? [],
    done: part("Already done"),
    unsure: part("never do it again"),
    replan: last.includes("changed something"),
    question: last.startsWith("This is only a question"),
  };
}

let words = 0;
const final = (text, more) => {
  const now = Date.now();
  return {
    utteranceId: `u${++words}`,
    text,
    startedAt: now,
    endedAt: now,
    source: "typed",
    ...more,
  };
};
/** A spoken sentence that began just now. */
const spoken = (text, more) => final(text, { source: "spoken", ...more });

/**
 * world({ think, sorts, … })
 * think(role, input, options): { steps } or { plan } or { text }. The rest is filled in.
 * sorts: { "sentence": { kind, task, drops, … } }. checks(ask) -> true, false or null
 */
function world({
  think = () => ({ text: "Done" }),
  sorts = {},
  checks = () => true,
  perform = () => ({}),
  asks = (p) => p.step.effect === "send",
  controls = [button(1, "Next"), button(2, "")],
  limits,
  obeyed,
  recorded,
  isRecording,
  store = {},
  personal,
  commands,
  eyes: seeing,
  gate: gated,
  brains,
  ear,
  screen = {},
} = {}) {
  const w = { did: [], shown: {}, slow: 0, open: new Map() };
  let frame = 0;
  const view = (where = "screen") => ({
    frameId: ++frame,
    at: Date.now(),
    picture: new Uint8Array([1]),
    width: 100,
    height: 100,
    area: { x: 0, y: 0, w: 100, h: 100 },
    app: { pid: 1, name: "Demo", id: "test.demo" },
    window: "Demo",
    where,
    controls,
    complete: true,
  });
  w.eyes = pretend("eyes", {
    capture: ({ where } = {}) => view(where),
    latest: () => null,
    ...seeing,
  });
  w.brains = pretend("brains", {
    think: async (role, input, options) => {
      const { view, taskId, epoch } = input;
      const frameId = view?.frameId;
      // A real turn of the event loop, or an endless task would starve timers.
      await new Promise(setImmediate);
      const reply = await think(
        role,
        understood(input, w.tasks.list()),
        options,
      );
      return {
        taskId,
        epoch,
        ...(frameId != null && { frameId }),
        usage,
        ...reply,
      };
    },
    decide: async (questions, evidence) => {
      if (questions[0].name === "worked") {
        const value = await checks(questions[0].ask);
        return value == null
          ? { failed: "slow" }
          : { answers: [{ name: "worked", value, confidence: 0.95 }], usage };
      }
      const says = evidence.text.split("The user says: ").at(-1);
      const sorted = await (typeof sorts === "function"
        ? sorts(says)
        : sorts[says]);
      const { sure = 0.95, ...values } = sorted ?? { kind: "unsure" };
      if (questions[0].name === "meant") values.meant = values.kind; // MIC-5
      const answers = Object.entries(values).map(([name, value]) => ({
        name,
        value,
        confidence: sure,
      }));
      return { answers, usage };
    },
  });
  w.brains = brains ?? w.brains; // the real ones
  let asked = 0;
  const ask = (question, ms = 60_000) =>
    new Promise((resolve) => {
      const askId = `ask${++asked}`;
      const shownAt = Date.now();
      w.open.set(askId, (answer) => {
        w.open.delete(askId);
        const at = Date.now();
        // Nobody answers a question that is taken back or runs out.
        const by = answer === "yes" || at < shownAt + ms ? "click" : "nobody";
        const given = { askId, answer, by, startedAt: at, endedAt: at };
        w.gate.tell("closed", askId, given);
        resolve(given);
      });
      w.questions.push(question);
      w.gate.tell("ask", {
        ...question,
        askId,
        answers: "click",
        shownAt,
        expiresAt: shownAt + ms,
      });
    });
  w.questions = [];
  /** The user clicks in the question window. */
  w.click = (answer) => [...w.open.values()].at(-1)(answer);
  w.gate = pretend("gate", {
    actions,
    ask: (q) => ask(q),
    answer: ({ askId, answer }) => w.open.get(askId)?.(answer),
    perform: async (p) => {
      const { taskId, epoch, frameId, step } = p;
      if (asks(p)) {
        const { answer } = await ask({
          taskId,
          kind: "send",
          app: "Demo",
          target: "Priya",
          content: step.text ?? "",
          receipt: [],
        });
        if (answer !== "yes")
          return { status: "refused", message: "Not allowed", ms: 0 };
      }
      if (w.slow) await later(w.slow);
      if (!w.tasks.mayAct({ taskId, epoch, frameId }))
        return { status: "refused", message: "Not now", ms: 0 };
      w.did.push({ ...p, what: step.words ?? step.text ?? step.action });
      return { status: "done", message: "", ms: 1, ...(await perform(p, w)) };
    },
    ...gated,
  });
  const show = (kind) => (id, text) => {
    w.shown[id] = (w.shown[id] ?? "") + (kind === "append" ? text : "");
  };
  w.states = [];
  w.show = pretend("show", {
    state: (s) => void w.states.push(s),
    start: show("start"),
    append: show("append"),
  });
  w.ear = ear ?? pretend("ear", { mic: { on: false } });
  w.computer = computer(screen);
  w.notes = [];
  w.store = {
    read: async () => [],
    write: async (n) => void w.notes.push(n),
    clear: async () => void w.notes.push([]),
    ...store,
  };
  const made = createTasks({
    brains: w.brains,
    gate: w.gate,
    eyes: w.eyes,
    computer: w.computer,
    show: w.show,
    ear: w.ear,
    store: w.store,
    personal,
    commands,
    obeyed,
    recorded,
    isRecording,
    limits: { sort: 1000, join: 0, rounds: 100_000, retry: 1, ...limits },
  });
  w.tasks = part("tasks", made);
  w.task = (request) =>
    w.tasks.list().findLast((t) => t.request.includes(request));
  w.state = (request) => w.task(request)?.state;
  w.said = () => Object.values(w.shown).join("\n");
  w.whats = () => w.did.map((d) => d.what);
  w.type = (text, more) => w.tasks.offer(final(text, more));
  w.speak = (text, more) => w.tasks.offer(spoken(text, more));
  worlds = [...worlds, w];
  return w;
}

/** Does the steps one after the other, a new look before each, then ends. */
const script = (...steps) => {
  let n = 0;
  return () => (n < steps.length ? { steps: [steps[n++]] } : { text: "Done" });
};
/** Never ends: presses Next again and again. */
const endless = () => {
  let n = 0;
  return () => ({ steps: [press(`Next ${++n}`)] });
};

module.exports = {
  actions,
  world,
  script,
  endless,
  press,
  send,
  planned,
  button,
  final,
  spoken,
  later,
  until,
  usage,
};
