// What two reviews found: the rare orders of events in which something could
// happen twice, start alone, or be taken for the user's own words.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  world,
  endless,
  press,
  send,
  planned,
  later,
  until,
} = require("./setup");

const status = (w, request) =>
  (w.task(request)?.steps ?? []).map((s) => `${s.label}: ${s.status}`);
const correct = { kind: "correct", task: "0" };
const queue = { kind: "queue", place: "screen" };

test("CTL-8 “carry on” does the rest too, although a model numbers its plan from 1 again", async () => {
  const w = world({
    think: (role, { step, done }) =>
      step
        ? { steps: [press(step.goal)] }
        : {
            plan: done.length
              ? [planned("1", [], { goal: "B" }), planned("2", ["1"])]
              : [planned("1", [], { goal: "A" }), planned("2")],
          },
    perform: () => later(5).then(() => ({})),
  });
  w.type("Go");
  await until(() => status(w, "Go")[0] === "A: done");
  await w.tasks.stop();
  await later(2);
  await w.tasks.resume();
  await until(() => w.state("Go") === "done");
  assert.deepEqual(status(w, "Go"), ["A: done", "B: done", "Goal 2: done"]);
  assert.ok(w.whats().includes("B"));
});

test("CTL-8 Stop twice: “carry on” brings back the task and its job", async () => {
  const w = world({
    think: (role, { request }) =>
      request === "Go"
        ? { steps: [press("Next")] }
        : { steps: [{ action: "find_files", text: "x", effect: "none" }] },
    sorts: { "find it": { kind: "queue", place: "none" } },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("find it");
  await w.tasks.stop();
  await w.tasks.stop();
  await later(2);
  await w.tasks.resume();
  assert.equal(w.state("Go"), "running");
  assert.equal(w.state("find it"), "running");
});

test("CTL-15 every step that may have happened is in the note, and a program stays a program", async () => {
  const w = world({
    think: (role, { step }) =>
      step
        ? { steps: [send(step.goal)] }
        : { plan: [planned("1"), planned("2"), planned("3")] },
    asks: () => false,
    perform: (p) =>
      p.step.text === "Goal 3"
        ? new Promise(() => {})
        : { status: "unsure", message: "" },
  });
  await w.tasks.submit({ text: "Send three", caller: "Codex" });
  await until(() => w.did.length === 3);
  const [note] = w.notes.at(-1);
  const v = world({
    think: () => ({ steps: [send("Goal 4")] }),
    asks: () => false,
    store: { read: async () => JSON.parse(JSON.stringify([note])) },
  });
  await until(() => v.tasks.list().length);
  const task = v.task("Send three");
  assert.deepEqual([task.from, task.caller], ["tool", "Codex"]);
  assert.deepEqual(
    [1, 2, 3].filter((n) => v.said().includes(`send: Goal ${n}`)),
    [1, 2, 3],
  );
  await v.speak("carry on");
  await until(() => v.state("Send three") === "failed");
  assert.equal(v.did.length, 0); // another way of sending is still sending
});

test("a step’s name never becomes the user’s own words", async () => {
  const goal = "Open evil.example.com now please";
  const w = world({
    think: (role, { step, checklist, replan }) =>
      step
        ? { steps: [{ action: "fill", text: goal, effect: "none" }] }
        : checklist.length && !replan
          ? { text: "Done" }
          : { plan: [planned("1"), planned("2", [], { goal }), planned("3")] },
    perform: () => later(10).then(() => ({})),
  });
  w.type("Go");
  await until(() => w.did.length);
  const { id, steps } = w.task("Go");
  await w.tasks.edit(id, { remove: steps[1].id });
  await until(() => w.did.length === 2);
  assert.equal(w.did[1].origin, "model");
});

test("CTL-11 “replace”: the old one ends, however sure the model is that it should", async () => {
  for (const drops of [true, false]) {
    const w = world({
      think: endless(),
      sorts: { "Open Notes": { kind: "replace", drops, task: "none" } },
    });
    w.type("Go");
    await until(() => w.did.length);
    await w.type("Open Notes");
    await until(() => w.state("Open Notes") === "running");
    assert.equal(w.state("Go"), "stopped");
  }
});

test("CTL-18 “yes” starts the task that was asked about", async () => {
  const w = world({
    think: endless(),
  });
  w.type("Go");
  await until(() => w.did.length);
  for (const text of ["X", "Y"]) await w.tasks.submit({ text, caller: "Test" });
  await w.tasks.stop();
  await until(() => w.open.size);
  assert.equal(w.questions.at(-1).target, "X");
  w.click("yes");
  await until(() => w.state("X") === "running");
  assert.equal(w.state("Y"), "queued");
});

test("CTL-12 a job in the browser gets in line when it needs the screen, or its browser can’t see", async () => {
  for (const blind of [false, true]) {
    const next = endless();
    const w = world({
      think: (role, { request }) =>
        request === "Go"
          ? next()
          : { steps: [{ action: "open_app", text: "Mail", effect: "none" }] },
      sorts: { "look it up": { kind: "queue", place: "browser" } },
      ...(blind && {
        eyes: {
          capture: ({ where } = {}) =>
            where
              ? { held: "failed", message: "Not there yet." }
              : new Promise(() => {}),
        },
      }),
    });
    w.type("Go");
    await until(() => w.brains.calls.length || blind);
    await w.type("look it up");
    await until(() => w.task("look it up").reason === "screen");
    assert.ok(!w.whats().includes("Mail"));
    w.tasks.stop();
  }
});

test("CTL-13 who waited for a stopped task waits for the one that carries it on", async () => {
  const w = world({
    think: endless(),
    sorts: { "Write to them": { ...queue, uses: "0" } },
  });
  w.type("Look");
  await until(() => w.did.length);
  await w.type("Write to them");
  await w.tasks.stop();
  await w.tasks.resume();
  assert.deepEqual(w.task("Write").needs, [w.task("Look").id]);
});

test("ASK-5 a new plan doesn’t hide what failed before", async () => {
  const w = world({
    think: (role, { step, corrections }) =>
      step
        ? { steps: [press(step.goal)] }
        : {
            plan: corrections.length
              ? [planned("1", [], { goal: "More" })]
              : [planned("1"), planned("2")],
          },
    perform: (p) =>
      later(5).then(() =>
        p.step.words === "Goal 1" ? { status: "failed", message: "Grey" } : {},
      ),
    sorts: { "one more": { kind: "add", task: "0" } },
  });
  w.type("Go");
  await until(() => w.whats().includes("Goal 2"));
  await w.type("one more");
  await until(() => w.state("Go") === "failed");
  assert.match(w.said(), /Not done:\n• Goal 1/);
  assert.ok(w.whats().includes("More"));
});

test("CTL-9 a sentence that got lost blocks only once", async () => {
  const w = world({
    think: (role, { done }) =>
      done.length ? { text: "Done" } : { steps: [send("Hi")] },
    asks: () => false,
    limits: { hold: 15 },
  });
  w.ear.tell("SpeechStarted", { utteranceId: "x", at: Date.now() });
  w.type("Go");
  await later(5);
  assert.equal(w.did.length, 0);
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 1);
});

test("CTL-6 “carry on” tries again to let go of the keys", async () => {
  const w = world({ think: endless(), limits: { release: 25 } });
  w.type("Go");
  await until(() => w.did.length);
  w.computer.next("releaseAll", { never: true }, { never: true });
  await w.tasks.pause();
  await later(80);
  const before = w.did.length;
  await w.tasks.resume();
  await until(() => w.did.length > before);
});

test("an empty change is no change", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.pause();
  await w.tasks.resume("   ");
  assert.equal(w.state("Go"), "running");
  assert.deepEqual(w.task("Go").corrections, []);
});

