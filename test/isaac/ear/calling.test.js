// Shortcuts, hold to talk and noticing that the user takes over.
const test = require("node:test");
const assert = require("node:assert/strict");
const { ear, say, silence, settle } = require("./voice");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const registered = (e) =>
  e.mac.calls
    .filter(([name]) => name === "hotkeys.register")
    .map(([, id, keys, options]) => ({ id, keys, ...options }));
const press = (e, id) => {
  e.mac.tell("hotkey", { id, phase: "down", at: e.now() });
  e.mac.tell("hotkey", { id, phase: "up", at: e.now() });
};
const tap = async (e, key, held = 0) => {
  const at = Date.now();
  e.mac.tell("key", { key, down: true, at });
  if (held) await wait(held);
  e.mac.tell("key", { key, down: false, at: at + held });
};
const listens = (e) =>
  e.mac.calls.filter(([name]) => name === "listenKeys").map(([, on]) => on);
const working = (state) => [
  {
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
  },
];

test("CAL-1 every action has its own shortcuts, and pause and stop halt inside the Mac", async () => {
  const all = "open mic talk pause stop new_task playbook".split(" ");
  const shortcuts = all.map((action, i) => ({
    action,
    keys: "ctrl+alt+" + i,
    ...(action === "playbook" && { playbookId: "invoices" }),
  }));
  const e = ear({ settings: { shortcuts } });
  await settle(40);
  assert.deepEqual(
    registered(e).map(({ halts }) => halts),
    all.map((a) => a === "pause" || a === "stop"),
  );
  for (const { id } of registered(e)) press(e, id);
  await settle(40);
  const calls = e.all("Call");
  assert.deepEqual(
    calls.map((c) => c.action + ":" + c.phase),
    [
      ..."open:once mic:once talk:down talk:up pause:once".split(" "),
      ..."stop:once new_task:once playbook:once".split(" "),
    ],
  );
  assert.equal(calls.at(-1).playbookId, "invoices");
  assert.ok(calls.every((c) => c.source === "key"));
});

test("CAL-1 without a choice there is one shortcut, and changes count at once", async () => {
  const e = ear();
  await settle();
  assert.deepEqual(
    registered(e).map((r) => r.keys),
    ["ctrl+alt+i"],
  );
  await e.personal.set("shortcuts", [{ action: "stop", keys: "f13" }, "junk"]);
  await settle(40);
  const [old, fresh] = registered(e);
  assert.equal(fresh.keys, "f13");
  assert.ok(
    e.mac.calls.some(([n, id]) => n === "hotkeys.release" && id === old.id),
  );
  press(e, old.id);
  assert.deepEqual(e.all("Call"), []);
});

test("CAL-1 hold to talk: the microphone is on while the key is down, and the last word still counts", async () => {
  const shortcuts = [{ action: "talk", keys: "ctrl+alt+t" }];
  const e = ear({ settings: { shortcuts } });
  await settle();
  const [{ id }] = registered(e);
  e.mac.tell("hotkey", { id, phase: "down", at: 0 });
  await settle(40);
  assert.ok(e.mics[0].isOpen);
  await e.hear(silence(300), say("send it"), say("to").slice(0, 5));
  e.mac.tell("hotkey", { id, phase: "up", at: 0 });
  await e.hear(say("to").slice(5), silence(300));
  await settle(40);
  // It doesn't wait 1.2 s for more: the user said that this was all.
  assert.deepEqual(e.texts(), ["send it to"]);
  assert.equal(e.mics[0].isOpen, false);
});

test("CAL-1 hold to talk leaves a microphone on that was on before", async () => {
  const shortcuts = [{ action: "talk", keys: "ctrl+alt+t" }];
  const e = ear({ settings: { shortcuts } });
  await e.isaac.mic(true);
  const [{ id }] = registered(e);
  e.mac.tell("hotkey", { id, phase: "down", at: 0 });
  await e.hear(say("open mail"), silence(300));
  e.mac.tell("hotkey", { id, phase: "up", at: 0 });
  await e.hear(silence(400));
  assert.ok(e.mics[0].isOpen);
  // And a tap that is over before the microphone opened leaves it off.
  const quick = ear({ settings: { shortcuts } });
  await settle();
  press(quick, registered(quick)[0].id);
  await settle(40);
  assert.ok(!quick.mics.some((m) => m.isOpen));
});

test("CAL-1 hold to talk ends by itself if the release got lost", async () => {
  const shortcuts = [{ action: "talk", keys: "ctrl+alt+t" }];
  const e = ear({ settings: { shortcuts } });
  await settle();
  const [{ id }] = registered(e);
  e.mac.tell("hotkey", { id, phase: "down", at: 0 });
  await settle(40);
  await e.hear(silence(100));
  e.pass(119_000);
  await e.hear(silence(100));
  assert.ok(e.mics[0].isOpen);
  e.pass(1000);
  await e.hear(silence(100));
  await settle(40);
  assert.equal(e.mics[0].isOpen, false);
  assert.equal(e.all("MicState").at(-1).on, false);
});

