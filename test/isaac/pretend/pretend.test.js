// The pretend parts must behave like the real ones, or every test built on them is worth nothing.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMac } = require("../../../app/isaac/mac");
const { functions, later, missing } = require("../../../app/isaac/platform");
const { parts, part } = require("../../../app/isaac/parts");
const { names } = require("../../../app/isaac/contracts");
const { computer } = require("./computer");
const { pretend } = require("./part");

const usage = {
  connection: "openrouter",
  model: "demo/one",
  role: "fast",
  newIn: 1,
  cacheRead: 0,
  cacheWrite: 0,
  out: 1,
};
const reply = { taskId: "t1", epoch: 0, text: "Hello", usage };
const perform = {
  taskId: "t1",
  epoch: 0,
  frameId: 1,
  step: { action: "press", ref: 1, effect: "none" },
  origin: "user",
};

test("the Mac library and the pretend computer offer the whole list, and nothing else", () => {
  const mac = createMac({ start() {}, send() {} });
  const all = (o, before = "") =>
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === "function" ? [before + k] : all(v, before + k + "."),
    );
  assert.deepEqual(missing(mac), []);
  assert.deepEqual(missing(computer()), []);
  // Not built for the Mac yet: a Shortcut runs through program.start, and logins come next.
  const more = later.filter((name) => !/^(?:shortcuts|logins)\./.test(name));
  assert.deepEqual(all(mac).sort(), [...functions, ...more].sort());
  assert.deepEqual(
    missing({ apps: { list() {} } }).includes("apps.list"),
    false,
  );
});

test("the parts name only messages that exist", () => {
  for (const [name, list] of Object.entries(parts))
    for (const [f, { takes = [], gives, events, streams }] of Object.entries(
      list,
    ))
      for (const type of [
        ...takes,
        ...(gives ? [gives] : []),
        ...Object.values(events ?? {})
          .flat()
          .filter(Boolean),
        ...Object.values(streams ?? {}),
      ])
        for (const one of type.replace(/\?|\[\]/g, "").split("|"))
          assert.ok(
            one === "boolean" || names.includes(one),
            `${name}.${f}: ${one}`,
          );
});

test("a press changes the pretend screen", async () => {
  const c = computer({
    controls: [
      {
        ref: "a",
        name: "Next",
        does: ({ change }) => change({ page: { url: "https://demo.test/2" } }),
      },
    ],
  });
  assert.equal(await c.page.address(), null);
  assert.equal((await c.press("a")).status, "done");
  assert.equal((await c.page.address()).url, "https://demo.test/2");
  assert.deepEqual(
    c.calls.map(([name]) => name),
    ["page.address", "press", "page.address"],
  );
});

test("the pretend computer refuses what a Mac refuses", async () => {
  const c = computer({
    controls: [
      { ref: "p", role: "password box" },
      { ref: "b" },
      { ref: "off", state: { disabled: true } },
    ],
    clipboard: { text: "x", secret: true },
  });
  const app = 100;
  for (const [code, call] of [
    ["password", () => c.setText("p", "x")],
    ["password", () => c.readText("p")],
    ["password", () => c.selectText("p")],
    ["stale", () => c.press("old")],
    ["disabled", () => c.press("off")],
    ["not_available", () => c.setText("b", "x")],
    ["bad_request", () => c.type("x")],
    ["bad_request", () => c.type("x".repeat(2001), { app })],
    ["not_in_front", () => c.keys("a", { app: 7 })],
    ["bad_request", () => c.pointer({ kind: "tap", app, x: 1, y: 1 })],
    [
      "bad_request",
      () => c.pointer({ kind: "scroll", app, x: 1, y: 1, dy: 3 }),
    ],
    ["bad_request", () => c.program.start({ program: "git" })],
    ["bad_request", () => c.tabs.open("file:///etc/hosts")],
    ["not_found", () => c.files.open("/demo.pdf")],
    ["refused", () => c.clipboard.read()],
  ])
    await assert.rejects(call(), { code }, String(call));
  c.change({ passwordActive: true });
  await assert.rejects(c.type("x", { app }), { code: "password" });
  c.change({ permissions: { screen: false, control: false } });
  await assert.rejects(c.capture(), { code: "no_permission" });
  await assert.rejects(c.read(), { code: "no_permission" });
});

test("reading shows that a box is filled, never with what", async () => {
  const c = computer({ controls: [{ ref: "a", role: "text box" }] });
  await c.setText("a", "private");
  const seen = await c.read();
  assert.equal(seen.controls[0].filled, true);
  assert.doesNotMatch(JSON.stringify(seen), /private/);
});

test("late, wrong, broken and silent, each once and in order", async () => {
  const brains = pretend("brains", { think: reply });
  brains.next(
    "think",
    { late: 20 },
    { fails: "offline" },
    { answer: { ...reply, text: "Other" } },
    { answer: { nonsense: true } },
    { never: true },
  );
  const start = Date.now();
  assert.equal((await brains.think("fast")).text, "Hello");
  assert.ok(Date.now() - start >= 15);
  await assert.rejects(brains.think("fast"), { code: "offline" });
  assert.equal((await brains.think("fast")).text, "Other");
  await assert.rejects(brains.think("fast"), { code: "contract" });
  const silent = Promise.race([
    brains.think("fast"),
    new Promise((resolve) => setTimeout(resolve, 20, "nothing")),
  ]);
  assert.equal(await silent, "nothing");
  assert.equal((await brains.think("fast")).text, "Hello");
  assert.equal(brains.calls.length, 6);
});

