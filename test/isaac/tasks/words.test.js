// CTL-5, 7, 9, 11: what the user says while Isaac works.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  world,
  endless,
  press,
  send,
  final,
  spoken,
  later,
  until,
} = require("./setup");

const correct = { kind: "correct", task: "0", drops: false };
const queue = { kind: "queue", place: "screen" };
const start = async (w, text = "Go") => {
  w.type(text);
  await until(() => w.did.length);
};

test("CTL-5 pause, change, carry on: a new look, a new plan, finished steps stay", async () => {
  const inputs = [];
  const w = world({
    think: async (role, input) => {
      inputs.push(input);
      if (inputs.length === 2) await later(30);
      return input.done.length < 2
        ? { steps: [press(input.corrections[0] ?? "Title")] }
        : { text: "Done" };
    },
    sorts: { "Not March, April": correct },
  });
  w.type("Go");
  await until(() => inputs.length === 2);
  await w.tasks.pause("button");
  await later(2); // nobody types in the same millisecond
  assert.equal(await w.type("Not March, April"), "handled");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Title", "Not March, April"]);
  assert.deepEqual(inputs[2].corrections, ["Not March, April"]);
  assert.equal(inputs[2].replan, true);
  assert.match(inputs[2].done[0], /press “Title”/);
  assert.ok(w.did[1].frameId > w.did[0].frameId);
});

test("CTL-5 the same through resume(change), and the newest instruction comes last", async () => {
  const inputs = [];
  const w = world({
    think: (role, input) => {
      inputs.push(input);
      return { steps: [press("Next")] };
    },
  });
  await start(w);
  await w.tasks.pause();
  await w.tasks.resume("April");
  await w.tasks.resume("No, May"); // while it already runs again
  const seen = inputs.length;
  await until(() => inputs.length > seen + 1);
  assert.deepEqual(inputs.at(-1).corrections, ["April", "No, May"]);
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-5 a correction while the model thinks: the late answer is refused", async () => {
  let release;
  const w = world({
    think: (role, { corrections, done }) => {
      if (done.length) return { text: "Done" };
      if (corrections.length) return { steps: [press("April")] };
      return new Promise((resolve) => {
        release = () => resolve({ steps: [press("March")] });
      });
    },
    sorts: { "April, not March": correct },
  });
  w.type("Go");
  await until(() => release);
  await w.type("April, not March");
  release();
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["April"]);
});

test("CTL-5 a correction while a step runs, twice in a row: that step isn’t done again", async () => {
  const w = world({
    think: (role, { corrections, done }) => {
      if (done.length > 1) return { text: "Done" };
      if (!done.length) return { steps: [press("Title"), press("March")] };
      return { steps: [press(corrections.at(-1))] };
    },
    sorts: { April: correct, May: correct },
    perform: () => later(15).then(() => ({})),
  });
  await start(w);
  await Promise.all([w.type("April"), w.type("May")]);
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Title", "May"]);
  assert.deepEqual(w.task("Go").corrections, ["April", "May"]);
});

test("CTL-5 an answer with an old number, an old picture or another task is never used", async () => {
  for (const wrong of [
    { epoch: 99 },
    { frameId: 99 },
    { taskId: "task-other" },
  ]) {
    let asked = 0;
    const w = world({
      think: () =>
        ++asked === 1 ? { steps: [press("Next")], ...wrong } : { text: "Done" },
    });
    await w.type("Go");
    await until(() => w.state("Go") === "done");
    assert.equal(w.did.length, 0, JSON.stringify(wrong));
    assert.equal(asked, 2);
  }
});

test("CTL-5 a correction while the gate asks closes the question with no", async () => {
  const w = world({
    think: (role, { corrections }) => ({
      steps: [send(corrections[0] ? "Hello Priya" : "Hello Pria")],
    }),
    sorts: { "It’s spelled Priya": correct },
  });
  w.type("Go");
  await until(() => w.open.size);
  await w.type("It’s spelled Priya");
  await until(() => w.questions.length === 2);
  assert.equal(w.questions[1].content, "Hello Priya");
  assert.equal(w.open.size, 1);
  assert.equal(w.did.length, 0);
  w.click("yes");
  await until(() => w.did.length === 1);
  assert.deepEqual(w.whats(), ["Hello Priya"]);
});