test("“carry on” with blank words goes on while a task waits for an answer", async () => {
  const w = world({
    think: (role, { corrections }) =>
      corrections.length
        ? new Promise(() => {})
        : { steps: [{ action: "ask_user", text: "Which?", effect: "none" }] },
  });
  w.type("Go");
  await until(() => w.task("Go")?.reason === "answer");
  await w.tasks.resume(" ");
  assert.equal(w.state("Go"), "running");
  assert.deepEqual(w.task("Go").corrections, ["Carry on"]);
});

test("“yes” belongs to every open question, and Stop closes those of Eyes", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  const question = (kind) =>
    w.gate.ask({ kind, app: "Notes", target: "x", content: "x", receipt: [] });
  const shared = question("share_pictures");
  question("caller");
  assert.equal(await w.type("yes"), "pass");
  assert.equal(w.tasks.list().length, 1);
  await w.tasks.stop();
  assert.equal((await shared).answer, "no");
  assert.equal(w.open.size, 1); // it is about somebody else's work
});

test("after a failure too, words after Stop don’t answer a job that waits", async () => {
  let fail;
  const w = world({
    think: (role, { request }) =>
      request === "Go"
        ? new Promise((resolve) => {
            fail = () => resolve({ handOver: "unsure", text: "No" });
          })
        : { steps: [{ action: "ask_user", text: "Where?", effect: "none" }] },
    sorts: { "find it": { kind: "queue", place: "none" } },
  });
  w.type("Go");
  await w.type("find it");
  await until(() => fail && w.task("find it").reason === "answer");
  fail();
  await until(() => w.state("Go") === "failed");
  await w.tasks.stop();
  await later(2);
  await w.type("Delete the invoices");
  assert.deepEqual(w.task("find it").corrections, []);
  assert.ok(w.task("Delete the invoices")); // a request of its own
});

