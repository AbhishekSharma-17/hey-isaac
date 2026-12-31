// SPD-2: words with one clear meaning are done without a model, through the same gate.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { forGate, local } = require("../../../app/isaac/brains/rules");
const { world, final, endless, until, later } = require("./setup");

/** A world whose model writes down what it is asked, and the steps that happened. */
function quiet(more) {
  const asked = [];
  const think = (_role, input) => {
    asked.push(input);
    return { text: "Done" };
  };
  const w = world({ think, ...more });
  const steps = () => w.did.map(({ step }) => step);
  return { w, asked, steps };
}
const step = (text) => forGate(local(text, "en", "darwin"), text);

test("SPD-2 a phrase becomes a step that the gate knows", () => {
  const scroll = (down) => ({
    action: "scroll",
    input: { down },
    effect: "none",
  });
  const keys = (text) => ({ action: "press_keys", text, effect: "none" });
  const open = (app) => ({
    action: "open_app",
    input: { app },
    effect: "none",
  });
  const quit = (app) => ({
    action: "quit_app",
    input: { app },
    effect: "none",
  });
  const volume = (input) => ({ action: "volume", input, effect: "none" });
  for (const [text, wanted] of [
    ["Scroll down.", scroll(15)],
    ["Hey Isaac, scroll up a little", scroll(-5)],
    ["scroll down 3000", scroll(75)],
    ["runterscrollen bitte nicht", null],
    ["new tab", keys("primary+t")],
    ["press page down", keys("pagedown")],
    ["Open the Calculator", open("Calculator")],
    ["open Google Chrome", open("Google Chrome")],
    ["open Safari", open("Safari")],
    ["Close Safari.", quit("Safari")],
    ["quit the calculator please", quit("Calculator")],
    ["Lower the volume", volume({ change: "down" })],
    ["turn up the volume a bit", volume({ change: "up" })],
    ["mute", volume({ change: "mute" })],
    ["set the volume to 30 percent", volume({ level: 30 })],
  ])
    assert.deepEqual(step(text), wanted, text);
});

test("SPD-2 what needs a look at the screen stays with the model", () => {
  for (const text of [
    "open the browser", // may be another one than Safari
    "open downloads",
    "open spari", // the model knows what is meant, and so does the gate
    "close the window",
    "close this tab",
    "close everything",
    "close it",
    "quit", // that is Stop
    "type hello",
    "click",
    "double click",
    "take a screenshot",
    "record 5 seconds",
    "press enter",
    "press space",
    "press delete",
    "press a",
    "press command v",
    "scroll down 100000",
    "scroll down 0",
    "scroll down and click Send",
    "don't scroll down",
  ])
    assert.equal(step(text), null, text);
});

test("SPD-2 “scroll down” is done without a model and without a picture", async () => {
  let looks = 0;
  const eyes = {
    capture: () => {
      looks++;
      throw Error("not needed");
    },
  };
  const { w, asked, steps } = quiet({ eyes });
  assert.equal(await w.type("Scroll down"), "handled");
  await until(() => w.state("Scroll down") === "done");
  assert.deepEqual(steps(), [
    { action: "scroll", input: { down: 15 }, effect: "none" },
  ]);
  assert.equal(asked.length + looks, 0);
});

test("SPD-2 “a little more” goes on in the same direction, also twice", async () => {
  const { w, steps } = quiet();
  for (const [i, text] of [
    "scroll up",
    "a little more",
    "a little more",
  ].entries()) {
    await w.type(text);
    await until(() => w.did.length === i + 1 && w.state(text) === "done");
  }
  assert.deepEqual(
    steps().map((s) => s.input.down),
    [-15, -5, -5],
  );
});

test("SPD-2 the model takes over if the gate can’t do it", async () => {
  const gate = {
    perform: async () => ({ status: "failed", message: "No such app", ms: 1 }),
  };
  const { w, asked } = quiet({ gate });
  await w.type("open the calculator");
  await until(() => w.state("open the calculator") === "done");
  assert.equal(asked.length, 1);
  assert.match(asked[0].last, /No such app/);
});

test("SPD-2 the gate still asks, and No ends it", async () => {
  const { w, asked } = quiet({ asks: () => true });
  await w.type("open the calculator");
  await until(() => w.open.size);
  w.click("no");
  await until(() => w.state("open the calculator") !== "waiting");
  assert.equal(w.did.length, 0);
  assert.equal(asked.length, 0);
  assert.notEqual(w.state("open the calculator"), "done");
});

test("SPD-2 Pause and “carry on” don’t scroll twice", async () => {
  const gate = {
    perform: async (p) => {
      const { taskId, epoch, frameId } = p;
      if (!w.tasks.mayAct({ taskId, epoch, frameId }))
        return { status: "refused", message: "Not now", ms: 0 };
      w.did.push(p);
      await later(30);
      return { status: "done", message: "", ms: 30 };
    },
  };
  const { w, steps } = quiet({ gate });
  await w.type("scroll down");
  await until(() => w.did.length);
  await w.tasks.pause("button");
  await w.tasks.resume();
  await until(() => w.state("scroll down") === "done");
  assert.equal(steps().length, 1);
});

test("SPD-2 beside a running task the sorter still decides", async () => {
  const sorted = [];
  const w = world({
    think: endless(),
    sorts: (says) => {
      sorted.push(says);
      return { kind: "correct", task: "0", drops: false };
    },
  });
  await w.type("Go");
  await until(() => w.did.length);
  await w.type("scroll down");
  assert.deepEqual(sorted, ["Go", "scroll down"]);
  assert.deepEqual(w.task("Go").corrections, ["scroll down"]);
  assert.ok(w.did.every(({ step }) => step.action === "press"));
});

test("SPD-2 MIC-5 without the name a model still says if it was meant for Isaac", async () => {
  const { w } = quiet({ sorts: { "scroll down": { kind: "not_for_me" } } });
  const words = final("scroll down", { source: "spoken" });
  assert.equal(await w.tasks.offer(words), "pass");
  assert.equal(w.did.length, 0);
});
