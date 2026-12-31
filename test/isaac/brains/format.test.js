const { test } = require("node:test");
const assert = require("node:assert/strict");
const { read, toolsFor } = require("../../../app/isaac/brains/format");
const {
  converter,
  explain,
  seen,
} = require("../../../app/isaac/brains/positions");
const { known } = require("../../../app/isaac/brains/models");
const { check } = require("../../../app/isaac/contracts");
const { actions, view } = require("./services");

const answer = (model, name, input, more = {}) =>
  read(
    { calls: [{ name, input }], text: "" },
    {
      view: view(),
      actions,
      model,
      profile: known(model) ?? { positions: "none" },
      service: "Test",
      ...more,
    },
  );
const act = (model, step, more) =>
  answer(
    model,
    "act",
    { steps: [{ action: "click", effect: "none", ...step }] },
    more,
  ).steps[0];
const unreadable = (run) => assert.throws(run, { code: "unreadable" });

test("LOC-2 turns each family's positions into pixels of the picture", () => {
  // The same place, a quarter across and half down a picture of 1440 by 900.
  for (const [model, x, y] of [
    ["claude-haiku-5-5", 360, 450],
    ["anthropic/claude-sonnet-5.6", 360, 450],
    ["gpt-6-luna", 360, 450],
    ["gemini-3.5-flash-lite", 250, 500],
    ["qwen3-vl:32b", 250, 500],
  ]) {
    const step = act(model, { x, y, x2: x * 2, y2: y });
    assert.deepEqual(
      [step.x, step.y, step.x2, step.y2],
      [360, 450, 720, 450],
      model,
    );
    check("Step", step);
  }
  // What the one-time test found out about other models.
  for (const [profile, x, y] of [
    [{ positions: "unit" }, 0.25, 0.5],
    [{ positions: "thousand", swapped: true }, 500, 250],
    [{ positions: "pixels", swapped: true }, 450, 360],
  ]) {
    const step = act("someone/new", { x, y }, { profile });
    assert.deepEqual([step.x, step.y], [360, 450]);
  }
});

test("LOC-2 counts in the smaller picture that Claude really sees", () => {
  // The sizes are the examples in Anthropic's documentation.
  const claude = known("claude-sonnet-5-6");
  const size = (model, width, height) => seen(claude, model, { width, height });
  assert.deepEqual(size("claude-haiku-4-5", 1920, 1080), [1456, 819]);
  assert.deepEqual(size("claude-haiku-4-5", 1075, 1520), [924, 1307]);
  assert.deepEqual(size("claude-sonnet-4-20250514", 1920, 1080), [1456, 819]);
  assert.deepEqual(size("claude-opus-4-7", 1920, 1080), [1920, 1080]);
  assert.deepEqual(size("claude-sonnet-5-6", 3840, 2160), [2576, 1449]);
  const big = { width: 3840, height: 2160 };
  const at = converter(claude, "claude-sonnet-5-6", big)(1288, 724.5);
  assert.deepEqual([Math.round(at.x), Math.round(at.y)], [1920, 1080]);
  assert.match(explain(claude, "claude-sonnet-5-6", big), /It is 2576 by 1449/);
});

test("LOC-2 refuses a place outside the picture, half a place and a place from a names-only model", () => {
  unreadable(() => act("claude-haiku-5-5", { x: 1500, y: 10 }));
  unreadable(() => act("gemini-3.5-flash-lite", { x: 1001, y: 10 }));
  unreadable(() => act("claude-haiku-5-5", { x: 10 }));
  unreadable(() => act("claude-haiku-5-5", { x: "left", y: 10 }));
  unreadable(() => act("someone/new", { x: 10, y: 10 }));
  unreadable(() => act("claude-haiku-5-5", { x: 1, y: 1 }, { view: null }));
  // Tasks would turn these words down, and the whole round would be lost.
  unreadable(() => act("claude-haiku-5-5", { words: "New" }, { view: null }));
  const blind = act(
    "claude-haiku-5-5",
    { action: "fill", text: "a" },
    { view: null },
  );
  assert.deepEqual(blind, { action: "fill", text: "a", effect: "none" });
  assert.match(
    explain({ positions: "none" }, "m", view()),
    /Never use x and y/,
  );
  assert.match(explain({ positions: "unit" }, "m", view()), /0 to 1 across/);
});

test("an answer is used as a whole or not at all", () => {
  const good = {
    action: "press",
    ref: "3",
    effect: "none",
    words: "",
    expect: "Results",
  };
  assert.deepEqual(act("claude-haiku-5-5", good), {
    action: "press",
    ref: 3, // some models write numbers as text
    expect: "Results",
    effect: "none",
  });
  for (const bad of [
    { ref: 99 }, // not in the list
    { action: "format_disk" },
    { effect: "maybe" },
    { input: "x" },
    { text: 5 },
    { words: 5 },
  ])
    unreadable(() => act("claude-haiku-5-5", bad));
  const model = "claude-haiku-5-5";
  const steps = (...list) => answer(model, "act", { steps: list });
  unreadable(() => steps(good, { ...good, ref: 99 }));
  unreadable(() => steps(...Array(9).fill(good)));
  unreadable(() => steps({ action: "done", effect: "none" }, good));
  unreadable(() => answer(model, "act", {}));
  unreadable(() => answer(model, "act", "x"));
  unreadable(() => answer(model, "delete_all", {}));
  unreadable(() =>
    read(
      { calls: [], text: "  " },
      { view: null, actions, model, profile: known(model) },
    ),
  );
  const both = [
    { name: "act", input: { steps: [good] } },
    { name: "mark", input: { marks: [{ tool: "box", ref: 3 }] } },
  ];
  unreadable(() =>
    read(
      { calls: both, text: "" },
      { view: view(), actions, model, profile: known(model) },
    ),
  );
});

