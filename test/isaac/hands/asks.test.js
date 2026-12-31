const test = require("node:test");
const assert = require("node:assert/strict");
const { setup, wait } = require("./gate-setup");

const question = (kind = "start_waiting", more) => ({
  kind,
  app: "Isaac",
  target: "x",
  content: "y",
  receipt: [],
  ...more,
});
const say = (s, text, more) => {
  const now = Date.now();
  s.ear.tell("Final", {
    utteranceId: "u",
    text,
    startedAt: now - 5,
    endedAt: now,
    source: "spoken",
    ...more,
  });
};
/** Asks and lets `during` happen 30 ms after the question is there. */
async function during(act, { kind = "start_waiting", ...options } = {}) {
  const s = setup({ answer: "silence", ...options });
  const answered = s.gate.ask(question(kind));
  await wait(30);
  await act(s, s.windows[0]);
  await wait(30);
  s.windows[0].onAnswer({ answer: "no" });
  return { s, answer: await answered };
}

test("SAF-2 no answer counts as no after 60 s", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const s = setup({
    answer: "silence",
    controls: [{ ref: "e1", name: "Buy now" }],
  });
  const asks = [];
  s.gate.on("ask", (ask) => asks.push(ask));
  const result = s.perform({ action: "press", ref: 1 });
  const real = () => new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < 50; i++) await real();
  assert.equal(asks[0].expiresAt - asks[0].shownAt, 60_000);
  t.mock.timers.tick(59_999);
  for (let i = 0; i < 20; i++) await real();
  assert.equal(s.windows[0].closed, false);
  t.mock.timers.tick(1);
  const { status, message } = await result;
  assert.equal(status, "refused");
  assert.match(message, /Nobody answered/);
  assert.equal(s.windows[0].closed, true);
  assert.deepEqual(s.did(), []);
});

test("SAF-2 a typed no is an answer, a typed yes is not", async () => {
  for (const [heard, by] of [
    ["no", "typed"],
    ["allow", "click"],
  ]) {
    const { answer } = await during(async (s, { ask }) => {
      const now = Date.now();
      const given = { askId: ask.askId, answer: "yes", by: "typed", heard };
      await s.gate.answer({ ...given, startedAt: now, endedAt: now });
    });
    assert.deepEqual([answer.answer, answer.by], ["no", by]);
  }
});

test("SAF-2 other parts can say no but never yes", async () => {
  const at = Date.now() + 1;
  const { answer } = await during(async (s, { ask }) => {
    const given = {
      askId: ask.askId,
      answer: "yes",
      startedAt: at,
      endedAt: Date.now(),
    };
    for (const by of ["click", "touch_id"])
      await s.gate.answer({ ...given, by, endedAt: at + 1 });
  });
  assert.equal(answer.answer, "no");
  const s = setup({ answer: "silence" });
  const asked = s.gate.ask(question("pay"));
  await wait(20);
  const now = Date.now();
  await s.gate.answer({
    askId: s.asked[0].askId,
    answer: "no",
    by: "voice",
    startedAt: now,
    endedAt: now,
  });
  assert.equal((await asked).answer, "no");
});

test("SAF-2 a click counts only after the question could be read", async () => {
  const { answer } = await during((s, window) =>
    window.onAnswer({ answer: "yes" }),
  );
  assert.equal(answer.answer, "no");
});

test("SAF-2 a click counts only after a second window could be read too", async () => {
  // F6 brings the question again, in a window that takes the keyboard.
  const { answer } = await during(async (s, window) => {
    await wait(420);
    window.onShown();
    window.onAnswer({ answer: "yes" });
  });
  assert.equal(answer.answer, "no");
});

test("SAF-2 a window that fails or never appears is a no", async (t) => {
  const s = setup({ answer: ({ onFailed }) => onFailed(Error("broken")) });
  t.mock.method(console, "error", () => {});
  const gate = require("../../../app/isaac/hands").createGate({
    computer: s.mac,
    tasks: s.tasks,
    eyes: s.eyes,
    commands: s.commands,
    personal: s.personal,
    openWindow: () => {
      throw Error("no display");
    },
  });
  assert.equal((await gate.ask(question("pay"))).by, "nobody");
});

