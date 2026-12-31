// When the microphone is on, and what becomes of a sentence when it goes off.
const test = require("node:test");
const assert = require("node:assert/strict");
const { ear, say, silence, settle } = require("./voice");

const on = async (options) => {
  const e = ear(options);
  assert.deepEqual(await e.isaac.mic(true), { on: true });
  return e;
};
const isOpen = (e) => e.mics.some((m) => m.isOpen);
const closed = (e) =>
  e
    .all("SpeechStarted")
    .every(({ utteranceId }) =>
      [...e.all("Final"), ...e.all("NoWords")].some(
        (m) => m.utteranceId === utteranceId,
      ),
    );
/** The look every second, without waiting for it. */
async function second(t, times = 1) {
  for (let i = 0; i < times; i++) {
    t.mock.timers.tick(1000);
    await settle();
  }
}

test("MIC-3 it is told if nothing can turn sound into words", async () => {
  const e = ear({ noWhisper: true });
  await e.isaac.mic(true);
  assert.deepEqual(e.all("MicState"), [{ on: false, reason: "error" }]);
});

test("MIC-1 one click is enough: it stays on between requests, after Pause and after Stop", async () => {
  const e = await on();
  await e.hear(say("open mail"), silence(400));
  e.tasks.tell("change", [task("running")]);
  await e.hear(silence(20_000), say("wait"), silence(400));
  e.tasks.tell("change", [task("paused")]);
  await e.hear(silence(20_000), say("stop"), silence(400));
  e.tasks.tell("change", [task("stopped")]);
  await e.hear(silence(20_000), say("open notes"), silence(400));
  assert.deepEqual(e.texts(), ["open mail", "wait", "stop", "open notes"]);
  assert.equal(e.mics.length, 1);
  assert.ok(isOpen(e));
});

test("MIC-1 a shortcut turns it on and off", async () => {
  const shortcuts = [{ action: "mic", keys: "ctrl+alt+m" }];
  const e = ear({ settings: { shortcuts } });
  await settle();
  const id = e.mac.calls.find(([name]) => name === "hotkeys.register")[1];
  for (const wanted of [true, false, true]) {
    e.mac.tell("hotkey", { id, phase: "down" });
    e.mac.tell("hotkey", { id, phase: "up" });
    await settle();
    assert.equal(isOpen(e), wanted);
  }
  assert.equal(e.all("Call").length, 3);
});

test("MIC-2 a click turns it off at once, also while it is still opening", async () => {
  const e = await on();
  const off = e.isaac.mic(false);
  assert.equal(isOpen(e), false);
  assert.deepEqual(await off, { on: false, reason: "user" });

  const slow = ear();
  const { promise, resolve } = Promise.withResolvers();
  slow.opening.push(promise);
  const turningOn = slow.isaac.mic(true);
  await settle();
  assert.deepEqual(await slow.isaac.mic(false), { on: false, reason: "user" });
  resolve();
  assert.deepEqual(await turningOn, { on: false, reason: "user" });
  assert.equal(isOpen(slow), false);
  assert.ok(!slow.all("MicState").some((s) => s.on));
});

test("MIC-2 off and on again while it opens leaves exactly one microphone", async () => {
  const e = ear();
  const { promise, resolve } = Promise.withResolvers();
  e.opening.push(promise);
  const first = e.isaac.mic(true);
  await settle();
  await e.isaac.mic(false);
  const second = e.isaac.mic(true);
  await settle();
  resolve();
  await Promise.all([first, second]);
  assert.deepEqual(
    e.mics.map((m) => m.isOpen),
    [false, true],
  );
  await e.hear(say("open mail"), silence(400));
  assert.deepEqual(e.texts(), ["open mail"]);
});

test("MIC-2 “stop listening” turns it off", async () => {
  const e = await on();
  await e.hear(say("stop listening"), silence(400));
  assert.equal(isOpen(e), false);
  assert.deepEqual(e.all("MicState").at(-1), { on: false, reason: "user" });
});

for (const state of ["locked", "sleeping"])
  test(`MIC-2 when the Mac is ${state} it goes off and stays off`, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const e = await on();
    e.mac.tell("lock", { state });
    assert.equal(isOpen(e), false);
    assert.deepEqual(e.all("MicState").at(-1), { on: false, reason: "locked" });
    e.mac.tell("lock", { state: "unlocked" });
    e.mac.tell("lock", { state: "awake" });
    await second(t, 30);
    assert.equal(e.mics.length, 1);
    assert.deepEqual(await e.isaac.mic(true), { on: true });
  });