const holding = async () => {
  const shortcuts = [{ action: "talk", keys: "ctrl+alt+t" }];
  const e = ear({ settings: { shortcuts } });
  await settle(40);
  const [{ id }] = registered(e);
  const key = (phase) => e.mac.tell("hotkey", { id, phase, at: 0 });
  key("down");
  await settle(40);
  await e.hear(silence(300));
  return { e, key };
};

test("CAL-1 pressing the talk key again at once goes on, and only the last release ends it", async () => {
  const { e, key } = await holding();
  await e.hear(say("open mail"));
  key("up");
  await e.hear(silence(60));
  key("down");
  await e.hear(silence(200), say("send it to"), silence(400), say("anna"));
  assert.ok(e.mics.at(-1).isOpen);
  key("up");
  await e.hear(silence(400));
  await settle(40);
  assert.deepEqual(e.texts(), ["open mail", "send it to anna"]);
  assert.ok(!e.mics.some((m) => m.isOpen));
});

test("CAL-1 letting go for a moment doesn’t cut the sentence that goes on", async () => {
  const { e, key } = await holding();
  await e.hear(say("open mail"));
  key("up");
  await e.hear(silence(60));
  key("down");
  await e.hear(say("send it to"), silence(400), say("anna"), silence(400));
  assert.deepEqual(e.texts(), ["open mail send it to anna"]);
});

test("CAL-1 letting go of the talk key doesn’t turn on what went off meanwhile", async () => {
  const locked = await holding();
  locked.e.mac.tell("lock", { state: "locked" });
  const told = await holding();
  await told.e.hear(say("stop listening"), silence(400));
  for (const { e, key } of [locked, told]) {
    key("up");
    await settle(40);
    assert.ok(!e.mics.some((m) => m.isOpen));
  }
});

test("CAL-2 right Option, mouse buttons and double taps work, with several for one action", async () => {
  const shortcuts = [
    { action: "mic", keys: "rightOption" },
    { action: "open", keys: "rightOption twice" },
    { action: "open", keys: "mouse3" },
    { action: "open", keys: "cmd+shift+f5" },
  ];
  const e = ear({ settings: { shortcuts } });
  await settle(40);
  assert.deepEqual(listens(e), [true]);
  assert.equal(registered(e).length, 1);
  const calls = () => e.all("Call").map((c) => c.action);
  await tap(e, "mouse3");
  assert.deepEqual(calls(), ["open"]);
  await tap(e, "rightOption");
  await tap(e, "rightOption");
  await wait(450);
  assert.deepEqual(calls(), ["open", "open"]);
  await tap(e, "rightOption");
  await wait(450);
  assert.deepEqual(calls(), ["open", "open", "mic"]);
});

test("CAL-2 right Option that types a symbol does nothing", async () => {
  const shortcuts = [{ action: "talk", keys: "rightOption" }];
  const e = ear({ settings: { shortcuts } });
  await settle(40);
  e.mac.tell("key", { key: "rightOption", down: true });
  e.mac.tell("user", { what: "key" });
  await wait(200);
  e.mac.tell("key", { key: "rightOption", down: false });
  assert.deepEqual(e.all("Call"), []);
  await tap(e, "rightOption", 200);
  assert.deepEqual(
    e.all("Call").map((c) => c.phase),
    ["down", "up"],
  );
});

test("CAL-2 a key that was part of something else is no tap", async () => {
  const shortcuts = [
    { action: "open", keys: "cmd" },
    { action: "mic", keys: "fn twice" },
  ];
  const e = ear({ settings: { shortcuts } });
  await settle(40);
  const up = (alone) => ({ key: "cmd", down: false, alone });
  for (const [alone, calls] of [
    [false, 0],
    [true, 1],
  ]) {
    e.mac.tell("key", { key: "cmd", down: true });
    e.mac.tell("key", up(alone));
    assert.equal(e.all("Call").length, calls);
  }
  await tap(e, "fn");
  await tap(e, "fn");
  assert.equal(e.all("Call").at(-1).action, "mic");
});

test("Command+V right after Command went down is still a takeover", async () => {
  const shortcuts = [{ action: "open", keys: "rightOption" }];
  const e = ear({ settings: { shortcuts } });
  e.tasks.tell("change", working("running"));
  await settle(40);
  e.mac.tell("key", { key: "cmd", down: true, at: 7_000 });
  e.mac.tell("user", { what: "key", at: 7_050 });
  await wait(200);
  assert.equal(e.all("UserTookOver").length, 1);
  e.mac.tell("key", { key: "rightOption", down: true, at: 9_000 });
  e.mac.tell("user", { what: "key", at: 9_050 });
  await wait(200);
  assert.equal(e.all("UserTookOver").length, 1);
});

test("CAL-2 the extra permission is needed only for such a key", async () => {
  const e = ear();
  await settle(40);
  assert.deepEqual(listens(e), []);
  e.mac.next("listenKeys", { fails: "no_permission" });
  const answer = await e.isaac.record("open", "rightOption");
  assert.equal(answer.received, false);
  assert.equal(answer.needsPermission, true);
  assert.equal(e.saved.shortcuts, undefined);
});

