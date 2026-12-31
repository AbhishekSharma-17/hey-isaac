const { test } = require("node:test");
const assert = require("node:assert/strict");
const { button, event, typed } = require("./events");
const { together } = require("./together");
const { until } = require("../tasks/setup");

const isWatched = (s) => !!s.mac.now().watch;
const labels = (s) => s.recordings.state().draft?.steps.map((x) => x.label);

test("REC-1 nothing is watched before Record, the red sign comes first and stays until Finish", async (t) => {
  const s = together(t);
  assert.equal(isWatched(s), false);
  assert.equal(s.sign.isShown, false);
  s.sign.show = async (act) => {
    assert.equal(isWatched(s), false, "not without the sign");
    Object.assign(s.sign, { act, isShown: true });
  };
  await s.recordings.start("general");
  assert.deepEqual([isWatched(s), s.sign.isShown], [true, true]);
  assert.equal(s.recordings.state().isOn, true);
  s.does(button("New"));
  s.mac.change({ typing: typed("Month", "May") });
  await s.sign.act.finish();
  assert.deepEqual([isWatched(s), s.sign.isShown], [false, false]);
  // The text that was still being typed is there too.
  assert.deepEqual(labels(s), [
    "Open Books",
    "Press “New”",
    "Write “May” into “Month”",
  ]);
  assert.equal(s.pages(), 1);
  assert.deepEqual(s.personal.recordings(), [], "nothing is saved yet");
});

test("REC-1 without its sign nothing is recorded", async (t) => {
  const s = together(t);
  s.sign.show = async () => {
    throw Error("The red sign couldn’t open, so nothing is recorded.");
  };
  await assert.rejects(() => s.recordings.start("general"), /red sign/);
  assert.equal(isWatched(s), false);
  assert.equal(s.recordings.state().isOn, false);
});

test("REC-1 Stop, a locked screen, sleep, a lost sign and a broken watching end it at once", async (t) => {
  for (const [name, ends, says] of [
    ["stop", (s) => s.w.tasks.stop("key"), /You stopped it/],
    ["lock", (s) => s.mac.tell("lock", { state: "locked", at: 1 }), /locked/],
    ["sleep", (s) => s.mac.tell("lock", { state: "sleeping", at: 1 }), /sleep/],
    ["sign", (s) => s.sign.act.gone(), /red sign was gone/],
    ["Mac locked", (s) => s.mac.now().watch.ended("locked"), /locked/],
    ["permission", (s) => s.mac.now().watch.ended("no_permission"), /allowed/],
    ["odd event", (s) => s.does({ action: "press", x: 1 }), /couldn’t follow/],
  ]) {
    const s = together(t);
    await s.recordings.start("general");
    s.does(button("New"));
    const { on } = s.mac.now().watch;
    await ends(s);
    await until(() => !s.recordings.state().isOn);
    assert.deepEqual([isWatched(s), s.sign.isShown], [false, false], name);
    on(button("Later")); // still on its way
    assert.deepEqual(labels(s), ["Open Books", "Press “New”"], name);
    assert.match(s.notes.at(-1), says, name);
    assert.equal(s.pages(), 0, "no window comes up by itself");
  }
});

test("REC-1 Cancel and quitting leave nothing of it", async (t) => {
  for (const end of [(s) => s.sign.act.cancel(), (s) => s.recordings.close()]) {
    const s = together(t);
    await s.recordings.start("general");
    s.does(button("New"));
    end(s);
    await until(() => !isWatched(s));
    assert.equal(s.recordings.state().draft, null);
    await until(() => !s.sign.isShown);
  }
});

test("REC-1 it refuses while Isaac works, on a locked screen, and on a computer that can’t watch", async (t) => {
  const linux = together(t, { watches: false });
  assert.equal(linux.recordings.state().canWatch, false);
  await assert.rejects(() => linux.recordings.start("general"), /can’t record/);
  assert.equal(linux.sign.shows, 0);

  const locked = together(t);
  locked.mac.change({ locked: true });
  await assert.rejects(() => locked.recordings.start("general"), /locked/);
  assert.equal(locked.sign.isShown, false);

  const busy = together(t, { think: () => new Promise(() => {}) });
  await busy.type("do something");
  await assert.rejects(() => busy.recordings.start("general"), /working/);
  assert.equal(isWatched(busy), false);
});

