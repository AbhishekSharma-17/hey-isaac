// CTL-10: a question of macOS is answered by the user's own words, and by nothing else.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buttonFor } = require("../../../app/isaac/tasks/mac-question");
const { pretend } = require("../pretend/part");
const { later, until, world } = require("./setup");

const buttons = ["Don’t Allow", "Allow"];
for (const [words, button] of [
  ["Allow", "Allow"],
  ["click on allow", "Allow"],
  ["Isaac, please click on that Allow button.", "Allow"],
  ["Yes, allow it", "Allow"],
  ["Click allow and continue", "Allow"],
  ["press the allow button on the pop-up", "Allow"],
  ["Don't allow", "Don’t Allow"],
  ["click don’t allow", "Don’t Allow"],
  ["deny", "Don’t Allow"],
  ["Yes", null],
  ["OK", null],
  ["no", null],
  ["Allow me to explain", null],
  ["Never allow", null],
  ["do not click allow", null],
  ["Click on the first video", null],
  ["click allow in the browser settings", null],
])
  test(`CTL-10 “${words}” presses ${button ?? "nothing"}`, () =>
    assert.equal(buttonFor(words, buttons), button));

test("CTL-10 the words name a button that is there, and only one", () => {
  assert.equal(buttonFor("allow", ["Don't Allow", "OK"]), "OK");
  assert.equal(buttonFor("click OK", ["Don't Allow", "OK"]), "OK");
  assert.equal(buttonFor("ok", ["Don't Allow", "OK"]), null);
  assert.equal(
    buttonFor("click allow once", ["Allow Once", "Allow While Using App"]),
    "Allow Once",
  );
  assert.equal(
    buttonFor("allow", ["Allow Once", "Allow While Using App"]),
    null,
  );
});

const asks = { text: "“Isaac” would like to access your contacts.", buttons };
/** A world whose Mac asks. say(text, more) speaks like Ear does. */
function asked(more) {
  const ear = pretend("ear", { mic: { on: true } });
  let thoughts = 0;
  const w = world({
    ear,
    screen: { macQuestion: asks },
    think: () => (thoughts++, { text: "Done" }),
    ...more,
  });
  let n = 0;
  const say = async (text, { during, ...how } = {}) => {
    const utteranceId = `mac${++n}`;
    const at = Date.now();
    ear.tell("SpeechStarted", { utteranceId, at });
    await later(2);
    during?.();
    return w.speak(text, { utteranceId, startedAt: at, ...how });
  };
  const pressed = () =>
    w.computer.calls.filter(([f]) => f === "macQuestion.answer");
  return { w, say, pressed, thoughts: () => thoughts };
}

test("CTL-10 “click Allow” presses it at once, without a model and without a task", async () => {
  const { w, say, pressed, thoughts } = asked();
  assert.equal(await say("Click on allow", { playing: false }), "handled");
  assert.deepEqual(pressed(), [
    ["macQuestion.answer", { text: asks.text, button: "Allow" }],
  ]);
  assert.equal(thoughts(), 0);
  assert.equal(w.tasks.list().length, 0);
});

test("CTL-10 it works in the middle of a task, and the task goes on", async () => {
  const open = Promise.withResolvers();
  let thoughts = 0;
  const { w, say, pressed } = asked({
    think: () =>
      ++thoughts === 1
        ? { steps: [{ action: "find_person", effect: "none" }] }
        : { text: "Done" },
    gate: { perform: () => open.promise },
  });
  w.type("Write to Piju");
  await until(() => thoughts === 1);
  await later(5);
  await say("Allow", { playing: false });
  assert.equal(pressed().length, 1);
  open.resolve({ status: "done", message: "", ms: 1 });
  await until(() => w.state("Write") === "done");
  assert.equal(thoughts, 2, "the words didn’t change the task");
});

test("CTL-10 while something plays, or nobody knows, only words with the name count", async () => {
  for (const playing of [true, null]) {
    const { w, say, pressed } = asked();
    await say("Click allow", { playing });
    assert.equal(pressed().length, 0);
    assert.match(w.said(), /Say “Isaac, click Allow”/);
    await say("Click allow", { playing, named: true });
    assert.equal(pressed().length, 1);
  }
});

test("CTL-10 a question that came up while they spoke isn’t answered by that", async () => {
  const { w, say, pressed } = asked({ screen: { macQuestion: null } });
  const during = () => w.computer.change({ macQuestion: asks });
  await say("Click allow", { playing: false, during });
  assert.equal(pressed().length, 0);
});

test("CTL-10 typed words count too, and without a question they are a request", async () => {
  const { w, pressed, thoughts } = asked();
  await w.type("click allow");
  assert.equal(pressed().length, 1);
  await w.type("click allow");
  await until(() => thoughts() === 1);
  assert.equal(pressed().length, 1);
});

test("CTL-10 a press that macOS ignores is said", async () => {
  const { w, say } = asked();
  w.computer.next("macQuestion.answer", { answer: { status: "unsure" } });
  await say("Allow", { playing: false });
  assert.match(w.said(), /didn’t take my click on “Allow”/);
});