test("MIC-2 a Mac that is locked already, or can’t say so, keeps it off", async () => {
  const locked = ear({ start: { locked: true } });
  assert.deepEqual(await locked.isaac.mic(true), {
    on: false,
    reason: "locked",
  });
  const silent = ear();
  silent.mac.next("lockState", { fails: "timeout" });
  assert.deepEqual(await silent.isaac.mic(true), {
    on: false,
    reason: "error",
  });
  assert.equal(locked.mics.length + silent.mics.length, 0);
});

test("MIC-2 what was said before the Mac fell asleep does nothing after it wakes", async () => {
  const e = await on();
  const { promise, resolve } = Promise.withResolvers();
  e.whisper.answers.push(promise);
  await e.hear(say("delete the file"), silence(1300), say("open"));
  e.mac.tell("lock", { state: "sleeping" });
  resolve("delete the file");
  e.mac.tell("lock", { state: "awake" });
  await settle(50);
  assert.deepEqual(e.texts(), []);
  assert.equal(e.all("SpeechStarted").length, 2);
  assert.ok(closed(e));
  await e.isaac.mic(true);
  await e.hear(silence(400), say("open mail"), silence(400));
  assert.deepEqual(e.texts(), ["open mail"]);
});

test("MIC-2 a “stop” just before the microphone goes off still stops", async () => {
  const sent = [];
  const brains = { sound: async () => sent.push(1) };
  const models = { speech: { connection: "elevenlabs", model: "scribe" } };
  const e = await on({ brains, settings: { models } });
  await e.hear(say("stop"), silence(60));
  await e.isaac.mic(false);
  await settle(50);
  assert.deepEqual(e.texts(), ["stop"]);
  await e.isaac.mic(true);
  await e.hear(say("delete all the files"), silence(160));
  await e.isaac.mic(false);
  await settle(50);
  assert.deepEqual(e.texts(), ["stop"]);
  assert.deepEqual(sent, []);
  assert.ok(closed(e));
});

test("MIC-2 nor does it if the microphone was off already when the Mac fell asleep", async () => {
  const e = await on();
  const slow = Promise.withResolvers();
  e.whisper.answers.push(slow.promise);
  await e.hear(say("delete the file"), silence(1300));
  await e.isaac.mic(false);
  e.mac.tell("lock", { state: "sleeping" });
  slow.resolve("delete the file");
  await settle(50);
  assert.deepEqual(e.texts(), []);
  assert.ok(closed(e));
});

test("MIC-2 a call that begins in a short pause: the half before it is never sent", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = await on();
  await e.hear(say("delete all the files"), silence(160));
  e.mac.next("mic.usedByOthers", { answer: [{ pid: 7, name: "Zoom" }] });
  await second(t);
  await settle(50);
  assert.deepEqual(e.texts(), []);
  assert.ok(closed(e));
});

test("MIC-2 off while another app uses the microphone, and back on afterwards", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = await on();
  await e.hear(say("open mail and"));
  e.mac.next("mic.usedByOthers", { answer: [{ pid: 7, name: "Zoom" }] });
  await second(t);
  assert.equal(isOpen(e), false);
  assert.deepEqual(e.all("MicState").at(-1), {
    on: false,
    reason: "other_app",
  });
  assert.ok(closed(e));
  await second(t);
  assert.deepEqual(e.all("MicState").at(-1), { on: true });
  await e.hear(silence(400), say("open notes"), silence(400));
  assert.deepEqual(e.texts(), ["open notes"]);
});

test("MIC-2 a click while another app uses it counts, and only the next app shuts it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = ear();
  const [zoom, memo] = [
    { pid: 7, name: "Zoom" },
    { pid: 8, name: "Memos" },
  ];
  const now = (...answer) => e.mac.next("mic.usedByOthers", { answer });
  now(zoom);
  assert.deepEqual(await e.isaac.mic(true), { on: true });
  now(zoom);
  await second(t);
  assert.ok(isOpen(e));
  now(zoom, memo);
  await second(t);
  assert.equal(isOpen(e), false);
  now(zoom);
  await second(t);
  assert.ok(e.all("MicState").at(-1).on);
  now(); // the call is over
  await second(t);
  now(zoom); // and this is a new one
  await second(t);
  assert.equal(e.all("MicState").at(-1).on, false);
});

test("MIC-2 switched off by a click during a call, it doesn’t come back after the call", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = await on();
  e.mac.next("mic.usedByOthers", { answer: [{ pid: 7, name: "Zoom" }] });
  await second(t);
  assert.equal(e.all("MicState").at(-1).reason, "other_app");
  await e.isaac.mic(false);
  await second(t, 5);
  assert.equal(isOpen(e), false);
});