for (const [what, sorted, state] of [
  ["a doubtful “add” is added", { kind: "add", task: "0", sure: 0.6 }],
  ["a doubtful “queue” waits", { ...queue, sure: 0.6 }, "queued"],
  ["what can’t be decided is added", { kind: "unsure" }],
  ["nobody answers: it is added", new Promise(() => {})],
  ["a doubtful “not for me” is added", { kind: "not_for_me", sure: 0.6 }],
])
  test(`CTL-7 CTL-11 Isaac decides by itself and goes on: ${what}`, async () => {
    const w = world({ think: endless(), sorts: { "that one": sorted } });
    await start(w);
    assert.equal(await w.speak("that one"), "handled");
    assert.equal(w.state("Go"), "running");
    assert.equal(w.state("that one"), state);
    assert.deepEqual(w.task("Go").corrections, state ? [] : ["that one"]);
    const before = w.did.length;
    await until(() => w.did.length > before);
  });

test("CTL-10 pause, carry on and stop also count in other words, if that is sure", async () => {
  const w = world({
    think: endless(),
    sorts: {
      "leave that for a bit, the phone rings": { kind: "pause" },
      "maybe leave that": { kind: "pause", sure: 0.6 },
      "I’m back, you can finish it": { kind: "resume" },
      "forget about the whole thing": { kind: "stop" },
      "maybe forget it": { kind: "stop", sure: 0.6 },
    },
  });
  await start(w);
  await w.speak("maybe leave that");
  await w.speak("maybe forget it");
  assert.equal(w.state("Go"), "running");
  await w.speak("leave that for a bit, the phone rings");
  assert.equal(w.state("Go"), "paused");
  await later(5);
  await w.speak("I’m back, you can finish it");
  assert.equal(w.state("Go"), "running");
  await w.speak("forget about the whole thing");
  assert.equal(w.state("Go"), "stopped");
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-11 what can’t be sorted ends no pause and answers no approval", async () => {
  const w = world({ think: endless() });
  await start(w);
  await w.tasks.pause("button");
  await later(2);
  await w.speak("that one");
  assert.equal(w.state("Go"), "paused");
  assert.deepEqual(w.task("Go").corrections, ["that one"]);
  const v = world({ think: () => ({ steps: [send()] }) });
  v.type("Go");
  await until(() => v.open.size);
  await later(2);
  await v.speak("that one");
  assert.equal(v.open.size, 1);
});

test("CTL-13 a spoken answer counts like a typed one, and chatter doesn’t", async () => {
  const w = world({
    think: (role, { corrections }) =>
      corrections.length
        ? { text: "Done" }
        : {
            steps: [{ action: "ask_user", text: "Which one?", effect: "none" }],
          },
    sorts: { "Lunch is ready": { kind: "not_for_me" }, Safari: queue },
  });
  w.type("Go");
  await until(() => w.task("Go")?.reason === "answer");
  await later(2);
  assert.equal(await w.speak("Lunch is ready"), "pass");
  assert.equal(await w.speak("Safari"), "handled");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.task("Go").corrections, ["Safari"]);
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-11 a model that breaks, or answers nonsense, costs no words either", async () => {
  for (const answer of [
    { fails: "offline" },
    { fails: "bad_reply" },
    { answer: undefined },
    { answer: { failed: "quota" } },
    { answer: { answers: [{ name: "kind", value: "destroy" }] } },
    { answer: { answers: "yes" } },
  ]) {
    const w = world({ think: endless() });
    await start(w);
    w.brains.next("decide", answer);
    await w.speak("put it there");
    const { corrections, state } = w.task("Go");
    assert.deepEqual(corrections, ["put it there"], JSON.stringify(answer));
    assert.equal(state, "running");
    w.tasks.stop();
  }
});

