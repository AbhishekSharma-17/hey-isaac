// What counts as words for Isaac, and what is only a sound.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, spoken, later, until } = require("./setup");

const never = () => new Promise(() => {});
const chat = { "Nice weather": { kind: "not_for_me" } };
const wake = { action: "open", phase: "once", source: "wake" };

test("MIC-5 what is said to someone else while nothing runs starts nothing", async () => {
  const w = world({ sorts: chat, think: never });
  assert.equal(await w.speak("Nice weather"), "pass");
  assert.equal(w.tasks.list().length, 0);
});

for (const [what, answer] of [
  ["unsure", { kind: "not_for_me", sure: 0.5 }],
  ["silent", never()],
  ["sure it is a request", { kind: "request" }],
])
  test(`MIC-5 a model that is ${what}: it counts as a request`, async (t) => {
    const alive = setInterval(() => {}, 1000); // like the app itself
    t.after(() => clearInterval(alive));
    const w = world({ sorts: () => answer, think: never });
    assert.equal(await w.speak("Nice weather"), "handled");
    assert.equal(w.state("Nice weather"), "running");
  });

test("MIC-5 typed words, the held key and “Hey Isaac” need no model", async () => {
  const none = () => assert.fail("a model was asked");
  for (const how of ["typed", "held", "released", "called"]) {
    const w = world({ sorts: none, think: never });
    const key = (phase) =>
      w.ear.tell("Call", { action: "talk", phase, source: "key" });
    if (how === "called") w.ear.tell("Call", wake);
    if (how === "held" || how === "released") key("down");
    const final = spoken("Nice weather");
    await later(2);
    if (how === "released") key("up");
    if (how === "typed") w.type("Nice weather");
    else w.tasks.offer({ ...final, endedAt: Date.now() });
    await until(() => w.state("Nice weather") === "running");
  }
});

test("MIC-5 Stop while Isaac finds out if it was meant: nothing starts, the words stay", async () => {
  const w = world({ sorts: () => later(15), think: never });
  const said = w.speak("Open my mail");
  await later(3);
  await w.tasks.stop();
  await said;
  assert.equal(w.tasks.list().length, 0);
  assert.match(w.said(), /I didn’t start this: “Open my mail”/);
});

const sound = (w, ms, utteranceId = `sound${ms}`) => {
  w.ear.tell("SpeechStarted", { utteranceId, at: Date.now() - ms });
  w.ear.tell("NoWords", { utteranceId, ms });
};

test("CTL-3 a sound without words pauses nothing, words that sound like stop do", async () => {
  const w = world({ think: never });
  w.type("Go");
  await until(() => w.state("Go") === "running");
  for (const ms of [100, 200, 500, 900]) sound(w, ms);
  assert.equal(w.state("Go"), "running");
  w.ear.tell("Call", wake);
  await w.speak("stob");
  assert.equal(w.state("Go"), "paused");
});

test("MIC-5 after a click on the microphone words are for Isaac, and also what follows", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = world({ sorts: () => ({ kind: "not_for_me" }), think: never });
  w.ear.tell("MicState", { on: true });
  t.mock.timers.tick(25_000);
  assert.equal(await w.speak("Open my mail"), "handled");
  await w.tasks.stop();
  t.mock.timers.tick(20_000); // 45 seconds after the click
  assert.equal(await w.speak("Open Notes"), "handled");
  await w.tasks.stop();
  t.mock.timers.tick(31_000);
  assert.equal(await w.speak("Nice weather"), "pass");
});

test("MIC-5 a microphone that comes back after a call wasn’t switched on by the user", async () => {
  const w = world({ sorts: () => ({ kind: "not_for_me" }), think: never });
  w.ear.tell("MicState", { on: false, reason: "other_app" });
  w.ear.tell("MicState", { on: true });
  assert.equal(await w.speak("Nice weather"), "pass");
});

for (const before of ["paused", "stopped", "idle"])
  test(`CTL-6 a cough costs no words while Isaac is ${before}`, async () => {
    const w = world({ think: never });
    if (before !== "idle") {
      w.type("Go");
      await until(() => w.state("Go") === "running");
      await w.tasks[before === "paused" ? "pause" : "stop"]();
      await later(2);
    }
    const said = spoken(before === "idle" ? "Open my mail" : "carry on");
    await later(2);
    w.ear.tell("NoWords", { utteranceId: "cough", ms: 200 });
    await w.tasks.offer(said);
    assert.equal(w.tasks.list().at(-1).state, "running");
  });

test("MIC-5 the words of one press may come after the next press", async () => {
  const w = world({ sorts: () => ({ kind: "not_for_me" }), think: never });
  const key = (phase) =>
    w.ear.tell("Call", { action: "talk", phase, source: "key" });
  key("down");
  const said = spoken("Nice weather");
  await later(2);
  key("up");
  const final = { ...said, endedAt: Date.now() };
  await later(3);
  key("down");
  await w.tasks.offer(final);
  assert.equal(w.state("Nice weather"), "running");
});

test("MIC-5 “Hey Isaac” is for its own sentence", async () => {
  const w = world({ sorts: chat, think: never });
  const said = spoken("Nice weather");
  const { utteranceId, startedAt: at } = said;
  w.ear.tell("SpeechStarted", { utteranceId, at });
  await later(3);
  const final = { ...said, endedAt: Date.now() };
  await later(3); // Ear reads it, and only then knows that the name was in it
  w.ear.tell("Call", wake);
  assert.equal(await w.tasks.offer(final), "handled");
});

test("MIC-5 “Hey Isaac” isn’t for a sentence that came before it", async () => {
  const w = world({
    sorts: () => later(10).then(() => chat["Nice weather"]),
    think: never,
  });
  const said = [w.speak("Is it cold?"), w.speak("Nice weather")];
  await later(3);
  w.ear.tell("Call", wake);
  assert.deepEqual(await Promise.all(said), ["pass", "pass"]);
});
