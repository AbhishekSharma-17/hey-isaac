// Which words count, and what "do it again" may answer: only the question on the
// screen, only its task, one step, once.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  world,
  button,
  press,
  send,
  planned,
  spoken,
  later,
  until,
} = require("./setup");

const never = () => new Promise(() => {});
const correct = { kind: "correct", task: "0" };
const paused = async (w, request) => {
  await until(() => w.state(request) === "paused");
  await later(2); // nobody answers in the same moment
};
/** Sends "Hi", and would once more after any new words. */
const greets = (more) =>
  world({
    asks: () => false,
    think: (role, { corrections, done }) =>
      done.length < 2 && (corrections.length || !done.length)
        ? { steps: [send("Hi")] }
        : never(),
    ...more,
  });
/** The same up to the question. */
async function asked(more) {
  const w = greets(more);
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  assert.match(w.states.at(-1).text, /Say “do it again” if I should/);
  return w;
}

test("CTL-16 “do it again” is understood at once, without a model, and counts once", async () => {
  for (const say of ["type", "speak"]) {
    const w = await asked({ sorts: () => assert.fail("a model was asked") });
    assert.equal(await w[say]("Do it again"), "handled");
    await until(() => w.did.length === 2);
    assert.deepEqual(w.task("Go").corrections, ["be quick", "Do it again"]);
  }
});

test("CTL-16 the reply through the window counts too", async () => {
  const w = await asked();
  await w.tasks.resume("Do it again");
  await until(() => w.did.length === 2);
});

test("CTL-16 “do it again” from before the question allows nothing", async () => {
  const w = greets({ sorts: { "try that again": correct } });
  w.type("Go");
  await until(() => w.did.length);
  const early = spoken("try that again");
  await later(2);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  await w.tasks.offer({ ...early, endedAt: Date.now() });
  await later(10);
  assert.equal(w.did.length, 1);
  assert.equal(w.state("Go"), "paused");
  assert.ok(w.task("Go").corrections.includes("try that again")); // noted
});

for (const [how, halt] of [
  ["Pause", (w) => w.tasks.pause("key")],
  ["a spoken “wait”", (w) => w.speak("wait")],
  ["Stop", (w) => w.tasks.stop("key")],
])
  test(`CTL-1 “do it again” that began before ${how} starts nothing`, async () => {
    const w = await asked({ sorts: { "do it again": correct } });
    const early = spoken("do it again");
    await later(2);
    await halt(w);
    await w.tasks.offer({ ...early, endedAt: Date.now() });
    await later(10);
    assert.equal(w.did.length, 1);
    assert.ok(!w.tasks.list().some((t) => t.state === "running"));
  });