test("CTL-11 a new request takes the place of the old one", async () => {
  for (const drops of [false, true]) {
    const w = world({
      think: endless(),
      sorts: { "Open Notes": { kind: "replace", task: "0", drops } },
    });
    await start(w);
    await w.type("Open Notes");
    assert.equal(w.state("Go"), "stopped");
    assert.equal(w.state("Open Notes"), "running");
    w.tasks.stop();
  }
});

test("CTL-11 the sentence arrives after its task has ended: the words still count", async () => {
  let finish;
  const w = world({
    think: (role, { corrections }) =>
      corrections.length
        ? { text: "Done" }
        : new Promise((resolve) => (finish = () => resolve({ text: "Done" }))),
    sorts: async () => {
      await later(20);
      return correct;
    },
  });
  w.type("Go");
  await until(() => finish);
  const said = w.type("in blue");
  finish();
  await said;
  await until(() => w.tasks.list().length === 2);
  assert.deepEqual(w.task("Go").corrections, ["in blue"]);
  await until(() => w.state("Go") === "done");
});

test("CTL-11 the same sentence twice counts once", async () => {
  const w = world({ think: endless() });
  const go = final("Go");
  await Promise.all([w.tasks.offer(go), w.tasks.offer(go)]);
  await w.tasks.offer(go);
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-11 two sentences at once keep their order", async () => {
  const w = world({
    think: endless(),
    sorts: async (says) => {
      await later(says === "first one" ? 20 : 1);
      return queue;
    },
  });
  await start(w);
  await Promise.all([w.type("first one"), w.type("second one")]);
  assert.deepEqual(
    w.tasks.list().map((t) => t.request),
    ["Go", "first one", "second one"],
  );
});

test("CTL-11 Stop comes while a sentence is being understood: nothing starts, the words stay", async () => {
  for (const kind of ["queue", "first", "correct", "add", "replace"]) {
    const w = world({
      think: endless(),
      sorts: async () => {
        await later(15);
        return { kind, task: "0", drops: true, place: "screen" };
      },
    });
    await start(w);
    const said = w.speak("the new words");
    await later(3);
    w.tasks.stop("button");
    await said;
    const before = w.did.length;
    await later(20);
    assert.equal(w.did.length, before, kind);
    assert.ok(!w.tasks.list().some((t) => t.state === "running"), kind);
    const kept = JSON.stringify(w.tasks.list()) + w.said();
    assert.match(kept, /the new words/, kind);
  }
});

test("CTL-11 Pause comes while a sentence is being understood: noted, and it stays paused", async () => {
  for (const kind of ["queue", "first", "correct", "add", "replace"]) {
    const w = world({
      think: endless(),
      sorts: async () => {
        await later(15);
        return { kind, task: "0", drops: true, place: "screen" };
      },
    });
    await start(w);
    const said = w.speak("the new words");
    await later(3);
    w.tasks.pause("button");
    await said;
    const before = w.did.length;
    await later(20);
    assert.equal(w.did.length, before, kind);
    assert.equal(w.state("Go"), "paused", kind);
    const kept = JSON.stringify(w.tasks.list()) + w.said();
    assert.match(kept, /the new words/, kind);
    w.tasks.stop();
  }
});

test("CTL-11 words for someone else are passed on, and the task goes on", async () => {
  const w = world({
    think: endless(),
    sorts: { "Lunch is ready": { kind: "not_for_me" } },
  });
  await start(w);
  assert.equal(await w.speak("Lunch is ready"), "pass");
  assert.equal(w.state("Go"), "running");
});

test("a question is answered beside the work, and can’t act", async () => {
  let n = 0;
  const w = world({
    think: (role, { question }) =>
      question
        ? {
            text: "It is Tuesday.",
            steps: [{ action: "volume", effect: "none" }],
          }
        : { steps: [press(`Next ${++n}`)] },
    sorts: { "What day is it?": { kind: "question" } },
  });
  await start(w);
  await w.type("What day is it?");
  await until(() => w.said());
  assert.match(w.said(), /Tuesday/);
  assert.equal(w.state("Go"), "running");
  assert.ok(!w.whats().includes("volume"));
  w.brains.next("think", { never: true }, { never: true });
  await w.type("What day is it?");
  const asked = () =>
    w.brains.calls.filter(([n, , i]) => n === "think" && /^q/.test(i.taskId));
  await until(() => asked().length === 2);
  const { signal } = asked()[1][3];
  await w.tasks.pause(); // it can't act, so only Stop ends it
  assert.equal(signal.aborted, false);
  await w.tasks.stop();
  assert.equal(signal.aborted, true);
});

