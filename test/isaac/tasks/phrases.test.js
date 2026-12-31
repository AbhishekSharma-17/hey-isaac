// SPD-2: words with one clear meaning are done without a model, through the same gate.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { forGate, local, named } = require("../../../app/isaac/brains/rules");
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

test("SPD-2 to the top or the bottom is a scroll, because a key would only move the cursor in a chat", () => {
  for (const [text, to] of [
    ["Scroll to the top.", "top"],
    ["go to the top of the chat", "top"],
    ["scroll all the way up to the very top", "top"],
    ["go back up to the top of this page", "top"],
    ["scroll down to the end", "bottom"],
  ])
    assert.deepEqual(step(text)?.input, { to }, text);
  assert.equal(step("go to the top of the chat and read it to me"), null);
});

test("SPD-2 a name to press or an app to open is taken from the sentence", () => {
  for (const [text, wanted] of [
    ["Click OK.", { press: "ok" }],
    ["click on the OK button on the pop-up", { press: "ok" }],
    ["press Allow in that dialog", { press: "allow" }],
    ["Hey Isaac, please click the Don't Save button", { press: "don't save" }],
    ["open WhatsApp", { open: "whatsapp" }],
    ["Close Dia", { quit: "dia" }],
    ["Okay, open Notes and write a list", { open: "notes", goesOn: true }],
    ["Save this in the vault.", { save: true }],
    ["Okay, save this password", { save: true }],
    ["For this website, save the credentials in the vault", { save: true }],
    ["save the login for this site in my vault", { save: true }],
    ["save this", null],
    ["save this page", null],
    ["save this file in the vault folder", null],
    ["write a mail", null],
    ["click", null],
  ])
    assert.deepEqual(named(text), wanted, text);
});

/** A desk with these controls and apps. */
const apps = [{ name: "WhatsApp" }, { name: "Dia", pid: 7 }];
function withApps(controls) {
  const got = quiet({ controls });
  got.w.computer.apps.list = async () => apps;
  return got;
}
const ok = { x: 1, y: 1, w: 9, h: 9 };

test("SPD-2 “click OK” presses what has exactly this name, without a model", async () => {
  const { w, asked, steps } = withApps([
    { ref: 1, role: "button", name: "OK", ...ok },
    { ref: 2, role: "button", name: "Look", ...ok },
  ]);
  await w.type("Click OK on the pop-up");
  await until(() => w.state("Click OK on the pop-up") === "done");
  assert.deepEqual(steps(), [
    { action: "press", ref: 1, words: "OK", effect: "none" },
  ]);
  assert.equal(asked.length, 0);
});

test("SPD-2 “open WhatsApp and …” opens it before a model has read the rest", async () => {
  const text = "Open WhatsApp and write to Priya";
  const { w, asked, steps } = withApps([]);
  await w.type(text);
  await until(() => w.state(text) === "done");
  assert.deepEqual(
    steps().map((s) => s.input.app),
    ["WhatsApp"],
  );
  assert.equal(asked.length, 1);
  assert.match(asked[0].last, /Already done.*WhatsApp/);
});

test("SPD-2 the model decides if nothing or more than one thing has that name", async () => {
  const button = (ref) => ({ ref, role: "button", name: "OK", ...ok });
  for (const controls of [
    [button(1), button(2)],
    [],
    [{ ...button(1), state: { disabled: true } }],
  ]) {
    const { w, asked, steps } = withApps(controls);
    await w.type("Click OK");
    await until(() => w.state("Click OK") === "done");
    assert.deepEqual([steps().length, asked.length], [0, 1]);
  }
});

test("SPD-2 any app on this computer opens and closes by its exact name, and no other word does", async () => {
  for (const [text, action, app] of [
    ["open WhatsApp", "open_app", "WhatsApp"],
    ["close Dia", "quit_app", "Dia"],
    ["close WhatsApp", null], // it isn't open, so something else may be meant
    ["close the window", null],
    ["close this tab", null],
    ["open spari", null],
  ]) {
    const { w, asked, steps } = withApps([]);
    await w.type(text);
    await until(() => w.state(text) === "done");
    assert.deepEqual(
      steps().map((s) => [s.action, s.input.app]),
      action ? [[action, app]] : [],
      text,
    );
    assert.equal(asked.length, action ? 0 : 1, text);
  }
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