test("keys that a model puts into the input are found there", () => {
  const model = "claude-haiku-5-5";
  const keys = { action: "press", effect: "none" };
  const made = (input) => act(model, { ...keys, input });
  assert.deepEqual(made({ text: "primary+w" }), { ...keys, text: "primary+w" });
  assert.deepEqual(made({ text: "down", times: 3 }), {
    ...keys,
    text: "down",
    input: { times: 3 },
  });
});

test("the end of a task, a question and a hand-over", () => {
  const end = (action, text) =>
    answer("gpt-6-luna", "act", { steps: [{ action, text, effect: "none" }] });
  assert.equal(end("done", "It is in the cart.").text, "It is in the cart.");
  assert.equal(end("ask_user", "Which size?").steps[0].action, "ask_user");
  assert.deepEqual(end("hand_over", "Two buttons fit."), {
    handOver: "unsure",
    text: "Two buttons fit.",
  });
  const empty = answer("gpt-6-luna", "act", {
    steps: [{ action: "fill", ref: 2, text: "", effect: "none" }],
  });
  assert.equal(empty.steps[0].text, "", "an empty text empties the box");
});

test("marks and plans fit the contract", () => {
  const model = "gemini-3.5-flash-lite";
  const { marks } = answer(model, "mark", {
    marks: [
      { tool: "step", words: "Search", n: "1", label: "First" },
      { tool: "write", corner: "top right", label: "Here" },
    ],
  });
  marks.forEach((m) => check("Mark", m));
  for (const bad of [
    { tool: "laser" },
    { tool: "box", corner: "middle" },
    { tool: "step", n: -1 },
  ])
    unreadable(() => answer(model, "mark", { marks: [bad] }));
  unreadable(() =>
    answer(model, "mark", { marks: Array(7).fill({ tool: "clear" }) }),
  );

  const { plan } = answer(model, "plan", {
    steps: [
      {
        goal: "Open the shop",
        text: "https://example.com",
        expect: "The shop",
        who: "decide",
        approval: false,
      },
      { goal: "Choose a mouse" }, // the rest is missing
    ],
  });
  plan.forEach((p) => check("PlanStep", p));
  assert.deepEqual(plan[1], {
    id: "2",
    needs: ["1"],
    goal: "Choose a mouse",
    expect: "",
    who: "you",
    approval: true,
  });
  unreadable(() => answer(model, "plan", { steps: [{ goal: " " }] }));
  assert.deepEqual(
    toolsFor("fast").map((t) => t.name),
    ["act", "mark"],
  );
  assert.deepEqual(
    toolsFor("deep").map((t) => t.name),
    ["act", "mark", "plan"],
  );
});

test("SHW-11 models hear of the sketch only after it was asked for", () => {
  const markOf = (maySketch) =>
    JSON.stringify(toolsFor("deep", maySketch).find((t) => t.name === "mark"));
  assert.ok(!markOf(false).match(/freehand|points|sketch/i));
  assert.match(markOf(true), /"freehand"[\s\S]*"points"/);
  const names = toolsFor("deep", true).map((t) => t.name);
  assert.deepEqual(names, ["act", "mark", "plan"]);
});

test("SHW-11 the points of a sketch become pixels", () => {
  const model = "gemini-3.5-flash-lite";
  const drawn = (points, more = { maySketch: true }) =>
    answer(model, "mark", { marks: [{ tool: "freehand", points }] }, more)
      .marks[0];
  const mark = drawn([
    { x: 0, y: 0 },
    { x: "500", y: 500 },
    { x: 1000, y: 1000 },
  ]);
  check("Mark", mark);
  assert.deepEqual(mark, {
    tool: "freehand",
    points: [
      { x: 0, y: 0 },
      { x: 720, y: 450 },
      { x: 1440, y: 900 },
    ],
  });
  const outside = drawn([{ x: 1200, y: 5 }]);
  assert.deepEqual(outside.points, [], "Show says that nothing is left");
  check("Mark", drawn(Array(500).fill({ x: 1, y: 1 })));
  for (const bad of [
    undefined,
    "x",
    ["x"],
    [{ x: 1 }],
    [{ x: "left", y: 1 }],
    Array(501).fill({ x: 1, y: 1 }),
  ])
    unreadable(() => drawn(bad));
});

test("SHW-11 a line that leaves the window and comes back isn’t joined outside", () => {
  const sketches = (...marks) => {
    const more = { maySketch: true };
    const list = answer("gpt-6-luna", "mark", { marks }, more).marks;
    list.forEach((mark) => check("Mark", mark));
    return list;
  };
  const at = (...all) => all.map(([x, y]) => ({ x, y }));
  const inside = [at([1200, 90], [1300, 100]), at([1430, 800], [1300, 820])];
  const points = [...inside[0], { x: 1500, y: 400 }, ...inside[1]];
  const mark = { tool: "freehand", points, label: "This way" };
  assert.deepEqual(sketches(mark), [
    { ...mark, points: inside[0] },
    { tool: "freehand", points: inside[1] },
  ]);
  // One point between two outside is no line, and the words stay with a real one.
  const spot = at([1500, 1], [20, 20], [1500, 1]);
  assert.deepEqual(sketches({ ...mark, points: [...spot, ...inside[0]] }), [
    { ...mark, points: inside[0] },
  ]);
  // A Reply has six marks at most, and what the model wanted comes first.
  const box = { tool: "box", ref: 3 };
  const many = sketches(mark, mark, mark, mark, box);
  assert.deepEqual(
    many.map((m) => [m.tool, m.points === undefined || m.points[0].x]),
    [...Array(4).fill(["freehand", 1200]), ["box", true], ["freehand", 1430]],
  );
});