test("SAF-3 “Allow” counts while the computer is silent", async () => {
  const { s, answer } = await during((s) => say(s, "Allow."));
  assert.equal(answer.answer, "yes");
  assert.equal(answer.by, "voice");
  // It listened before the question was there, or a sound could be missed.
  const watch = s.mac.calls.findIndex(
    ([name, on]) => name === "sound.watch" && on,
  );
  assert.ok(watch >= 0);
});

for (const [why, options] of [
  ["a sound played", { sound: true }],
  ["nobody knows if a sound played", { sound: null }],
])
  test(`SAF-3 “Allow” doesn’t count if ${why}`, async () => {
    const { answer } = await during((s) => say(s, "Allow"), options);
    assert.equal(answer.answer, "no");
    assert.equal(answer.by, "click");
  });

test("SAF-3 while a sound plays, a yes with Isaac’s name counts", async () => {
  await Promise.all(
    [
      ["Approved, Isaac."],
      ["Isaac, yes"],
      ["Yes, Isec, go ahead"], // as a speech model may write it
      ["Approved. Hey Isaac."],
      ["Approved", { named: true }], // “Hey Isaac, approved”, as Ear passes it on
    ].flatMap(([text, more]) =>
      [true, null].map(async (sound) => {
        const { answer } = await during((s) => say(s, text, more), { sound });
        assert.deepEqual([answer.answer, answer.by], ["yes", "voice"], text);
      }),
    ),
  );
  await Promise.all(
    [
      ["Isaac"],
      ["Approved by Isaac"],
      ["Yes, Isaac, but change the title"],
      ["Approved, Isaac", { startedAt: Date.now() - 5000 }],
    ].map(async ([text, more]) => {
      const { answer } = await during((s) => say(s, text, more), {
        sound: true,
      });
      assert.equal(answer.by, "click", text);
    }),
  );
  const pay = await during((s) => say(s, "Approved, Isaac"), {
    sound: true,
    kind: "pay",
  });
  assert.equal(pay.answer.by, "click", "paying still needs a click");
});

test("PWD-5 while a sound plays, a login needs the site and Isaac’s name", async () => {
  const target = "https://www.amazon.co.uk/x";
  for (const [text, wanted] of [
    ["Allow Amazon", "no"],
    ["Allow, Isaac", "no"],
    ["Allow Amazon, Isaac", "yes"],
  ]) {
    const s = setup({ answer: "silence", sound: true });
    const answered = s.gate.ask(question("password", { target, voice: true }));
    await wait(30);
    say(s, text);
    await wait(30);
    s.windows[0].onAnswer({ answer: "no" });
    assert.equal((await answered).answer, wanted, text);
  }
});

test("PWD-5 a yes in the wrong words leaves the login question open and says what it needs", async () => {
  const s = setup({ answer: "silence" });
  const target = "https://www.amazon.co.uk/x";
  const answered = s.gate.ask(question("password", { target, voice: true }));
  await wait(30);
  let reminded = 0;
  s.windows[0].remind = () => reminded++;
  for (const text of ["Yes", "Allow", "Allow the login", "What time is it?"])
    say(s, text);
  await wait(30);
  assert.deepEqual([reminded, s.windows[0].closed], [3, false]);
  say(s, "Allow Ama zon");
  assert.equal((await answered).answer, "yes");
});

test("SAF-3 “Allow” doesn’t count if the sound check fails", async () => {
  const { answer } = await during((s) => {
    s.mac.next("sound.playedBetween", { fails: "failed" });
    say(s, "Allow");
  });
  assert.equal(answer.by, "click");
});

test("SAF-3 an answer that began before the question doesn’t count", async () => {
  await Promise.all(
    [
      { startedAt: Date.now() - 5000 },
      { endedAt: Date.now() + 60_000 },
      { source: "typed" },
    ].map(async (more) => {
      const { answer } = await during((s) => say(s, "Allow", more));
      assert.equal(answer.by, "click", JSON.stringify(more));
    }),
  );
});