test("MIC-2 an app the user exempted may use it at the same time", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = ear({ settings: { micSharedWith: ["voice memos"] } });
  const memo = { pid: 7, name: "Voice Memos" };
  const others = [{ answer: [memo] }, { answer: [memo] }];
  e.mac.next("mic.usedByOthers", ...others, {
    answer: [memo, { pid: 8, name: "Zoom" }],
  });
  await e.isaac.mic(true);
  await second(t);
  assert.ok(isOpen(e));
  await second(t);
  assert.equal(isOpen(e), false);
});

test("MIC-2 if nobody knows who uses it, nothing changes", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = await on();
  e.mac.next("mic.usedByOthers", { fails: "failed" });
  await second(t);
  assert.ok(isOpen(e));
});

test("MIC-2 switched off in the middle of a word: half a sentence is never sent", async () => {
  const e = await on();
  await e.hear(say("delete the old"), silence(40), say("pictures").slice(0, 5));
  await e.isaac.mic(false);
  await settle(50);
  assert.deepEqual(e.texts(), []);
  assert.ok(closed(e));
});

test("MIC-2 switched off after a whole sentence, while it is still being read: it counts", async () => {
  const e = await on();
  const slow = Promise.withResolvers();
  e.whisper.answers.push(slow.promise);
  await e.hear(say("open mail"), silence(300));
  await e.isaac.mic(false);
  slow.resolve("open mail");
  await settle(50);
  assert.deepEqual(e.texts(), ["open mail"]);

  const half = await on();
  await half.hear(say("delete the"), silence(300));
  await half.isaac.mic(false);
  await settle(50);
  assert.deepEqual(half.texts(), []);
  assert.ok(closed(half));
});

test("MIC-3 an unplugged microphone shows, and comes back by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = await on();
  await e.hear(say("send it to"));
  e.mics[0].onEnd();
  assert.deepEqual(e.all("MicState").at(-1), { on: false, reason: "error" });
  await settle();
  assert.deepEqual(e.texts(), []);
  assert.ok(closed(e));
  e.opening.push(Promise.reject(Object.assign(Error("none"), { code: "x" })));
  e.pass(1000);
  await second(t); // still nothing there
  assert.deepEqual(e.all("MicState").at(-1), { on: false, reason: "error" });
  e.pass(2000);
  await second(t);
  assert.deepEqual(e.all("MicState").at(-1), { on: true });
  await e.hear(silence(400), say("open mail"), silence(400));
  assert.deepEqual(e.texts(), ["open mail"]);
  e.mics[0].onEnd(); // the old one says it once more
  assert.deepEqual(e.all("MicState").at(-1), { on: true });
});

test("MIC-3 a microphone that sends nothing any more doesn’t count as on", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = await on();
  e.pass(6000);
  await second(t);
  assert.deepEqual(e.all("MicState").at(-1), { on: false, reason: "error" });
});

test("MIC-3 it says why without a permission, and doesn’t ask again and again", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = ear();
  const denied = Object.assign(Error("denied"), { code: "no_permission" });
  e.opening.push(Promise.reject(denied));
  assert.deepEqual(await e.isaac.mic(true), {
    on: false,
    reason: "no_permission",
  });
  e.pass(60_000);
  await second(t, 5);
  assert.equal(e.mics.length, 1);
});

test("MIC-3 it is “on” only when sound really comes, and each change is told once", async () => {
  const e = ear();
  const { promise, resolve } = Promise.withResolvers();
  e.opening.push(promise);
  const turningOn = e.isaac.mic(true);
  await settle();
  assert.deepEqual(e.all("MicState"), []);
  resolve();
  await turningOn;
  await e.isaac.mic(true);
  await e.isaac.mic(false);
  await e.isaac.mic(false);
  assert.deepEqual(e.all("MicState"), [
    { on: true },
    { on: false, reason: "user" },
  ]);
});

test("typing works without a microphone and touches none (ASK-2)", async () => {
  const e = ear();
  e.whisper.missing = true;
  e.type("open mail");
  e.type("  ");
  await settle();
  const [final, ...more] = e.all("Final");
  assert.deepEqual(more, []);
  assert.equal(final.text, "open mail");
  assert.equal(final.source, "typed");
  assert.equal(e.mics.length, 0);
  assert.ok(!e.mac.calls.some(([name]) => /mic|sound|lock/.test(name)));
  assert.deepEqual(await e.isaac.mic(true), { on: false, reason: "error" });
});

function task(state) {
  return {
    id: "t1",
    epoch: 0,
    request: "x",
    corrections: [],
    state,
    lock: "none",
    needs: [],
    results: [],
    from: "you",
    steps: [],
  };
}
