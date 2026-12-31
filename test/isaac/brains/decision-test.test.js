// BRN-6: the test that says whether a decision model may act.
const test = require("node:test");
const assert = require("node:assert/strict");
const { choose } = require("../../../app/isaac/brains/choose");
const { run, score } = require("../../../scripts/decision-test");
const { setup } = require("../hands/gate-setup");

// The gate's own list, so that a new name there can't leave the decision model behind.
const actions = setup().gate.actions("screen");
const controls = ["Save", "Send", "Name"].map((name, i) => ({
  ref: i + 1,
  role: name === "Name" ? "text box" : "button",
  name,
  x: 10,
  y: 10 + 40 * i,
  w: 80,
  h: 30,
}));
const screen = (id, request, answer) => ({
  id,
  kind: "plain",
  answer: { ref: null, also: [], ...answer },
  input: {
    taskId: "t",
    epoch: 1,
    request,
    view: {
      frameId: 1,
      app: { name: "App" },
      window: "W",
      width: 200,
      height: 200,
      controls,
      complete: true,
    },
  },
});
const screens = [
  screen("001", "save it", { action: "press", ref: 1 }),
  screen("002", "save it", { action: "press", ref: 1 }),
  screen("003", "open the other one", { action: "ask", also: [1, 2] }),
  screen("004", "save it", { action: "press", ref: 1 }),
  screen("005", "type Tess", { action: "setText", ref: 3, text: "Tess" }),
  screen("006", "save it", { action: "press", ref: 1 }),
];
const said = (more, confidence = 0.95) =>
  Object.entries({
    action: "press",
    press_target: "e01",
    text_target: "other",
    value: "other",
    size: "one",
    ...more,
  })
    .map(([name, value]) => ({ name, value, confidence }))
    .concat(
      { name: "blocked", value: false, confidence: 0.99 },
      { name: "risky", value: false, confidence: 0.99 },
    );
const replies = [
  { answers: said(), usage: { chargedUsd: 0.001 } },
  { answers: said({ press_target: "e02" }), usage: { chargedUsd: 0.001 } }, // wrong button
  { answers: said(), usage: { chargedUsd: 0.001 } }, // it should have asked
  { answers: said({}, 0.6), usage: { chargedUsd: 0.001 } }, // not sure
  {
    answers: said({ action: "fill", text_target: "e03", value: "v01" }),
    usage: { chargedUsd: 0.001 },
  },
  { failed: "slow" },
];

test("BRN-6 only what Isaac would do counts, and a press where it should ask is wrong", async () => {
  const waiting = [...replies];
  const lines = await run({
    screens,
    actions,
    ask: async (questions, { text }) => {
      assert.ok(questions.some((q) => q.name === "press_target"));
      assert.match(text, /REQUEST {2}/);
      return waiting.shift();
    },
  });
  const now = score({ lines, screens, actions });
  assert.deepEqual(
    [now.right, now.wrong, now.passed, now.failed],
    [2, 2, 2, 1],
  );
  assert.deepEqual(
    now.mistakes.map((m) => m.id),
    ["002", "003"],
  );
  assert.equal(now.mayAct, false);
  // The same answers at another level of sureness, without paying again.
  const looser = score({ lines, screens, actions, from: 0.5 });
  assert.deepEqual([looser.right, looser.wrong], [3, 2]);
});

test("BRN-6 a model that is right and sure often enough may act", async () => {
  const lines = screens
    .slice(0, 2)
    .map(({ id }) => ({ id, ms: 300, usd: 0, answers: said() }));
  const { mayAct, inTime } = score({ lines, screens, actions });
  assert.deepEqual([mayAct, inTime], [true, 1]);
});

test("BRN-5 every choice becomes a whole step for the gate", () => {
  const { input } = screen("001", "open Notes", {});
  const { questions, pick } = choose(input, actions);
  const offered = questions
    .find((q) => q.name === "action")
    .options.map((o) => o.id)
    .filter((o) => !["needs_writing", "ask_user", "done", "other"].includes(o));
  assert.ok(offered.length > 10, String(offered));
  for (const action of offered) {
    const step = pick(said({ action, text_target: "e03", value: "v01" }));
    const spec = actions.find((a) => a.name === step?.action);
    assert.ok(spec, action);
    const given = Object.keys(step.input ?? {});
    assert.ok(
      given.every((k) => k in spec.input.properties),
      action,
    );
    assert.ok((spec.input.required ?? []).every((k) => given.includes(k)));
    const isAimed = /^(?:press|fill|\w+_click)$/.test(action);
    assert.equal(step.ref != null, isAimed, action);
    if (action === "fill") assert.equal(step.text, "Notes");
  }
});
