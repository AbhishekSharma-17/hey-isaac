const test = require("node:test");
const assert = require("node:assert/strict");
const { check, names } = require("../../app/isaac/contracts");

const usage = {
  connection: "openrouter",
  model: "demo/one",
  role: "fast",
  newIn: 10,
  cacheRead: 0,
  cacheWrite: 0,
  out: 5,
};
const control = {
  ref: 1,
  role: "text box",
  name: "Search",
  filled: false,
  state: { focused: true },
  x: 1,
  y: 2,
  w: 30,
  h: 10,
};
const view = {
  frameId: 1,
  at: 1,
  picture: new Uint8Array([1]),
  width: 100,
  height: 50,
  area: { x: 0, y: 0, w: 100, h: 50 },
  app: { pid: 1, name: "Demo", id: "test.demo" },
  window: "Demo",
  where: "screen",
  controls: [control],
  complete: true,
};
const step = { action: "press", ref: 1, effect: "none" };
const reply = { taskId: "t1", epoch: 0, frameId: 1, usage };
const place = { x: 1, y: 2, w: 3, h: 4, frameId: 1 };
const final = {
  utteranceId: "u1",
  text: "Stop",
  startedAt: 1,
  endedAt: 2,
  source: "spoken",
};

const wrong = (name, value, message) =>
  assert.throws(() => check(name, value), { code: "contract", message });

test("good messages pass unchanged", () => {
  for (const [name, value] of [
    ["Final", final],
    ["View", view],
    ["Step", step],
    ["Reply", { ...reply, steps: [step] }],
    ["Reply", { ...reply, text: "Done", marks: [{ tool: "box", ref: 1 }] }],
    ["Found", { place, by: "element", ref: "e1-ab" }],
    ["Found", { none: "several", matches: 2 }],
    ["Result", { status: "done", message: "", ms: 1 }],
    ["MicState", { on: false, reason: "locked" }],
    ["LoginResult", "filled"],
  ])
    assert.equal(check(name, value), value);
});

test("the error names the exact field", () => {
  wrong(
    "View",
    { ...view, controls: [{ ...control, w: "30" }] },
    "View.controls[0].w must be a number",
  );
  wrong("Final", { ...final, text: undefined }, /Final\.text/);
  wrong("Task", null, "Task must be an object");
  assert.throws(() => check("Tsak", {}), /Unknown message/);
  assert.throws(() => check("constructor", {}), /Unknown message/);
});

test("a field that isn’t in the list is refused", () => {
  // Contents of a text box must not reach a model by accident.
  wrong(
    "View",
    { ...view, controls: [{ ...control, value: "my text" }] },
    "View.controls[0].value must be left out",
  );
  wrong(
    "Login",
    {
      id: "1",
      label: "Demo",
      protected: true,
      password: "made-up",
    },
    /password must be left out/,
  );
});

test("missing fields don’t count as an answer", () => {
  const { effect, ...noEffect } = step;
  wrong("Step", noEffect, "Step.effect must be there");
  wrong("Result", { status: "unsure", message: "", ms: 1 }, /went wrong/);
  wrong(
    "Found",
    { place, by: "element", none: "gone" },
    /one with place or none/,
  );
  wrong("Found", {}, /one with/);
});

test("a reply can’t act and draw at the same time", () => {
  wrong(
    "Reply",
    { ...reply, steps: [step], marks: [{ tool: "point", ref: 1 }] },
    /either acts or draws/,
  );
  wrong("Reply", { ...reply, steps: Array(9).fill(step) }, /at most 8/);
});

test("whoever aims at something names the picture", () => {
  const { frameId, ...old } = reply;
  wrong("Reply", { ...old, steps: [step] }, /names its picture/);
  check("Reply", { ...old, steps: [{ action: "volume", effect: "none" }] });
  const drawn = { tool: "freehand", points: [{ x: 1, y: 2 }] };
  wrong("Reply", { ...old, marks: [drawn] }, /names its picture/);
  const perform = { taskId: "t1", epoch: 0, step, origin: "user" };
  wrong("Perform", perform, /names its picture/);
  wrong("Step", { action: "click", x: 5, effect: "none" }, /whole positions/);
});

test("another program gets fixed words only", () => {
  const outside = { taskId: "t1", state: "done" };
  check("Outside", outside);
  wrong("Outside", { ...outside, state: "The PIN is 4711" }, /Outside\.state/);
  wrong("Outside", { ...outside, failedStep: "Open PIN" }, /failedStep/);
  check("Outside", { state: "refused" });
  wrong("Outside", { state: "done" }, /names its task/);
});

test("an answer can last longer than once", () => {
  const answer = {
    askId: "a1",
    answer: "yes",
    by: "click",
    startedAt: 1,
    endedAt: 2,
  };
  check("Answer", { ...answer, lasts: "always" });
  wrong("Answer", { ...answer, lasts: "forever" }, /lasts/);
  wrong("Answer", { ...answer, by: "nobody" }, /a no if nobody/);
});

test("numbers are real numbers", () => {
  wrong("Place", { ...place, x: NaN }, /a number/);
  wrong("Place", { ...place, x: Infinity }, /a number/);
  wrong("View", { ...view, frameId: -1 }, /whole number/);
});

test("the list has every message of the design once", () => {
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.length > 35);
});