test("CTL-16 an old question can’t be answered any more once the task went on", async () => {
  let isAsked = false;
  const w = greets({
    sorts: { "Send it again": correct },
    think: (role, { corrections: { length }, done }) => {
      if (length === 1 && isAsked) return never(); // it has gone on
      isAsked = length === 1;
      return !done.length || length ? { steps: [send("Hi")] } : never();
    },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  await w.type("carry on"); // without it
  await later(5);
  assert.equal(w.state("Go"), "running");
  await w.type("Send it again"); // about something else, maybe
  await paused(w, "Go");
  assert.equal(w.did.length, 1);
  assert.match(w.states.at(-1).text, /already done: Send Hi/);
});

for (const main of ["runs", "is paused", "is stopped", "asks too"])
  test(`CTL-16 “do it again” is for the job that asked, while the main task ${main}`, async () => {
    let isQuiet = true;
    const deploy = { action: "volume", text: "deploy", effect: "run" };
    const w = world({
      asks: () => false,
      controls: [button(1, "Buy")],
      sorts: (says) =>
        says === "Deploy"
          ? { kind: "queue", place: "none" }
          : { kind: "correct", task: says === "quick" ? "0" : "1" },
      think: (role, { request, corrections, done }) => {
        const isDue = !done.length || (corrections.length && done.length < 2);
        if (request === "Deploy") return isDue ? { steps: [deploy] } : never();
        if (main === "asks too")
          return isDue ? { steps: [press("Buy", { effect: "pay" })] } : never();
        return isQuiet ? never() : { steps: [press("Next")] };
      },
    });
    w.type("Go");
    await until(() => w.brains.calls.length);
    await w.type("Deploy");
    await until(() => w.whats().includes("deploy"));
    if (main === "asks too") {
      await until(() => w.did.length === 2);
      await w.type("quick");
      await paused(w, "Go");
    }
    await w.type("faster");
    await paused(w, "Deploy");
    isQuiet = false;
    if (main === "is paused") await w.tasks.pause("button");
    if (main === "is stopped") await w.tasks.stop("button");
    const before = w.did.length;
    await later(2);
    await w.type("do it again");
    if (main.startsWith("is")) {
      // That question had left the screen. It comes back, and only it.
      await until(() => /deploy.*do it again/.test(w.states.at(-1).text));
      assert.equal(w.did.length, before);
      assert.equal(w.state("Go"), main.slice(3));
      await later(2);
      await w.type("do it again");
    }
    await until(() => w.whats().filter((t) => t === "deploy").length === 2);
    await later(10);
    if (main !== "runs") assert.equal(w.did.length, before + 1);
    if (main === "asks too") assert.equal(w.state("Go"), "paused");
  });

test("CTL-16 “do it again” works in a window that counts its messages", async () => {
  let n = 0;
  const w = greets({
    think: (role, { corrections, done }) =>
      !done.length || corrections.length ? { steps: [send("Hi")] } : never(),
  });
  const { capture } = w.eyes;
  w.eyes.capture = async (...args) => ({
    ...(await capture(...args)),
    window: `Inbox (${++n})`,
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  await w.type("do it again");
  await until(() => w.state("Go") === "failed"); // a third one is refused
  assert.equal(w.did.length, 2);
});

test("CTL-16 “carry on” is enough to go on without it: two sends, two questions", async () => {
  let n = 0;
  const w = greets({
    think: (role, { corrections, done }) => {
      const text = ["Hi", "Yo"][done.length < 2 ? done.length : n++ % 2];
      return done.length < 2 || corrections.length
        ? { steps: [send(text)] }
        : never();
    },
  });
  w.type("Go");
  await until(() => w.did.length === 2);
  await w.tasks.resume("be quick");
  for (let i = 0; i < 2; i++) {
    await paused(w, "Go");
    await w.type("carry on");
  }
  await until(() => w.state("Go") === "failed");
  assert.equal(w.did.length, 2);
});

test("CTL-16 a model that finds new words each time doesn’t ask for ever", async () => {
  let n = 0;
  const w = greets({
    think: (role, { corrections, done }) =>
      !done.length || corrections.length
        ? { steps: [send("Hi" + "!".repeat(n++))] }
        : never(),
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  let questions = 0;
  while (w.state("Go") !== "failed") {
    await until(() => ["paused", "failed"].includes(w.state("Go")));
    if (w.state("Go") === "failed") break;
    questions++;
    await later(2);
    await w.type("carry on");
  }
  assert.equal(questions, 3);
  assert.equal(w.did.length, 1);
});

test("CTL-16 after “do it again” the step is possible although its goal is done", async () => {
  const w = world({
    asks: () => false,
    think: (role, { step, replan, checklist, corrections: { length } }) => {
      const goal = length === 1 ? "Message Priya" : "Write to Priya";
      const more = length ? [] : [planned("2")];
      if (replan || !checklist.length)
        return { plan: [planned("1", [], { goal }), ...more] };
      return step.goal === "Goal 2" ? never() : { steps: [send("Hi")] };
    },
  });
  w.type("Mail");
  await until(() => w.task("Mail")?.steps[0]?.status === "done");
  await w.tasks.resume("be quick");
  await paused(w, "Mail");
  await w.type("do it again");
  await until(() => w.state("Mail") === "done");
  assert.equal(w.did.length, 2);
});

test("CTL-16 “do it again” is only for the words the user saw, and the model hears which", async () => {
  let told;
  const w = greets({
    think: (role, { corrections: { length }, done, last }) => {
      if (length === 2) told = last;
      const text = ["Hi", "Bye", "Hi!", "Hi!"][length];
      return done.length > 1 || (done.length && !length)
        ? never()
        : { steps: [send(text)] };
    },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  assert.match(w.states.at(-1).text, /Send Bye/);
  await w.type("do it again");
  await paused(w, "Go");
  assert.match(told, /wants exactly this once more: send: Bye/);
  assert.match(w.states.at(-1).text, /Send Hi!/);
  await w.type("do it again");
  await until(() => w.did.length === 2);
  assert.deepEqual(w.whats(), ["Hi", "Hi!"]);
});

test("CTL-16 an unsure step whose goal always has the same name: asked, and once more possible", async () => {
  const w = world({
    asks: () => false,
    checks: () => false,
    perform: () => ({ status: "unsure", message: "" }),
    think: (role, { replan, checklist }) =>
      replan || !checklist.length
        ? { plan: [planned("1", [], { goal: "Message Bo", expect: "sent" })] }
        : { steps: [send("Hi")] },
  });
  const state = () => w.tasks.list().at(-1)?.state;
  w.type("Go");
  await until(() => state() === "failed");
  await later(2);
  await w.tasks.resume("It didn’t arrive");
  await until(() => state() === "paused");
  assert.equal(w.did.length, 1);
  await later(2);
  await w.type("Do it again");
  await until(() => state() === "failed");
  assert.equal(w.did.length, 2);
});

test("CTL-5 an answer from before Pause is noted and starts nothing", async () => {
  const w = world({
    sorts: () => later(10).then(() => correct),
    think: (role, { corrections }) => ({
      steps: [
        corrections.length
          ? press("Next")
          : { action: "ask_user", text: "Which one?", effect: "none" },
      ],
    }),
  });
  w.type("Go");
  await until(() => w.task("Go")?.reason === "answer");
  await later(2);
  const all = [w.speak("hm lovely weather"), w.type("the blue one")];
  await later(3);
  await w.tasks.pause("key");
  await Promise.all(all);
  await later(10);
  assert.equal(w.did.length, 0);
  assert.ok(w.task("Go").corrections.includes("the blue one"));
  await w.type("carry on");
  await until(() => w.did.length);
});

for (const kind of ["correct", "add"])
  test(`CTL-5 words from before a spoken “wait” are noted, those after it count (${kind})`, async () => {
    const heard = Promise.withResolvers(); // it is still being sorted until then
    const w = world({
      sorts: () => heard.promise.then(() => ({ kind, task: "0" })),
      think: (role, { corrections }) =>
        corrections.length ? { steps: [press("Next")] } : never(),
    });
    w.type("Go");
    await until(() => w.brains.calls.length);
    const before = w.type("the blue one");
    await later(3);
    // Ear hands over "wait" a moment later. "In red" began meanwhile.
    const wait = spoken("wait");
    await later(3);
    const after = spoken("in red");
    await w.tasks.offer({ ...wait, endedAt: Date.now() });
    heard.resolve();
    await before;
    await later(5);
    assert.equal(w.did.length, 0);
    assert.deepEqual(w.task("Go").corrections, ["the blue one"]);
    await w.tasks.offer({ ...after, endedAt: Date.now() });
    await until(() => w.did.length);
  });

for (const how of ["type", "speak"])
  test(`CTL-16 a wish in other words isn’t “go on without it”: Isaac asks again (${how})`, async () => {
    const wish = "It didn’t arrive, please send it once more";
    const w = await asked({ sorts: { [wish]: correct } });
    await w[how](wish);
    await paused(w, "Go");
    assert.equal(w.did.length, 1);
    await w.type("do it again");
    await until(() => w.did.length === 2);
  });

test("CTL-16 “no, leave it” right after “do it again” takes it back", async () => {
  const w = await asked({
    sorts: { "no, leave it": correct },
    think: async (role, { corrections: { length }, done }) => {
      if (length === 2) await later(15);
      return !done.length || length ? { steps: [send("Hi")] } : never();
    },
  });
  await w.type("do it again");
  await later(3);
  await w.type("no, leave it");
  await paused(w, "Go");
  assert.equal(w.did.length, 1);
});

test("CTL-6 “carry on” counts for the main task although a job asked meanwhile", async () => {
  let isReady = false;
  const w = world({
    sorts: { "Find Bo": { kind: "queue", place: "none" } },
    think: async (role, { request }) => {
      if (request !== "Find Bo") return never();
      await until(() => isReady);
      const text = "Which Bo?";
      return { steps: [{ action: "ask_user", text, effect: "none" }] };
    },
  });
  w.type("Main");
  await until(() => w.state("Main") === "running");
  await w.type("Find Bo");
  await until(() => w.state("Find") === "running");
  await w.tasks.pause("list", w.task("Main").id);
  assert.equal(w.state("Main"), "paused");
  await later(2);
  const said = spoken("carry on");
  await later(2);
  isReady = true;
  await until(() => w.state("Find") === "waiting");
  await w.tasks.offer({ ...said, endedAt: Date.now() });
  assert.equal(w.state("Main"), "running");
  assert.equal(w.state("Find"), "waiting");
});

test("CTL-16 “carry on” from before a job’s question leaves that question open", async () => {
  const deploy = { action: "volume", text: "deploy", effect: "run" };
  const w = world({
    asks: () => false,
    sorts: {
      Deploy: { kind: "queue", place: "none" },
      faster: { kind: "correct", task: "1" },
    },
    think: (role, { request, corrections, done }) =>
      request === "Deploy" &&
      done.length < 2 &&
      (corrections.length || !done.length)
        ? { steps: [deploy] }
        : never(),
  });
  w.type("Main");
  await until(() => w.state("Main") === "running");
  await w.type("Deploy");
  await until(() => w.did.length);
  w.ear.tell("UserTookOver", { app: "Demo", at: Date.now() + 5 });
  await later(2);
  const said = spoken("carry on");
  await later(2);
  await w.type("faster");
  await paused(w, "Deploy");
  await w.tasks.offer({ ...said, endedAt: Date.now() });
  assert.equal(w.state("Main"), "running");
  assert.equal(w.state("Deploy"), "paused");
  await w.type("do it again");
  await until(() => w.did.length === 2);
});

test("CTL-5 words from before Pause for a task that is done by now are shown", async () => {
  let end;
  const w = world({
    sorts: () => later(10).then(() => correct),
    think: () => new Promise((resolve) => (end = resolve)),
  });
  w.type("Write");
  await until(() => end);
  const said = spoken("make it blue");
  await later(2);
  await w.tasks.pause("key");
  end = null;
  await w.tasks.resume();
  await until(() => end);
  const offer = w.tasks.offer({ ...said, endedAt: Date.now() });
  await later(2);
  end({ text: "Done" });
  await offer;
  assert.equal(w.state("Write"), "done");
  assert.match(w.said(), /I didn’t start this: “make it blue”/);
});