test("SAF-3 anything beyond a clear yes is no answer", async () => {
  await Promise.all(
    [
      "Yes, but change the title",
      "Allow it later",
      "Do not allow",
      "I would allow",
      "approved by whom",
      "",
    ].map(async (text) => {
      const { answer } = await during((s) => text && say(s, text));
      assert.equal(answer.by, "click", text);
    }),
  );
  const { answer } = await during((s) => say(s, "No"));
  assert.deepEqual([answer.answer, answer.by], ["no", "voice"]);
});

test("SAF-3 a slow sound check can’t answer the next question", async () => {
  const s = setup({ answer: "silence" });
  const first = s.gate.ask(question());
  const second = s.gate.ask(question());
  await wait(30);
  s.mac.next("sound.playedBetween", { late: 80 });
  say(s, "Allow");
  s.windows[0].onAnswer({ answer: "no" });
  await wait(120);
  assert.equal((await first).answer, "no");
  assert.equal(s.windows[1].closed, false);
  s.windows[1].onAnswer({ answer: "no" });
  assert.equal((await second).answer, "no");
});

test("SAF-8 one question at a time, and a late click on the old one says nothing", async () => {
  const s = setup({ answer: "silence" });
  const closed = [];
  s.gate.on("closed", (id) => closed.push(id));
  const first = s.gate.ask(question("pay"));
  const second = s.gate.ask(question("delete"));
  await wait(450);
  assert.equal(s.windows.length, 1);
  s.windows[0].onAnswer({ answer: "yes" });
  assert.equal((await first).answer, "yes");
  await wait(450);
  s.windows[0].onAnswer({ answer: "yes" });
  assert.equal(s.windows[1].closed, false);
  s.windows[1].onAnswer({ answer: "no" });
  assert.equal((await second).answer, "no");
  assert.equal(closed.length, 2);
});

test("OUT-8 who asked can take a question back, also one that still waits in line", async () => {
  const s = setup({ answer: "silence" });
  const [open, waits] = [new AbortController(), new AbortController()];
  const first = s.gate.ask(question("caller"), { signal: open.signal });
  const second = s.gate.ask(question("caller"), { signal: waits.signal });
  const third = s.gate.ask(question("pay"));
  await wait(30);
  waits.abort();
  open.abort();
  for (const asked of [first, second]) {
    const { answer, by } = await asked;
    assert.deepEqual([answer, by], ["no", "nobody"]);
  }
  await wait(30);
  assert.deepEqual(
    s.windows.map((w) => w.closed),
    [true, false],
    "the second one never showed up",
  );
  s.windows[1].onAnswer({ answer: "no" });
  await third;
});

test("SAF-2 Isaac can’t click while a question is open", async () => {
  const s = setup({
    answer: "silence",
    controls: [{ ref: "e1", name: "Reply" }],
  });
  const asked = s.gate.ask(question("pay"));
  await wait(20);
  const press = s.perform({ action: "click", ref: 1 });
  await wait(100);
  assert.deepEqual(s.did(), []);
  s.windows[0].onAnswer({ answer: "no" });
  await asked;
  assert.equal((await press).status, "done");
  assert.deepEqual(s.did(), ["pointer"]);
});

test("SAF-2 a question for one task doesn’t stop another from opening something", async () => {
  const s = setup({ answer: "silence", said: "open YouTube" });
  const asked = s.gate.ask(question("pay"));
  await wait(20);
  const step = { action: "open", input: { address: "https://youtube.com" } };
  assert.equal((await s.perform(step)).status, "done");
  s.windows[0].onAnswer({ answer: "no" });
  await asked;
});

test("ACT-4 a silent app makes a step unsure and not done", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = setup();
  s.mac.next("reminders.add", { never: true });
  const result = s.perform({
    action: "add_reminder",
    input: { title: "Milk" },
  });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(80_000);
  assert.equal((await result).status, "unsure");
});