const heard = (utteranceId) => ({
  utteranceId,
  at: Date.now(),
});

for (const [what, step] of Object.entries({
  sending: send("Hi"),
  paying: { ...press("Pay"), effect: "pay" },
  deleting: { ...press("Trash"), effect: "delete" },
  "a press on something without a name": {
    action: "press",
    ref: 2,
    effect: "none",
  },
  "an action it doesn’t know": { action: "explode", effect: "none" },
}))
  test(`CTL-9 ${what} waits while the user speaks`, async () => {
    const w = world({
      think: (role, { done }) =>
        done.length < 2
          ? { steps: [done.length ? step : press("Next")] }
          : { text: "Done" },
      asks: () => false,
    });
    w.ear.tell("SpeechStarted", heard("other")); // before the first step
    w.type("Go");
    await until(() => w.did.length === 1); // a safe step goes on
    await later(20);
    assert.equal(w.did.length, 1);
    w.ear.tell("NoWords", { utteranceId: "other", ms: 5000 });
    await until(() => w.did.length === 2);
    await until(() => w.state("Go") === "done");
    assert.equal(w.did.length, 2);
  });

test("CTL-9 speech that begins after the gate has asked, but before the step, holds it too", async () => {
  const w = world({
    think: (role, { done, request }) =>
      done.length || request !== "Go"
        ? { text: "Done" }
        : { steps: [send("Hi")] },
    asks: () => false,
    sorts: { "in green": { kind: "queue", place: "screen" } },
  });
  w.slow = 10; // the gate checks
  w.type("Go");
  await until(() => w.gate.calls.some(([n]) => n === "perform"));
  w.ear.tell("SpeechStarted", heard("x"));
  await later(25);
  assert.equal(w.did.length, 0);
  await w.speak("in green", { utteranceId: "x" });
  await until(() => w.did.length === 1);
  await later(20);
  assert.equal(w.whats().filter((x) => x === "Hi").length, 1);
});

for (const [what, before] of [
  // The window is gone when the Mac looks what was clicked, so it names the app below.
  [
    "the click on “Allow once”",
    (w) => {
      const at = Date.now() - 5;
      return () => w.ear.tell("UserTookOver", { app: "Demo", at });
    },
  ],
  [
    "words that began before it",
    (w) => void w.ear.tell("SpeechStarted", heard("x")),
  ],
])
  test(`SAF-1 a yes counts, and ${what} doesn’t hold the step back`, async () => {
    const w = world({
      think: (role, { done }) =>
        done.length ? { text: "Done" } : { steps: [send("Hi")] },
    });
    w.type("Go");
    await until(() => w.open.size);
    const after = before(w);
    await later(2);
    w.click("yes");
    after?.();
    await until(() => w.did.length === 1);
    assert.equal(w.questions.length, 1);
  });

test("CTL-9 what the user says after their yes still holds the step", async () => {
  const w = world({
    think: (role, { done }) =>
      done.length ? { text: "Done" } : { steps: [send("Hi")] },
  });
  w.slow = 15;
  w.type("Go");
  await until(() => w.open.size);
  w.click("yes");
  await later(3);
  w.ear.tell("SpeechStarted", heard("wait"));
  await later(30);
  assert.equal(w.did.length, 0);
});

test("CTL-9 what the user said comes first: the step that waited is thought over again", async () => {
  const w = world({
    think: (role, { corrections, done }) =>
      done.length
        ? { text: "Done" }
        : { steps: [send(corrections.length ? "Hi Priya" : "Hi Raj")] },
    asks: () => false,
    sorts: { "to Priya, not Raj": correct },
  });
  w.ear.tell("SpeechStarted", heard("x"));
  w.type("Go");
  await later(15);
  await w.speak("to Priya, not Raj", { utteranceId: "x" });
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Hi Priya"]);
});