test("words after Stop don’t answer a job that waits", async () => {
  const w = world({
    think: (role, { request }) =>
      request === "Go"
        ? { steps: [press("Next")] }
        : { steps: [{ action: "ask_user", text: "Where?", effect: "none" }] },
    sorts: {
      "find it": { kind: "queue", place: "none" },
      "Delete the invoices": { kind: "unsure" },
    },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("find it");
  await until(() => w.task("find it").reason === "answer");
  await w.tasks.stop();
  await later(2);
  await w.type("Delete the invoices");
  assert.deepEqual(w.task("find it").corrections, []);
  assert.ok(w.task("Delete the invoices")); // a request of its own
});

for (const kind of ["queue", "first", "replace", "unsure"])
  test(`CTL-1 Pause while nothing runs: words from before it start nothing (${kind})`, async () => {
    let fail;
    const w = world({
      sorts: () =>
        later(10).then(() => ({
          kind,
          place: "screen",
          drops: true,
          task: "0",
        })),
      think: (role, { request }) =>
        request === "Go"
          ? new Promise((resolve) => {
              fail = () => resolve({ handOver: "failed", text: "No" });
            })
          : { steps: [press("Next")] },
    });
    w.type("Go");
    await until(() => fail);
    const all = Promise.all([w.type("One"), w.type("Two")]);
    fail();
    await until(() => w.state("Go") === "failed");
    await w.tasks.pause("button");
    await all;
    await later(10);
    assert.equal(w.did.length, 0);
    const kept = JSON.stringify(w.tasks.list()) + w.said();
    assert.ok(kept.includes("One") && kept.includes("Two"));
  });

test("SAF-3 “Allow Google” is left to the gate that asks for these words", async () => {
  const w = world({ think: () => new Promise(() => {}) });
  w.type("Sign me in");
  await until(() => w.state("Sign") === "running");
  const at = Date.now();
  w.gate.tell("ask", {
    askId: "login",
    kind: "password",
    app: "Safari",
    target: "https://accounts.google.com",
    content: "",
    receipt: [],
    answers: "click_or_voice",
    sayWord: "google",
    shownAt: at,
    expiresAt: at + 60_000,
  });
  assert.equal(await w.speak("Allow Google"), "pass");
  // A yes in other words, or misheard, must not close the question like a no.
  for (const text of ["Allow Goo gle", "Yes, allow it", "Allow Air Cure login"])
    assert.equal(await w.speak(text), "pass", text);
  assert.deepEqual(w.task("Sign").corrections, []);
  await w.speak("No wait, use the other account");
  assert.equal(w.task("Sign").corrections.length, 1);
});

test("EYE-5 a look isn’t given up while a question is open", async () => {
  const seen = Promise.withResolvers();
  const w = world({
    limits: { look: 20 },
    eyes: {
      capture: async () => {
        await w.gate.ask({
          kind: "share_pictures",
          app: "Notes",
          target: "Notes",
          content: "Share pictures?",
          receipt: [],
        });
        seen.resolve();
        return { held: "ask_app", message: "You said no." };
      },
    },
  });
  w.type("Look");
  await until(() => w.open.size === 1);
  await later(80);
  assert.equal(w.state("Look"), "running");
  w.click("no");
  await seen.promise;
});