test("REC-2 Isaac’s own windows and steps are never in it", async (t) => {
  const s = together(t);
  await s.recordings.start("general");
  s.does(
    event("press", { app: "Isaac", target: { role: "button", name: "x" } }),
  );
  s.does(button("New"));
  await s.recordings.finish();
  assert.deepEqual(labels(s), ["Open Books", "Press “New”"]);
});

test("REC-3 what the watching let through by mistake is gone before the draft", async (t) => {
  const s = together(t);
  await s.recordings.start("general");
  const key = "sk-" + "ant-0123456789abcdefghij";
  s.does(typed("Note", key), typed("Password", "hunter2"), button("OK"));
  await s.recordings.finish();
  assert.doesNotMatch(JSON.stringify(s.recordings.state()), /hunter2|sk-ant/);
});

test("REC-1 if the watching can’t be stopped, the red sign stays, says so and tries again", async (t) => {
  for (const end of [
    (s) => s.sign.act.finish(),
    (s) => s.sign.act.cancel(),
    (s) => s.sign.act.gone(),
  ]) {
    const s = together(t, { retry: 1 });
    await s.recordings.start("general");
    const { stop } = s.mac.watch;
    let tries = 0;
    let isBroken = true;
    s.mac.watch.stop = async (how) => {
      tries++;
      if (isBroken) throw Error("the helper hangs");
      return stop(how);
    };
    end(s);
    await until(() => tries > 3);
    assert.equal(s.sign.isShown, true);
    assert.match(s.sign.says, /couldn’t stop watching/);
    assert.equal(s.recordings.state().isOn, true);
    await assert.rejects(() => s.recordings.start("general"));
    isBroken = false;
    await until(() => !s.recordings.state().isOn);
    assert.deepEqual([isWatched(s), s.sign.isShown], [false, false]);
  }
});

test("REC-1 while recording Isaac starts nothing that uses the screen, and says it in one sentence", async (t) => {
  const s = together(t);
  await s.recordings.start("general");
  await s.type("open the mail");
  await until(() => s.notes.at(-1) === "Finish the recording first.");
  assert.equal(s.w.tasks.list().length, 0);
  // One from another program waits.
  await s.w.tasks.submit({ text: "open the mail", caller: "a script" });
  await until(() => s.task()?.state === "paused");
  assert.match(s.w.states.at(-1).text, /Finish the recording first/);
  assert.deepEqual(s.w.did, []);
  s.does(button("New"));
  await s.recordings.finish();
  assert.deepEqual(labels(s), ["Open Books", "Press “New”"]);
});

test("REC-1 one recording at a time: a second Record, Edit and “Save the steps” change nothing", async (t) => {
  const s = together(t);
  const [a, b] = [await s.book({ name: "A" }), await s.book({ name: "B" })];
  await s.recordings.start(a.id);
  for (const go of [
    () => s.recordings.start(b.id),
    () => s.recordings.edit("r-0000000a"),
    () => s.recordings.keep("x"),
  ])
    await assert.rejects(go, /already running/);
  s.does(button("New"));
  await s.recordings.finish();
  assert.equal(s.recordings.state().draft.playbookId, a.id);
});

test("REC-4 if its playbook is deleted meanwhile, the draft goes to General and says so", async (t) => {
  const s = together(t);
  const { id } = await s.book({ name: "Bills" });
  await s.recordings.start(id);
  s.does(button("New"));
  const { loss } = await s.personal.remove(id);
  await s.personal.remove(id, loss.lossId);
  await s.recordings.finish();
  const { draft } = s.recordings.state();
  assert.equal(draft.isHomeless, true);
  const edits = { name: "Bill", purpose: "", steps: draft.steps };
  const { playbookId } = await s.recordings.save(edits);
  assert.equal(playbookId, "general");
  assert.equal(s.personal.recordings()[0].playbookId, "general");
});