test("CTL-9 if no words ever come it goes on instead of waiting for ever", async () => {
  const w = world({
    think: (role, { done }) =>
      done.length ? { text: "Done" } : { steps: [send("Hi")] },
    asks: () => false,
    limits: { hold: 30 },
  });
  w.ear.tell("SpeechStarted", heard("x"));
  w.type("Go");
  await later(20);
  w.ear.tell("Partial", { utteranceId: "x", text: "and", at: 1 });
  await later(15);
  assert.equal(w.did.length, 0); // still speaking
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 1);
});

test("CTL-9 one more thing while a send is on its way is thought over first", async () => {
  const w = world({
    think: (role, { corrections, done }) =>
      done.length
        ? { text: "Done" }
        : { steps: [send(`Hi ${corrections.length}`)] },
    sorts: { "and thank him": { kind: "add", task: "0" } },
  });
  w.type("Go");
  await until(() => w.open.size);
  await w.type("and thank him");
  await until(() => w.questions.length === 2);
  w.click("yes");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Hi 1"]);
});

test("CTL-9 speech that goes on belongs to the same request, and the work goes on meanwhile", async () => {
  let asked = 0;
  const heard = [];
  const w = world({
    think: async (role, { corrections, done }) => {
      asked++;
      await later(15);
      heard.push([...corrections]);
      return done.length > 2
        ? { text: "Done" }
        : { steps: [press(`Write ${corrections.join(", ") || "nothing"}`)] };
    },
    limits: { join: 2000 },
  });
  let at = Date.now();
  const say = (text) =>
    w.tasks.offer(spoken(text, { startedAt: at + 1, endedAt: (at += 5) }));
  await say("Open Notes and write a list");
  await until(() => asked === 1);
  await say("milk");
  await say("and eggs");
  await until(() => w.state("Open Notes") === "done");
  assert.equal(w.tasks.list().length, 1);
  // The first answer still counted, although two pieces came while it was made.
  assert.equal(w.whats()[0], "Write nothing");
  assert.equal(w.whats()[1], "Write milk, and eggs");
  assert.deepEqual(w.task("Open Notes").corrections, ["milk", "and eggs"]);
});

test("CTL-9 it begins while the user still speaks, but sends only when they are done", async () => {
  const w = world({
    think: (role, { done }) =>
      done.length > 1
        ? { text: "Done" }
        : { steps: [done.length ? send("Hi") : press("New message")] },
    asks: () => false,
    limits: { join: 2000 },
  });
  await w.speak("Write to Priya");
  w.ear.tell("SpeechStarted", { utteranceId: "more", at: Date.now() });
  await until(() => w.did.length === 1);
  await later(20);
  assert.deepEqual(w.whats(), ["New message"]);
  await w.speak("that I am late", { utteranceId: "more" });
  await until(() => w.state("Write to Priya") === "done");
  assert.equal(w.did.length, 2);
});

test("SPD-2 a phrase that goes on isn’t over with the phrase", async () => {
  const w = world({
    think: (role, { done, corrections }) =>
      done.length > 1 ? { text: "Done" } : { steps: [press(corrections[0])] },
    limits: { join: 2000 },
  });
  w.slow = 20;
  const now = Date.now();
  await w.tasks.offer(
    spoken("Open Safari", { startedAt: now - 500, endedAt: now }),
  );
  await w.tasks.offer(
    spoken("and look for shoes", { startedAt: now + 1, endedAt: now + 9 }),
  );
  await until(() => w.state("Open Safari") === "done");
  assert.equal(w.whats().at(-1), "and look for shoes");
});

test("yes and no go to the gate while a question is open", async () => {
  const w = world({ think: () => ({ steps: [send()] }) });
  w.type("Go");
  await until(() => w.open.size);
  assert.equal(await w.type("yes"), "pass");
  assert.equal(w.open.size, 1);
  assert.equal(w.tasks.list().length, 1);
});
