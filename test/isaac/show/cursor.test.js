// Isaac's own cursor: where it is shown, on which display, and when it goes.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { clock, pass, setUp, task } = require("./fakes");

const cursors = (s) =>
  s.all("marks").map((w) => (w.isShown ? w.views.at(-1).cursor : null));
const click = { kind: "click", x: 300, y: 200 };

test("SHW-12 it points where Isaac acts, on the display of that place, and goes by itself", async (t) => {
  clock(t);
  const s = setUp({ settings: { cursor: "blue" } });
  s.gate.tell("cursor", click);
  const [first] = cursors(s);
  assert.deepEqual(first.line, [{ x: 300, y: 200 }]);
  assert.deepEqual([first.kind, first.colour], ["click", "blue"]);
  s.gate.tell("cursor", { ...click, x: -1000, y: 300 });
  assert.equal(cursors(s)[0], null);
  // In points of its own window, which begins at -1280, 100
  assert.deepEqual(cursors(s)[1].line, [{ x: 280, y: 200 }]);
  assert.notEqual(cursors(s)[1].n, first.n);
  await pass(t, 9000);
  assert.deepEqual(cursors(s), [null, null]);
});

test("SHW-12 a drag has two ends, and a long line is thinned but complete", (t) => {
  clock(t);
  const s = setUp();
  s.gate.tell("cursor", { kind: "drag", x: 10, y: 20, x2: 400, y2: 500 });
  assert.deepEqual(cursors(s)[0].line, [
    { x: 10, y: 20 },
    { x: 400, y: 500 },
  ]);
  const path = Array.from({ length: 2000 }, (_, i) => 100 + i / 4);
  s.gate.tell("cursor", { kind: "draw", x: 100, y: 100.25, path });
  const { line } = cursors(s)[0];
  assert.ok(line.length <= 152);
  assert.deepEqual(line.at(-1), { x: path.at(-2), y: path.at(-1) });
});

test("SHW-12 it goes with the last step, with a question, while sharing, and when it is off", async (t) => {
  clock(t);
  const settings = {};
  const s = setUp({ settings });
  const isShown = () => cursors(s).some(Boolean);
  s.tasks.tell("change", [task()]);
  s.gate.tell("cursor", click);
  await pass(t, 2000);
  assert.ok(isShown());
  s.tasks.tell("change", [task({ state: "done" })]);
  assert.ok(isShown());
  await pass(t, 1500);
  assert.ok(!isShown());
  s.gate.tell("cursor", click);
  assert.ok(isShown());
  s.show.quiet(true);
  assert.ok(!isShown());
  s.gate.tell("cursor", click);
  assert.ok(!isShown());
  s.show.quiet(false);
  settings.cursor = "off";
  s.gate.tell("cursor", click);
  assert.ok(!isShown());
  s.gate.tell("cursor", { kind: "click", x: undefined, y: undefined });
  assert.ok(!isShown());
});

test("SHW-12 it stays until the task is over, and says what it does", async (t) => {
  clock(t);
  const s = setUp();
  const now = () => cursors(s)[0];
  const mic = { on: false, reason: "user" };
  s.tasks.tell("change", [task()]);
  s.show.state({ look: "working", text: "Press cmd+w", mic, waiting: 0 });
  s.gate.tell("cursor", { kind: "move", x: 300, y: 40 });
  assert.equal(now().says, "Press cmd+w");
  // Between two quick steps nothing flickers. After a while it is thinking.
  s.show.state({ look: "thinking", text: "Close tabs", mic, waiting: 0 });
  await pass(t, 300);
  assert.equal(now().says, "Press cmd+w");
  await pass(t, 400);
  assert.equal(now().says, "");
  await pass(t, 30_000);
  assert.ok(now());
  s.tasks.tell("change", [task({ state: "done" })]);
  await pass(t, 1500);
  assert.equal(now(), null);
});