test("CAL-3 a new shortcut is saved only after it really arrived", async () => {
  const e = ear();
  await settle(40);
  const recording = e.isaac.record("stop", "ctrl+alt+s");
  await settle(40);
  const trial = registered(e).at(-1);
  assert.equal(trial.keys, "ctrl+alt+s");
  assert.equal(e.saved.shortcuts, undefined);
  press(e, trial.id);
  assert.deepEqual(await recording, { keys: "ctrl+alt+s", received: true });
  assert.deepEqual(e.saved.shortcuts, [
    { action: "open", keys: "ctrl+alt+i" },
    { action: "stop", keys: "ctrl+alt+s" },
  ]);
  assert.deepEqual(e.all("Call"), [], "trying it does nothing");
  press(e, registered(e).at(-1).id);
  assert.equal(e.all("Call")[0].action, "stop");
});

test("CAL-3 a key that never arrives isn’t saved", async (t) => {
  const e = ear();
  await settle(40);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const recording = e.isaac.record("open", "ctrl+space");
  await settle(40);
  t.mock.timers.tick(5000);
  assert.deepEqual(await recording, {
    keys: "ctrl+space",
    received: false,
    reason: "not_received",
  });
  assert.equal(e.saved.shortcuts, undefined);
  const trial = registered(e).at(-1).id;
  assert.ok(
    e.mac.calls.some(([n, id]) => n === "hotkeys.release" && id === trial),
  );
});

test("CAL-3 double taps are tried out too, and keys with another use are refused", async () => {
  const e = ear();
  await settle(40);
  const recording = e.isaac.record("mic", "rightOption twice");
  await settle(40);
  await tap(e, "rightOption");
  await tap(e, "rightOption");
  assert.equal((await recording).received, true);
  const why = async (...wanted) => (await e.isaac.record(...wanted)).reason;
  assert.equal(await why("stop", "ctrl+alt+i"), "used");
  assert.equal(await why("open", "escape"), "reserved");
  assert.equal(await why("talk", "rightOption twice"), "unsuitable");
  e.mac.next("hotkeys.register", { fails: "taken" });
  assert.equal(await why("open", "ctrl+alt+k"), "taken");
  await assert.rejects(e.isaac.record("dance", "f5"));
  // What was there before still works.
  press(e, registered(e)[0].id);
  assert.equal(e.all("Call").at(-1).action, "open");
});

test("CAL-3 it says so if the shortcut couldn’t be saved", async () => {
  const e = ear();
  await settle(40);
  e.personal.next("set", { answer: { error: "disk full" } });
  const recording = e.isaac.record("stop", "f13");
  await settle(40);
  press(e, registered(e).at(-1).id);
  assert.equal((await recording).received, false);
});

test("MIC-2 after a lock or sleep the microphone stays off until the user turns it on", async () => {
  for (const [away, back] of [
    ["locked", "unlocked"],
    ["sleeping", "awake"],
  ]) {
    const e = ear();
    await e.isaac.mic(true);
    e.mac.tell("lock", { state: away });
    e.mac.tell("lock", { state: back });
    await settle(40);
    assert.ok(!e.mics.some((m) => m.isOpen));
    assert.equal((await e.isaac.mic(true)).on, true);
  }
});

test("the user who types or clicks in an app while a task runs is noticed, moving the mouse isn’t enough", async () => {
  const e = ear();
  await settle(40);
  e.mac.tell("user", { what: "click", at: 5 });
  await wait(200);
  e.tasks.tell("change", working("running"));
  await settle(40);
  assert.deepEqual(listens(e), [true]);
  e.mac.tell("user", { what: "move", at: 6 });
  await wait(200);
  assert.deepEqual(e.all("UserTookOver"), []);
  e.mac.tell("user", { what: "key", at: 7_000 });
  await wait(200);
  assert.deepEqual(e.all("UserTookOver"), [{ app: "Demo", at: 7_000 }]);
  // Where the system says which app it was, nobody needs to look.
  const looks = () => e.mac.calls.filter(([f]) => f === "apps.front").length;
  const before = looks();
  const app = { pid: 7, name: "Mail", bundle: "com.apple.mail" };
  e.mac.tell("user", { what: "click", at: 8_000, app });
  await wait(200);
  assert.deepEqual(e.all("UserTookOver")[1], { app: "Mail", at: 8_000 });
  assert.equal(looks(), before);
  // Isaac's own windows are no other app.
  const isaac = { ...app, pid: process.pid, name: "Isaac" };
  e.mac.tell("user", { what: "click", at: 8_500, app: isaac });
  await wait(200);
  assert.equal(e.all("UserTookOver").length, 2);
  // The keys of our own shortcut aren't a takeover.
  e.mac.tell("user", { what: "key", at: 9_000 });
  e.mac.tell("hotkey", { id: registered(e)[0].id, phase: "down", at: 9_005 });
  await wait(200);
  assert.equal(e.all("UserTookOver").length, 2);
  e.tasks.tell("change", working("done"));
  await settle(40);
  assert.deepEqual(listens(e), [true, false]);
});
