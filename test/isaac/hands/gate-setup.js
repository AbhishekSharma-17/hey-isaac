// A gate with a pretend computer, and a pretend person who answers.
const { part } = require("../../../app/isaac/parts");
const { createGate } = require("../../../app/isaac/hands");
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
const task = {
  id: "t1",
  epoch: 1,
  request: "do it",
  corrections: [],
  state: "running",
  lock: "screen",
  needs: [],
  results: [],
  from: "you",
  steps: [],
};
const middle = (c) => ({
  x: c.x ?? 0,
  y: c.y ?? 0,
  w: c.w ?? 10,
  h: c.h ?? 10,
});
/** By the clock, because a timer of a busy process can be some milliseconds early. */
async function wait(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until)
    await new Promise((resolve) => setTimeout(resolve, until - Date.now()));
}

/**
 * setup({ said, answer, …what the computer shows })
 * answer: "yes", "no", or a function that gets the question and answers itself.
 * asked: every question. mac: the pretend computer. people press with clicks.
 */
function setup({
  said = "do it",
  from = "you",
  answer = "yes",
  facts = [],
  onlyApps,
  settings = {},
  playbooks,
  may = () => true,
  others = {},
  ...shows
} = {}) {
  const mac = Object.assign(computer(shows), others.computer);
  const asked = [];
  const now = {
    task: {
      ...task,
      request: said,
      from,
      ...(from === "tool" && { caller: "x" }),
    },
  };
  const view = () => ({
    frameId: 1,
    at: 1,
    picture: Buffer.from("picture"),
    width: 1000,
    height: 500,
    area: { x: 0, y: 0, w: 2000, h: 1000 },
    app: { pid: mac.now().app.pid, name: mac.now().app.name, id: "id" },
    window: mac.now().window?.title ?? "",
    where: "screen",
    controls: [],
    complete: true,
  });
  const seenAt = view();
  const at = (x, y) => ({ x: x * 2, y: y * 2, w: 0, h: 0, frameId: 1 });
  const find = ({ x2, y2, ...target }) => {
    const found = first(target);
    return found.place && x2 != null ? { ...found, to: at(x2, y2) } : found;
  };
  const first = ({ ref, words, x, y }) => {
    const { controls } = mac.now();
    if (ref != null) {
      const c = controls[ref - 1];
      if (!c) return { none: "gone" };
      return {
        place: { ...middle(c), frameId: 1 },
        by: "element",
        ref: c.ref,
        name: c.name ?? "",
      };
    }
    if (words != null) {
      const word = mac.now().words.find((w) => w.text === words);
      return word
        ? { place: { ...middle(word), frameId: 1 }, by: "words", name: words }
        : { none: "gone" };
    }
    return { place: at(x, y), by: "pixels" };
  };
  const tasks = pretend("tasks", {
    mayAct: (given) => may(given),
    list: () => [now.task],
  });
  const eyes = pretend("eyes", {
    latest: () => seenAt,
    find,
    same: (_, places) => places.map(() => true),
    text: { text: "the text", whole: true },
    titles: (what, pid, titles) => ({ titles }),
    permission: "ask",
    ...others.eyes,
  });
  const commands = pretend("commands", {
    judge: { kind: "unknown", says: "Nobody knows", remember: false },
    run: { status: "done", message: "", ms: 1 },
    ...others.commands,
  });
  const book = { ...playbook, facts, ...(onlyApps && { apps: onlyApps }) };
  const personal = pretend("personal", {
    active: book,
    playbooks: () => playbooks ?? [book],
    get: (key) => settings[key],
  });
  const ear = pretend("ear");
  const logins = others.logins && pretend("logins", others.logins);
  const windows = [];
  // The person starts to count when the gate does.
  let seen = () => {};
  const openWindow = (ask, hooks) => {
    const one = { ask, ...hooks, closed: false };
    windows.push(one);
    asked.push(ask);
    queueMicrotask(async () => {
      if (answer === "never shown") return;
      const shown = new Promise((resolve) => (seen = resolve));
      hooks.onShown();
      await shown;
      if (typeof answer === "function") return answer(one, windows.length);
      if (answer === "silence") return;
      await wait(420);
      hooks.onAnswer({ answer, lasts: "once" });
    });
    return {
      close: () => (one.closed = true),
      remind: () => one.remind?.(),
    };
  };
  const gate = part(
    "gate",
    createGate({
      computer: mac,
      tasks,
      eyes,
      commands,
      personal,
      ear,
      logins,
      openWindow,
    }),
  );
  gate.on("ask", () => seen());
  const perform = (step, more = {}) =>
    gate.perform({
      taskId: "t1",
      epoch: now.task.epoch,
      frameId: 1,
      origin: "model",
      step: { effect: "none", ...step },
      ...more,
    });
  /** The names of all calls that change something. */
  const did = () =>
    mac.calls
      .map(([name]) => name)
      .filter((name) =>
        /^(press|setText|selectText|menu|scrollIntoView|pointer|keys|type|media|volume|apps\.(open|quit|toFront)|windows\.arrange|files\.(open|show)|tabs\.(open|switch)|clipboard\.write|(calendar|reminders)\.|program\.)/.test(
          name,
        ),
      );
  const setTask = (more) => (now.task = { ...now.task, ...more });
  return {
    gate,
    perform,
    did,
    asked,
    windows,
    mac,
    tasks,
    eyes,
    commands,
    personal,
    ear,
    logins,
    setTask,
  };
}

const chrome = { pid: 100, name: "Chrome", bundle: "com.google.Chrome" };
const whatsapp = {
  pid: 100,
  name: "WhatsApp",
  bundle: "net.whatsapp.WhatsApp",
};
const terminal = { pid: 100, name: "Terminal", bundle: "com.apple.Terminal" };
const finder = { pid: 100, name: "Finder", bundle: "com.apple.finder" };

// For the tests that try to get around the gate.
const thing = (role, name, more) => ({
  ref: name,
  role,
  name,
  x: 100,
  y: 300,
  w: 80,
  h: 30,
  ...more,
});
const box = (more) =>
  thing("text box", "Message", {
    y: 600,
    filled: true,
    state: { focused: true },
    ...more,
  });
const web = { app: chrome, page: { url: "https://shop.example/a" } };
const other = { pid: 100, name: "Demo", bundle: "test.demo" };
const mail = { pid: 100, name: "Mail", bundle: "com.apple.mail" };
const words = (text, more) => ({
  text,
  x: 100,
  y: 200,
  w: 200,
  h: 20,
  ...more,
});
const chat = {
  app: whatsapp,
  words: [words("Priya Sharma", { x: 310, y: 10 })],
};
/** One step where the user says no. The first question, and what was done. */
async function tried(options, step, more) {
  const s = setup({ answer: "no", ...options });
  const result = await s.perform(step, more);
  return { s, result, question: s.asked[0], did: s.did() };
}
const each = (cases, run) =>
  Promise.all(cases.map(([why, ...rest]) => run(why, ...rest)));

module.exports = {
  box,
  chat,
  chrome,
  each,
  finder,
  mail,
  other,
  setup,
  terminal,
  thing,
  tried,
  wait,
  web,
  whatsapp,
  words,
};