test("SAF-1 a yes from another part counts only by the words that were heard", async () => {
  const passed = (heard) => async (s, one) => {
    const now = Date.now();
    await s.gate.answer({
      askId: one.ask.askId,
      answer: "yes",
      by: "voice",
      startedAt: now - 5,
      endedAt: now,
      ...(heard && { heard }),
    });
  };
  const target = "https://www.amazon.co.uk/x";
  const login = { kind: "password", target, voice: true };
  for (const [heard, wanted] of [
    ["Allow Amazon", "yes"],
    ["Allow", "no"],
    [undefined, "no"],
  ]) {
    const s = setup({ answer: "silence" });
    const answered = s.gate.ask(question(login.kind, login));
    await wait(30);
    await passed(heard)(s, s.windows[0]);
    await wait(30);
    s.windows[0].onAnswer({ answer: "no" });
    const answer = await answered;
    assert.equal(answer.answer, wanted, heard);
    if (wanted === "yes") assert.equal(answer.heard, heard);
  }
});

// CST-3: past the monthly limit, may the next sentence go to the speech service?
const aboutSpeech = () =>
  question("over_limit", { content: "Send it again?", offers: ["today"] });
const button = { controls: [{ ref: "e1", name: "Next" }] };

test("CST-3 a step doesn’t wait for the question about speech", async () => {
  const s = setup({ answer: "silence", ...button });
  const answered = s.gate.ask(aboutSpeech());
  await wait(450);
  const { status } = await s.perform({ action: "click", ref: 1 });
  assert.equal(status, "done");
  assert.equal(s.windows[0].closed, false, "it is still there");
  s.windows[0].onAnswer({ answer: "yes", lasts: "today" });
  const { answer, by, lasts } = await answered;
  assert.deepEqual([answer, by, lasts], ["yes", "click", "today"]);
});

test("CST-3 no click counts while Isaac moves the mouse", async () => {
  const s = setup({ answer: "silence", ...button });
  s.mac.next("pointer", { late: 300 });
  const answered = s.gate.ask(aboutSpeech());
  await wait(450);
  const step = s.perform({ action: "click", ref: 1 });
  await wait(200);
  assert.deepEqual(s.did(), ["pointer"]);
  s.windows[0].onAnswer({ answer: "yes" });
  await wait(200); // a click can arrive a little later
  s.windows[0].onAnswer({ answer: "yes" });
  assert.equal(s.windows[0].closed, false);
  s.windows[0].onAnswer({ answer: "no" });
  assert.equal((await answered).answer, "no", "a no always counts");
  assert.equal((await step).status, "done");
});

test("CST-3 a question that holds up a task goes before the one about speech", async () => {
  const s = setup({ answer: "silence" });
  const speech = s.gate.ask(aboutSpeech());
  await wait(30);
  // What costs money too can wait, so that both can be answered.
  const costly = s.gate.ask(question("over_limit", { taskId: "t1" }));
  await wait(30);
  assert.equal(s.windows.length, 1);
  const task = s.gate.ask(question("pay", { taskId: "t1" }));
  const { by, aside } = await speech;
  assert.deepEqual([by, aside], ["nobody", true]);
  await wait(30);
  assert.deepEqual(
    s.windows.map((w) => [w.ask.kind, w.closed]),
    [
      ["over_limit", true],
      ["over_limit", false],
    ],
  );
  s.windows[1].onAnswer({ answer: "no" });
  await costly;
  await wait(30);
  assert.equal(s.windows[2].ask.kind, "pay");
  // And it doesn't come behind another one, where Stop couldn't reach it.
  const late = await s.gate.ask(aboutSpeech());
  assert.deepEqual([late.answer, late.by], ["no", "nobody"]);
  s.windows[2].onAnswer({ answer: "no" });
  assert.equal((await task).by, "click");
  await wait(30);
  assert.equal(s.windows.length, 3);
});

test("CST-3 a step still waits for the question of a task about the limit", async () => {
  const s = setup({ answer: "silence", ...button });
  const asked = s.gate.ask(question("over_limit", { taskId: "t2" }));
  await wait(30);
  const step = s.perform({ action: "press", ref: 1 });
  await wait(100);
  assert.deepEqual(s.did(), []);
  s.windows[0].onAnswer({ answer: "no" });
  await asked;
  assert.equal((await step).status, "done");
});