test("an action with a bad answer is unsure and never an error", async () => {
  // An error would look as if nothing had happened, and someone would try again.
  const gate = pretend("gate", { perform: async () => ({ status: "ok" }) });
  assert.equal((await gate.perform(perform)).status, "unsure");
  gate.next("perform", { fails: "crash" });
  assert.equal((await gate.perform(perform)).status, "unsure");
  const broken = pretend("gate", {
    perform: () => null.app, // a mistake of ours, in JavaScript's words
  });
  assert.equal(
    (await broken.perform(perform)).message,
    "Something went wrong in Isaac. I can’t tell if this step happened.",
  );
});

test("a wrong request never reaches the part", async () => {
  const gate = pretend("gate");
  await assert.rejects(gate.perform({ ...perform, origin: "nobody" }), {
    code: "contract",
  });
  assert.equal(gate.calls.length, 0);
});

test("a part must offer its whole list and no more", () => {
  assert.throws(() => part("gate", {}), /gate has no perform/);
  assert.throws(() => pretend("gate", { shortcut: 1 }), /no shortcut/);
  assert.throws(() => part("nobody", {}), /Unknown part/);
});

test("events reach their listeners until they are taken off", () => {
  const ear = pretend("ear");
  const got = [];
  const off = ear.on("NoWords", (m) => got.push(m.ms));
  ear.tell("NoWords", { utteranceId: "u1", ms: 1 });
  off();
  ear.tell("NoWords", { utteranceId: "u2", ms: 2 });
  assert.deepEqual(got, [1]);
});

test("events are checked like every other message", () => {
  const ear = pretend("ear");
  ear.on("NoWords", () => assert.fail("a wrong message got through"));
  assert.throws(() => ear.tell("NoWords", { typo: 1 }), { code: "contract" });
  assert.throws(() => ear.tell("NoWord", {}), /no event/);
  assert.throws(() => ear.on("NoWord", () => {}), { code: "contract" });
});

test("a pretend part answers with a promise wherever the real one does", async () => {
  const brains = pretend("brains", { think: reply });
  const asked = brains.think("fast");
  assert.equal(typeof asked.then, "function");
  await asked;
});

test("a step is checked before the whole answer is there", async () => {
  const got = [];
  const brains = pretend("brains", {
    think: (role, input, { onStep, onText }) => {
      onText("Hel");
      onStep(input);
      return reply;
    },
  });
  const listen = { onStep: (s) => got.push(s), onText: (s) => got.push(s) };
  await brains.think("fast", perform.step, listen);
  assert.deepEqual(got, ["Hel", perform.step]);
  await assert.rejects(brains.think("fast", { typo: 1 }, listen), {
    code: "contract",
  });
  assert.equal(got.length, 3);
});

test("what must answer at once can’t be late", () => {
  // `if (tasks.mayAct(…))` would be true for every promise, also after Stop.
  const tasks = pretend("tasks", { mayAct: false });
  assert.equal(tasks.mayAct({}), false);
  tasks.next("mayAct", { late: 5 });
  assert.throws(() => tasks.mayAct({}), /at once/);
  tasks.next("mayAct", { answer: { allowed: false } });
  assert.throws(() => tasks.mayAct({}), /true or false/);
});

test("a picture shows a password box that nobody blacked out", async () => {
  const box = { x: 10, y: 10, w: 100, h: 20 };
  const c = computer({
    controls: [{ ref: "p", role: "password box", text: "made-up", ...box }],
  });
  const shows = async (options) =>
    (await c.capture(options)).picture.toString().includes("made-up");
  assert.equal(await shows(), true);
  assert.equal(await shows({ mask: [{ ...box, w: 50 }] }), true);
  assert.equal(await shows({ mask: [box] }), false);
  assert.equal((await c.capture({ mask: [box] })).hidden, 1);
});

test("a picture has another size than the screen, like on a Mac", async () => {
  const { width, height, area } = await computer().capture();
  assert.deepEqual([width, height], [1600, 800]);
  assert.deepEqual(area, { x: 0, y: 0, w: 2000, h: 1000 });
});

test("words are found whole, and only once they can be read", async () => {
  const at = { x: 0, y: 0, w: 10, h: 10 };
  const words = ["Sender", "Send (all)"].map((text) => ({ text, ...at }));
  const c = computer({ words });
  assert.deepEqual(
    (await c.findWords("send")).map((w) => w.text),
    ["Send (all)"],
  );
  assert.equal((await c.findWords("Send (all)")).length, 1);
  c.change({ ready: false });
  await assert.rejects(c.findWords("Send"), { code: "not_ready" });
});

test("nobody knows about sound that wasn’t watched", async () => {
  const c = computer();
  assert.equal(await c.sound.playedBetween(1, 2), null);
  await c.sound.watch(true);
  assert.equal(await c.sound.playedBetween(1, 2), false);
});
