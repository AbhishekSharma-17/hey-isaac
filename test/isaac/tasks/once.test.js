// CTL-16, and parts that don’t work.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, press, send, planned, later, until } = require("./setup");

const status = (w, request) =>
  Object.fromEntries(w.task(request).steps.map((s) => [s.label, s.status]));
/** Plans first, then presses the goal of each step once. */
const byPlan =
  (...plan) =>
  (role, { checklist, step, replan }) => {
    if (!step) return checklist.length && !replan ? { text: "Done" } : { plan };
    return { steps: [press(step.goal)] };
  };
const find = (text = "x") => ({ action: "find_files", text, effect: "none" });

test("CTL-16 an unsure send is reported and never tried again, not even in another way", async () => {
  let n = 0;
  const w = world({
    think: () => ({
      steps: [[send("Hi"), { ...press("Send"), effect: "send" }][n++ % 2]],
    }),
    asks: () => false,
    checks: () => false,
    perform: () => ({ status: "unsure", message: "The window closed" }),
  });
  w.type("Go");
  await until(() => w.state("Go") === "failed");
  assert.equal(w.did.length, 1);
  assert.match(w.said(), /can’t tell if this happened/);
});

test("CTL-10 opening an app that doesn’t come to the front: Isaac looks again and goes on", async () => {
  const input = { app: "Calculator" };
  const w = world({
    think: (role, { done }) =>
      done.length
        ? { text: "It is open" }
        : { steps: [{ action: "open_app", input, effect: "none" }] },
    perform: () =>
      w.did.length > 1
        ? {}
        : { status: "unsure", via: "system", message: "Not in front" },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 2);
  assert.doesNotMatch(w.said(), /can’t tell/);
  assert.ok(w.states.some((s) => s.text === "Open Calculator"));
  assert.ok(!w.states.some((s) => s.text.includes("{")));
});

for (const [what, answer] of Object.entries({
  "never answers": { never: true },
  breaks: { fails: "broken" },
  "answers nonsense": { answer: undefined },
  "answers something unknown": { answer: { status: "maybe" } },
}))
  test(`CTL-16 a gate that ${what}: the step counts as unsure and isn’t repeated`, async () => {
    const w = world({
      think: byPlan(planned("1", [], { expect: "It is sent" }), planned("2")),
      checks: () => false,
      limits: { step: 15 },
    });
    w.gate.next("perform", answer);
    w.type("Go");
    await until(() => w.state("Go") === "failed");
    assert.deepEqual(w.whats(), ["Goal 2"]);
    assert.equal(status(w, "Go")["Goal 1"], "failed");
    assert.match(w.said(), /Goal 1: I can’t tell if it happened/);
  });

test("CTL-16 an unsure step that turns out to have worked is ticked, without a second try", async () => {
  const w = world({
    think: byPlan(planned("1", [], { expect: "It is sent" })),
    perform: () => ({ status: "unsure", message: "" }),
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 1);
});

test("CTL-16 a new plan can’t bring back a step that was done or may have been", async () => {
  const w = world({
    think: (role, { step, replan }) =>
      step
        ? { steps: [send(step.goal)] }
        : { plan: [planned("1"), planned("2"), planned("3")] },
    asks: () => false,
    perform: async (p) => {
      await later(8);
      return p.step.text === "Goal 2" ? { status: "unsure", message: "" } : {};
    },
    sorts: () => ({ kind: "correct", task: "0" }),
  });
  w.type("Go");
  await until(() => w.whats().includes("Goal 2"));
  await w.type("change"); // halts while "Goal 2" is under way
  await until(() => w.state("Go") === "failed");
  assert.deepEqual(w.whats(), ["Goal 1", "Goal 2", "Goal 3"]);
  assert.match(w.said(), /• Goal 2/);
});

test("CTL-16 the same send twice in a row is refused", async () => {
  const w = world({
    think: () => ({ steps: [send("Hi")] }),
    asks: () => false,
  });
  w.type("Go");
  await until(() => w.state("Go") === "failed");
  assert.equal(w.did.length, 1);
});

test("CTL-16 after a “no” the rest goes on, and a second one ends the task", async () => {
  const notes = [];
  const w = world({
    think: (role, { last, done }) => {
      notes.push(last);
      if (notes.length === 1) return { steps: [send("Hi")] };
      return done.length ? { text: "Done" } : { steps: [press("Save")] };
    },
  });
  w.type("Go");
  await until(() => w.open.size);
  w.click("no");
  await until(() => w.state("Go") === "done");
  assert.match(notes[1], /said no to this/);
  assert.deepEqual(w.whats(), ["Save"]);

  const v = world({ think: () => ({ steps: [send("Hi")] }) });
  v.type("Go");
  for (let i = 1; i < 3; i++) {
    await until(() => v.questions.length === i && v.open.size);
    v.click("no");
  }
  await until(() => v.state("Go") === "failed");
  assert.equal(v.questions.length, 2);
  assert.equal(v.did.length, 0);
});

for (const [what, part, fn, answer] of [
  ["no picture", "eyes", "capture", { fails: "failed" }],
  ["a picture that never comes", "eyes", "capture", { never: true }],
  ["a model that never answers", "brains", "think", { never: true }],
  ["a model that is offline", "brains", "think", { fails: "offline" }],
])
  test(`${what}: Isaac pauses, and “carry on” goes on`, async () => {
    const w = world({ limits: { look: 10, think: 10, blind: 2 } });
    w[part].next(
      fn,
      ...Array(answer.never && part === "brains" ? 1 : 3).fill(answer),
    );
    w.type("Go");
    await until(() => w.state("Go") === "paused");
    await later(2);
    await w.speak("carry on");
    await until(() => w.state("Go") === "done");
  });

for (const [what, part, fn, fails] of [
  ["one missing picture", "eyes", "capture", "failed"],
  ["a model that was busy", "brains", "think", "busy"],
])
  test(`${what} pauses nothing`, async () => {
    const w = world();
    w[part].next(fn, { fails });
    w.type("Go");
    await until(() => w.state("Go") === "done");
    assert.ok(!w.states.some((s) => s.look === "paused"));
  });

test("EYE-3 while macOS asks something, Isaac says so and goes on after the answer", async () => {
  const w = world();
  const answer = { held: "mac_asks", message: "Only you can answer." };
  w.eyes.next("capture", { answer }, { answer });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.ok(w.states.some((s) => s.text === "Only you can answer."));
  assert.ok(!w.states.some((s) => s.look === "paused"));
});

test("a window Isaac may not see isn’t acted on blindly", async () => {
  const held = { held: "private", message: "This is a password box." };
  const w = world({ think: () => ({ text: "Done" }) });
  w.eyes.next("capture", { answer: held });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  const [, , input] = w.brains.calls.find(([n]) => n === "think");
  assert.equal(input.view, null);
  assert.equal(input.held, held.message);
});

test("what a step may rest on is told to the gate", async () => {
  const w = world({
    think: (role, { done }) =>
      done.length < 2
        ? {
            steps: [
              {
                action: "fill",
                text: ["Lisbon", "Call 555 0199 now please"][done.length],
                effect: "none",
              },
            ],
          }
        : { text: "Done" },
    controls: [
      {
        ref: 1,
        role: "text",
        name: "Call 555 0199 now please",
        x: 1,
        y: 1,
        w: 1,
        h: 1,
      },
    ],
  });
  w.type("Fly to Lisbon");
  await until(() => w.state("Fly") === "done");
  assert.deepEqual(
    w.did.map((d) => d.origin),
    ["user", "screen"],
  );
});

test("CTL-16 after a mistake in Isaac itself the task goes on by itself, and nothing is sent twice", async () => {
  for (const [times, end] of [
    [2, "done"],
    [9, "paused"],
  ]) {
    let left = times;
    let sent = false;
    const w = world({
      think: () => {
        if (sent && left-- > 0) throw TypeError("made up");
        const steps = [send("Hi")];
        return sent ? { text: "Done" } : ((sent = true), { steps });
      },
      asks: () => false,
      limits: { retry: 1 },
    });
    w.type("Go");
    await until(() => w.state("Go") === end);
    assert.deepEqual(w.whats(), ["Hi"]);
  }
});
