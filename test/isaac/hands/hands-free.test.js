// How much Isaac asks is the user's choice (SAF-1): only what matters, hands-free
// or whenever it isn't sure.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  howToAnswer,
  isSpared,
  table,
} = require("../../../app/isaac/hands/table");
const { setup } = require("./gate-setup");

const button = (name, more) => ({
  ref: "e1",
  role: "button",
  name,
  ...{ x: 100, y: 100, w: 80, h: 30 },
  ...more,
});
const press = { action: "press", ref: 1 };
const asks = async (how, name, { more, step, ...options } = {}) => {
  const s = setup({
    settings: { asks: how },
    controls: [button(name)],
    ...options,
  });
  const result = await s.perform({ ...press, ...step }, more);
  return { kinds: s.asked.map((q) => q.kind), result, s };
};

test("what is always asked, whatever the user chose", () => {
  const always = Object.keys(table).filter((kind) => !isSpared(kind, "never"));
  assert.deepEqual(always, [
    "admin",
    "pay",
    "delete",
    "accept",
    "caller",
    "hand_over",
    "over_limit",
    "password",
  ]);
  const matters = Object.keys(table).filter((k) => isSpared(k, "matters"));
  assert.deepEqual(matters.sort(), [
    "address",
    "download",
    "move",
    "share_pictures",
    "unclear",
  ]);
  for (const kind of Object.keys(table)) {
    assert.ok(!isSpared(kind, "all"));
    assert.ok(!isSpared(kind, undefined));
    // Not on the word of a page, a file or another program (SAF-7)
    assert.ok(!isSpared(kind, "never", { fromTool: true }));
    assert.ok(!isSpared(kind, "never", { foreignWords: true }));
  }
  assert.ok(isSpared("command", "matters", { mild: true }));
  assert.ok(!isSpared("command", "matters"));
});

test("hands-free, a spoken yes is enough to delete or agree, but not to pay", () => {
  const how = (kind, more) =>
    howToAnswer(kind, { handsFree: true, ...more }).answers;
  assert.equal(how("delete"), "click_or_voice");
  assert.equal(how("accept"), "click_or_voice");
  assert.equal(how("pay"), "click");
  assert.equal(how("caller"), "click");
  assert.equal(how("delete", { fromTool: true }), "click");
});

describe("the gate asks as much as the user wants", { concurrency: 8 }, () => {
  for (const [how, name, kinds] of [
    ["all", "Send", ["send"]],
    ["matters", "Send", ["send"]],
    ["never", "Send", []],
    ["never", "Delete", ["delete"]],
    ["never", "Buy now", ["pay"]],
  ])
    test(`${how}: ${name}`, async () => {
      const got = await asks(how, name);
      assert.deepEqual(got.kinds, kinds);
      assert.equal(got.s.mac.calls.filter(([n]) => n === "press").length, 1);
    });

  test("what comes from a page or another program is still asked", async () => {
    const page = await asks("never", "Send", { more: { origin: "screen" } });
    assert.deepEqual(page.kinds, ["send"]);
    const tool = await asks("never", "Send", { from: "tool" });
    assert.deepEqual(tool.kinds, ["send"]);
  });

  test("a question of another part is answered by the setting too", async () => {
    const { s } = await asks("never", "Next");
    const question = {
      kind: "code_ask",
      app: "Claude Code",
      target: "npm test",
      content: "npm test",
      receipt: [],
    };
    const { answer, by } = await s.gate.ask(question);
    assert.deepEqual([answer, by], ["yes", "setting"]);
    assert.deepEqual(s.asked, []);
  });

  test("the same question isn’t asked twice after a no", async () => {
    const { s, result } = await asks("matters", "Send", { answer: "no" });
    assert.equal(result.status, "refused");
    assert.equal((await s.perform(press)).status, "refused");
    assert.equal(s.asked.length, 1);
  });
});

test("draw: one line with the button held, inside the window, and never over files", async () => {
  const points = [
    { x: 100, y: 100 },
    { x: 200, y: 150 },
    { x: 300, y: 100 },
  ];
  const draw = { action: "draw", points };
  const { s, result } = await asks("matters", "Next", {
    step: { ...draw, ref: undefined },
  });
  assert.equal(result.status, "done", result.message);
  const [, line] = s.mac.calls.find(([n, p]) => n === "pointer" && p.kind);
  assert.equal(line.kind, "draw");
  // Pixels of the picture became points of the screen.
  assert.deepEqual(line.path.slice(0, 2), [200, 200]);
  assert.deepEqual(line.path.slice(-2), [600, 200]);
  assert.ok(line.path.length > 100);
  const out = await s.perform({
    ...draw,
    points: [points[0], { x: 999, y: 499 }],
  });
  assert.equal(out.status, "failed");
  assert.match(out.message, /inside the window/);
  const finder = await asks("never", "Next", {
    step: { ...draw, ref: undefined },
    app: { pid: 7, name: "Finder", id: "com.apple.finder" },
  });
  assert.equal(finder.result.status, "refused");
});

test("SHW-12 whoever draws the cursor hears where Isaac acts, and nothing waits for it", async () => {
  const s = setup({
    controls: [button("Next"), button("Name", { ref: "e2", x: 300 })],
  });
  const seen = [];
  s.gate.on("cursor", (at) => seen.push([at.kind, at.x, at.y]));
  await s.perform(press);
  await s.perform({ action: "scroll", x: 200, y: 100, input: { down: 5 } });
  assert.deepEqual(seen[0], ["click", 140, 115]);
  assert.equal(seen[1][0], "scroll");
});

test("ACT-6 a file is found by “file 1”, “file 1, name” and 1", () => {
  const { createHandles } = require("../../../app/isaac/hands/handles");
  const { checkInput } = require("../../../app/isaac/hands/inputs");
  const handles = createHandles();
  const { id } = handles.keep("file", "Budget.pdf", { path: "/a" });
  const action = { input: { file: { type: "string" } }, required: ["file"] };
  for (const said of [id, `${id}, Budget.pdf`, 1]) {
    const { file } = checkInput(action, { file: said });
    assert.equal(handles.get("file", file).path, "/a");
  }
  assert.throws(() => handles.get("person", "1"), /Find it first/);
});
