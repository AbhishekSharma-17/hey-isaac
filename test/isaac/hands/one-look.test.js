// Several steps of one reply, for one picture: what the later ones may do (ACT-11).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, thing } = require("./gate-setup");

const notes = { pid: 200, name: "Notes", bundle: "test.notes" };
const box = (text) =>
  thing("text box", "Note", { ref: "note", text, state: { focused: true } });
const open = { action: "open_app", input: { app: "Notes" } };
const newNote = { action: "press_keys", text: "primary+n" };
const write = { action: "fill", text: "milk" };

const desk = (text, more) =>
  setup({ said: "write milk", apps: [notes], controls: [box(text)], ...more });

test("ACT-11 keys and words go on in the app that the step before opened", async () => {
  const s = desk("");
  for (const step of [open, newNote, write])
    assert.equal((await s.perform(step)).status, "done", step.action);
  const [, , options] = s.mac.calls.find(([name]) => name === "keys");
  assert.equal(options.app, 200);
  assert.equal(s.mac.now().controls[0].text, "milk");
});

test("ACT-11 without a step that opened it, another app in front is a surprise", async () => {
  const s = desk("");
  s.mac.change({ app: notes, apps: [s.mac.now().app] });
  const { status, message } = await s.perform(newNote);
  assert.equal(status, "failed");
  assert.match(message, /Look again/);
  // Nor does it count for the next picture, or for another task.
  const other = desk("");
  await other.perform(open);
  assert.equal((await other.perform(newNote, { frameId: 2 })).status, "done");
  const mixed = desk("");
  await mixed.perform(open);
  mixed.setTask({ epoch: 2 });
  assert.equal((await mixed.perform(newNote)).status, "failed");
});

test("ACT-11 it never writes over words that nobody has looked at", async () => {
  const s = desk("an old note");
  await s.perform(open);
  const { status } = await s.perform(write);
  assert.equal(status, "failed");
  assert.equal(s.mac.now().controls[0].text, "an old note");
});

test("ACT-11 what needs a question isn't done in an app that nobody has seen", async () => {
  const s = desk("", { settings: { asks: "never" } });
  await s.perform(open);
  s.mac.change({
    controls: [box("Hi")],
    app: { ...notes, name: "Messages", bundle: "com.apple.MobileSMS" },
  });
  const { status, message } = await s.perform({
    action: "press_keys",
    text: "enter",
  });
  assert.equal(status, "failed");
  assert.match(message, /Look again/);
  assert.equal(s.asked.length, 0);
});

test("SHW-12 Isaac's cursor also shows where keys go", async () => {
  const s = desk("");
  const shown = [];
  s.gate.on("cursor", ({ kind, x, y }) => shown.push([kind, x, y]));
  const tab = thing("tab", "One", {
    x: 100,
    y: 10,
    w: 80,
    h: 20,
    state: { selected: true },
  });
  s.mac.change({ controls: [tab] });
  await s.perform({ action: "press_keys", text: "primary+w" });
  assert.deepEqual(shown, [["move", 140, 20]]);
});