test("MEM-7 REC-4 “Erase playbooks and memory” also erases a draft and ends a recording", async (t) => {
  const erase = async (s) => {
    const { loss } = await s.personal.forget("everything");
    await s.personal.forget("everything", undefined, loss.lossId);
  };
  const s = together(t);
  await s.recordings.start("general");
  s.does(button("New"));
  await s.recordings.finish();
  assert.ok(s.recordings.state().draft);
  await erase(s);
  assert.equal(s.recordings.state().draft, null);
  await s.recordings.start("general");
  s.does(button("New"));
  await erase(s);
  await until(() => !isWatched(s));
  assert.equal(s.recordings.state().draft, null);
});

test("PWD-8 REC-3 what may hold a password that was just filled in becomes a step for the user, in its place, without a word of it", async (t) => {
  const first = Promise.withResolvers();
  const given = [];
  const mayLeave = async (one) => {
    given.push(one);
    if (given.length === 1) await first.promise; // the others are faster
    return !one.texts.join().includes("made-up-secret");
  };
  const s = together(t, { mayLeave });
  await s.recordings.start("general");
  const held = [
    button("Copy made-up-secret"),
    typed("Note", "made-up-secret"),
    button("Next", { after: "made-up-secret" }),
    event("choose_menu", { path: ["Edit", "made-up-secret"] }),
    button("Next", { page: "https://a.example/?p=made-up-secret" }),
  ];
  s.does(button("New"), ...held, button("Close"));
  const finished = s.recordings.finish();
  await until(() => !isWatched(s));
  assert.equal(s.recordings.state().isOn, true); // the first is still searched
  first.resolve();
  await finished;
  const { draft, isOn } = s.recordings.state();
  assert.equal(isOn, false);
  assert.deepEqual(labels(s), [
    "Open Books",
    "Press “New”",
    "Do what Isaac didn’t look at",
    "Press “Close”",
  ]);
  const step = draft.steps[2];
  assert.deepEqual(
    [step.action, step.window, step.target, step.text],
    ["by_hand", "", undefined, undefined],
  );
  assert.doesNotMatch(JSON.stringify(s.recordings.state()), /secret/);
  assert.deepEqual([given[1].app, given[1].at], [null, held[0].at]);
  // Saved, it is still there.
  const steps = draft.steps.map(({ id }) => ({ id }));
  const saved = await s.recordings.save({ name: "Books", purpose: "", steps });
  assert.equal(saved.ok, true, saved.error);
  assert.equal(s.personal.recordings()[0].steps[2].action, "by_hand");
});

test("PWD-8 no answer about an event holds it back, and Cancel waits for none", async (t) => {
  const broken = together(t, { mayLeave: async () => Promise.reject(Error()) });
  await broken.recordings.start("general");
  broken.does(button("New"));
  await broken.recordings.finish();
  assert.equal(broken.recordings.state().draft.steps.at(-1).action, "by_hand");

  const s = together(t, { mayLeave: () => new Promise(() => {}) });
  await s.recordings.start("general");
  s.does(button("New"));
  s.sign.act.finish();
  await until(() => !isWatched(s));
  await s.recordings.close();
  assert.equal(s.recordings.state().isOn, false);
  assert.equal(s.recordings.state().draft, null);
});

test("REC-3 the page hears of a Cancel that comes while the last events are searched", async (t) => {
  const s = together(t, { mayLeave: () => new Promise(() => {}) });
  await s.recordings.start("general");
  s.does(button("New"));
  s.sign.act.finish();
  await until(() => !isWatched(s));
  const heard = [];
  s.recordings.on("change", ({ isOn }) => heard.push(isOn));
  s.recordings.cancel();
  assert.deepEqual(heard, [false]);
});
