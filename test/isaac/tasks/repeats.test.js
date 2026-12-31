// CTL-16: what counts only once is never repeated, however it comes back. In
// doubt Isaac pauses and asks, and only clear words let such a step pass.
const test = require("node:test");
const assert = require("node:assert/strict");
const { isWish } = require("../../../app/isaac/tasks/reply");
const {
  world,
  button,
  final,
  press,
  send,
  planned,
  later,
  until,
} = require("./setup");

const correct = { kind: "correct", task: "0" };

test("CTL-16 a send that was done during a correction isn’t repeated under another goal", async () => {
  let plans = 0;
  const w = world({
    think: (role, { step }) => {
      if (step)
        return { steps: [step.id.endsWith("9") ? press("Next") : send("Hi")] };
      return plans++
        ? { plan: [planned("9"), planned("2", ["9"], { goal: "Greet him" })] }
        : { plan: [planned("1", [], { goal: "Say Hi" })] };
    },
    asks: () => false,
    perform: () => later(10).then(() => ({})),
    sorts: { "in blue": correct },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("in blue");
  await until(() => w.state("Go") === "paused"); // it could be meant
  assert.match(w.states.at(-1).text, /already done: Send Hi.*do it again/);
  assert.equal(w.whats().filter((t) => t === "Hi").length, 1);
  await w.tasks.resume(); // no clear words: without it, and no second question
  await until(() => w.state("Go") === "failed");
  assert.equal(w.whats().filter((t) => t === "Hi").length, 1);
});

test("CTL-16 an unsure send isn’t tried in other words by a new plan, until the user says so", async () => {
  const w = world({
    think: (role, { step, unsure, corrections }) =>
      step
        ? { steps: [send(unsure.length ? "Hello!" : "Hi")] }
        : { plan: [planned(`${corrections.length + 1}`)] },
    asks: () => false,
    perform: (p) =>
      later(10).then(() =>
        p.step.text === "Hi" ? { status: "unsure", message: "" } : {},
      ),
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.stop();
  await later(2);
  await w.tasks.resume();
  await until(() => w.state("Go") === "failed");
  assert.deepEqual(w.whats(), ["Hi"]);
  await w.tasks.resume("It didn’t arrive");
  await until(() => w.state("Go") === "paused");
  assert.deepEqual(w.whats(), ["Hi"]);
  await later(2);
  await w.type("Yes, send it again");
  await until(() => w.did.length === 2);
});

test("CTL-16 a press the gate asked about counts as risky, whatever the model said", async () => {
  let n = 0; // the second time it tries another way
  const w = world({
    think: () => ({ steps: [n++ ? send("Hi") : press("Send")] }),
    asks: () => true,
    perform: () => later(15).then(() => ({ status: "unsure", message: "" })),
  });
  w.type("Go");
  await until(() => w.open.size);
  await until(() => w.notes.at(-1)?.[0]?.aboutTo); // before the click
  w.click("yes");
  await until(() => w.did.length);
  await w.tasks.pause();
  await w.tasks.resume();
  await until(() => w.state("Go") === "failed");
  assert.equal(w.did.length, 1);
  assert.equal(w.questions.length, 1);
  assert.match(w.said(), /can’t tell if this still happened: Press “Send”/);
});

test("CTL-16 a step that comes after its time is over may not act any more", async () => {
  const w = world({
    think: (role, { unsure }) => ({
      steps: [
        {
          action: "open_app",
          text: unsure.length ? "B" : "A",
          effect: "none",
          expect: "Open",
        },
      ],
    }),
    eyes: { capture: () => ({ held: "failed", message: "No picture." }) },
    checks: () => true,
    limits: { step: 10 },
  });
  const allowed = [];
  w.gate.perform = async ({ taskId, epoch, step }) => {
    if (step.text === "A") {
      await later(25);
      allowed.push(w.tasks.mayAct({ taskId, epoch }));
    }
    return new Promise(() => {});
  };
  w.type("Go");
  await until(() => allowed.length);
  assert.deepEqual(allowed, [false]);
});

test("CTL-16 the same send under a new name after a correction: Isaac asks first", async () => {
  let n = 0;
  const w = world({
    asks: () => false,
    think: (role, { step, replan, checklist }) => {
      if (replan)
        return { plan: [planned("1", [], { goal: "Message Priya" })] };
      if (!checklist.length)
        return {
          plan: [planned("1", [], { goal: "Write to Priya" }), planned("2")],
        };
      if (step.goal === "Goal 2") return new Promise(() => {});
      const first = step.goal === "Message Priya" ? [press(`Next ${++n}`)] : [];
      return { steps: [...first, send("Hello")] };
    },
  });
  w.type("Mail");
  await until(() => w.task("Mail")?.steps[0]?.status === "done");
  await w.tasks.resume("be quick");
  await until(() => w.state("Mail") === "paused");
  assert.deepEqual(w.whats(), ["Hello", "Next 1"]);
  // Other words don't let it pass, "do it again" does, and only once.
  await w.tasks.resume("make it blue");
  await later(30);
  assert.equal(w.whats().filter((t) => t === "Hello").length, 1);
  await w.tasks.resume("Yes, do it again");
  await until(() => w.whats().filter((t) => t === "Hello").length === 2);
  await until(() => w.state("Mail") !== "running");
  assert.equal(w.whats().filter((t) => t === "Hello").length, 2);
});

test("CTL-16 a press that only the gate knows to be a send isn’t tried in other words", async () => {
  let done = 0;
  const w = world({
    controls: [button(1, "Send"), button(2, "Send now")],
    asks: () => true,
    checks: () => false,
    think: (role, { step, replan, checklist }) => {
      if (replan) return { plan: [planned("1", [], { goal: "Mail it" })] };
      if (!checklist.length)
        return { plan: [planned("1", [], { goal: "Write" })] };
      return { steps: [press(step.goal === "Write" ? "Send" : "Send now")] };
    },
    perform: () =>
      later(15).then(() => (done++ ? {} : { status: "unsure", message: "" })),
  });
  w.type("Mail");
  await until(() => w.open.size);
  w.click("yes");
  await until(() => w.did.length);
  await w.type("stop");
  await later(2);
  await w.type("carry on");
  await until(() => w.state("Mail") === "failed");
  assert.deepEqual(w.whats(), ["Send"]);
  assert.equal(w.open.size, 0);
});

test("CTL-16 a send that the model calls a move counts as a send", async () => {
  const move = press("Send", { effect: "move" });
  const resumed = Promise.withResolvers(); // it is still being checked until then
  const w = world({
    controls: [button(1, "Send")],
    asks: (p) => p.step.words === "Send",
    checks: () => resumed.promise.then(() => true),
    think: (role, { step, replan, checklist }) => {
      if (replan) return { plan: [planned("1", [], { goal: "Other" })] };
      if (!checklist.length)
        return { plan: [planned("1", [], { goal: "Write", expect: "x" })] };
      return { steps: step.goal === "Write" ? [move] : [press("Next"), move] };
    },
  });
  w.type("Mail");
  await until(() => w.open.size);
  w.click("yes");
  await until(() => w.did.length);
  await later(5);
  await w.tasks.resume("quick");
  resumed.resolve();
  await until(() => w.state("Mail") === "paused");
  assert.deepEqual(w.whats(), ["Send", "Next"]);
  assert.equal(w.questions.length, 1);
});

test("CTL-16 which words are a clear “do it again”", () => {
  for (const yes of [
    "Do it again!",
    "Yes please, send it again now",
    "try that again",
  ])
    assert.ok(isWish(yes), yes);
  for (const no of [
    "Don’t do it again",
    "Be careful not to send it again",
    "Did you send it again?",
    "It didn’t arrive, send it again",
    "again",
  ])
    assert.ok(!isWish(no), no);
});

test("CTL-16 “send it again” is about one step, not about the payment too", async () => {
  let round = 0;
  const w = world({
    asks: () => false,
    controls: [button(1, "Buy")],
    think: (role, { step, replan, checklist }) => {
      if (replan || !checklist.length) {
        const n = ++round;
        const more = [planned("2", ["1"], { goal: `Mail ${n}` }), planned("3")];
        return { plan: [planned("1", [], { goal: `Order ${n}` }), ...more] };
      }
      if (step.goal.startsWith("Order"))
        return { steps: [press("Buy", { effect: "pay" })] };
      return step.goal.startsWith("Mail")
        ? { steps: [send("Hi")] }
        : new Promise(() => {});
    },
  });
  w.type("Go");
  await until(() => w.did.length === 2);
  await later(5);
  await w.tasks.resume("Send it again");
  await until(() => w.state("Go") === "paused");
  assert.deepEqual(w.whats(), ["Buy", "Hi"]);
  assert.match(w.states.at(-1).text, /already done: Press “Buy”/);
});

test("CTL-16 the same send in a window with a new title, after “carry on”: Isaac asks first", async () => {
  let title = "New message";
  let frameId = 0;
  const w = world({
    asks: () => false,
    think: (role, { corrections, done }) =>
      done.length && !corrections.length && title === "New message"
        ? new Promise(() => {})
        : { steps: [send("Hi")] },
  });
  const capture = w.eyes.capture;
  w.eyes.capture = async (...args) => ({
    ...(await capture(...args)),
    frameId: ++frameId,
    window: title,
  });
  w.type("Go");
  await until(() => w.did.length);
  await later(5);
  await w.tasks.stop();
  title = "Inbox (3)";
  await later(2);
  await w.tasks.resume();
  await until(() => w.state("Go") === "paused");
  assert.equal(w.did.length, 1);
  assert.match(w.states.at(-1).text, /something like this: Send Hi/);
});

test("CTL-16 a send whose check said no isn’t tried again in other words without a question", async () => {
  const w = world({
    asks: () => false,
    checks: () => false,
    think: (role, { step, replan, checklist, corrections }) => {
      if (replan || !checklist.length)
        return {
          plan: [
            planned("1", [], { goal: "Message Bo", expect: "It is sent" }),
            planned("2"),
          ],
        };
      return step.goal === "Goal 2"
        ? new Promise(() => {})
        : { steps: [send(corrections.length ? "Hi!" : "Hi")] };
    },
  });
  w.type("Go");
  await until(() => w.task("Go")?.steps[0]?.status === "failed");
  await w.tasks.resume("be quick");
  await until(() => w.state("Go") === "paused");
  assert.deepEqual(w.whats(), ["Hi"]);
});

test("CTL-15 a crash while “carry on” waits for the old send: the note still names it", async () => {
  const think = () => ({ steps: [send("Hi")] });
  const asks = () => false;
  const w = world({ asks, think, perform: () => new Promise(() => {}) });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.stop();
  await later(2);
  await w.tasks.resume();
  await later(5);
  const notes = JSON.parse(JSON.stringify(w.notes.at(-1)));
  assert.match(notes[0].aboutTo, /^send: Hi/);
  const v = world({ asks, think, store: { read: async () => notes } });
  await until(() => v.tasks.list().length);
  await v.speak("carry on");
  await until(() => v.state("Go") === "failed");
  assert.equal(v.did.length, 0);
});

test("CTL-16 the gate’s word for a step counts, whatever effect the model named", async () => {
  const w = world({
    controls: [button(1, "Submit")],
    asks: (p) => p.step.words === "Submit",
    perform: () => later(10).then(() => ({ status: "unsure", message: "" })),
    think: (role, { step, replan, checklist }) => {
      if (replan) return { plan: [planned("1", [], { goal: "Mail it" })] };
      if (!checklist.length)
        return { plan: [planned("1", [], { goal: "Write" })] };
      return step.goal === "Write"
        ? { steps: [press("Submit", { effect: "accept" })] }
        : { steps: [send("Hi")] };
    },
  });
  w.type("Go");
  await until(() => w.open.size);
  w.click("yes");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await until(() => ["paused", "failed"].includes(w.state("Go")));
  assert.deepEqual(w.whats(), ["Submit"]);
});

test("CTL-16 an unsure send without a step of the list may have been any of them", async () => {
  let sent = false;
  const w = world({
    asks: () => false,
    perform: (p) =>
      p.step.action === "send"
        ? later(15).then(() => ({ status: "unsure", message: "" }))
        : {},
    think: (role, { step, checklist, corrections }) => {
      if (!checklist.length)
        return {
          plan: [planned("1"), planned("2", ["1"], { goal: "Message Bo" })],
        };
      if (!step) {
        const isFirst = !!corrections.length && !sent;
        sent ||= isFirst;
        return isFirst ? { steps: [send("Hi")] } : { text: "" };
      }
      if (step.goal === "Message Bo") return { steps: [send("Hi!")] };
      return corrections.length
        ? { steps: [press("Next")] }
        : new Promise(() => {});
    },
  });
  w.type("Go");
  await until(() => w.task("Go")?.steps[0]?.status === "doing");
  await w.tasks.resume("be quick");
  await until(() => w.did.length);
  await w.tasks.pause();
  await w.tasks.resume();
  await until(() => w.state("Go") === "failed");
  assert.deepEqual(w.whats(), ["Hi", "Next"]);
});

test("CTL-16 one “do it again” lets one send pass, not the next one too", async () => {
  const w = world({
    asks: () => false,
    sorts: { "be quick": correct },
    checks: () => false,
    think: (role, { corrections, done }) => {
      const mark = corrections.length ? "!" : "";
      const todo = ["Hi Priya", "Hi Bo"].find(
        (t) => !done.some((d) => d.startsWith(`send: ${t}${mark} in`)),
      );
      return todo ? { steps: [send(todo + mark)] } : new Promise(() => {});
    },
  });
  w.type("Go");
  await until(() => w.did.length === 2);
  await w.type("be quick");
  await until(() => w.state("Go") === "paused");
  await later(2);
  await w.type("do it again");
  await until(() => w.did.length === 3);
  await until(() => w.state("Go") === "paused");
  assert.deepEqual(w.whats(), ["Hi Priya", "Hi Bo", "Hi Priya!"]);
  assert.match(w.states.at(-1).text, /something like this: Send Hi Bo!/);
});

test("CTL-16 the same in other words under a goal nobody has seen: Isaac asks first", async () => {
  const w = world({
    asks: () => false,
    think: (role, { step, replan, checklist }) => {
      const goal = replan ? "Message Priya" : "Write to Priya";
      if (replan || !checklist.length)
        return { plan: [planned("1", [], { goal }), planned("2")] };
      if (step.goal === "Goal 2") return new Promise(() => {});
      return { steps: [send(step.goal === goal ? "Hello" : "Hello!")] };
    },
  });
  w.type("Mail");
  await until(() => w.task("Mail")?.steps[0]?.status === "done");
  await w.tasks.resume("be quick");
  await until(() => w.state("Mail") === "paused");
  assert.deepEqual(w.whats(), ["Hello"]);
});

test("CTL-16 what stood on the list beside it from the start needs no question", async () => {
  const w = world({
    asks: () => false,
    think: (role, { step, replan, checklist, corrections }) => {
      if (replan || !checklist.length)
        return { plan: [planned("1"), planned("2")].slice(replan ? 1 : 0) };
      if (step.goal === "Goal 2" && !corrections.length)
        return new Promise(() => {});
      return { steps: [send(step.goal)] };
    },
  });
  w.type("Go");
  await until(() => w.task("Go")?.steps[1]?.status === "doing");
  await w.tasks.resume("be quick");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Goal 1", "Goal 2"]);
});

for (const effect of ["pay", "accept"])
  test(`CTL-16 the same press once more in one run asks first (${effect})`, async () => {
    let n = 0;
    const buy = press("Buy", { effect });
    const w = world({
      asks: () => false,
      controls: [button(1, "Buy"), button(2, "Next")],
      think: () => ({ steps: [[buy, press("Next"), buy][Math.min(n++, 2)]] }),
    });
    w.type("Go");
    await until(() => w.state("Go") === "paused");
    assert.deepEqual(w.whats(), ["Buy", "Next"]);
    assert.match(w.states.at(-1).text, /already done: Press “Buy”/);
  });

test("CTL-16 a failed step and its new name in the next plan are one thing", async () => {
  const name = (n) => ["Write to Priya", "Message Priya", "Write to Priya"][n];
  const w = world({
    asks: () => false,
    think: (role, { step, replan, checklist, corrections: { length } }) => {
      if (replan || !checklist.length)
        return {
          plan: [planned("1", [], { goal: name(length) }), planned("2")],
        };
      if (step.goal === "Goal 2") return new Promise(() => {});
      return length
        ? { steps: [send("Hello")] }
        : { handOver: "unsure", text: "It is locked" };
    },
  });
  const statuses = () => (w.task("Mail")?.steps ?? []).map((s) => s.status);
  w.type("Mail");
  await until(() => statuses()[0] === "failed");
  await w.tasks.resume("try it");
  await until(() => statuses()[1] === "done"); // beside the failed one
  await w.tasks.resume("be quick");
  await until(() => w.state("Mail") === "paused");
  assert.deepEqual(w.whats(), ["Hello"]);
});

test("CTL-19 the same steps that bring nothing end the task instead of going round", async () => {
  for (const steps of [
    () => [press("Next")],
    (n) => [press(n % 2 ? "Next" : "Back")], // two steps in turn
  ]) {
    let rounds = 0;
    const w = world({ think: () => ({ steps: steps(rounds++) }) });
    await w.tasks.offer(final("press it"));
    await until(() => w.task("press it")?.state === "failed");
    assert.ok(rounds <= 12, rounds);
    assert.match(w.said(), /I did this 3 times and nothing changed/);
  }
});

test("CTL-19 plans that nobody carries out end too", async () => {
  let plans = 0;
  const w = world({
    think: () => (plans++, { plan: [planned(`a${plans}`)] }),
  });
  await w.tasks.offer(final("press it"));
  await until(() => w.task("press it")?.state === "failed");
  assert.ok(plans < 12, plans);
});

test("SHW-2 words beside steps aren’t shown, and the answer is", async () => {
  let round = 0;
  const w = world({
    think: () =>
      round++
        ? {
            steps: [
              { action: "done", text: "It is 20 degrees", effect: "none" },
            ],
          }
        : { text: "I press Next now", steps: [press("Next")] },
  });
  await w.tasks.offer(final("how warm is it"));
  await until(() => w.task("how warm is it")?.state === "done");
  assert.equal(w.said(), "It is 20 degrees");
});

test("CTL-16 words that come while Isaac asks before sending don’t send it twice", async () => {
  let round = 0;
  const w = world({
    think: () => ({ steps: [send("Hello" + "!".repeat(round++))] }),
  });
  w.type("greet Priya");
  await until(() => w.open.size);
  await w.speak("and then lunch"); // nobody can sort it
  w.click("yes");
  await until(() => w.did.length === 1);
  await until(() => /done|already/.test(w.states.at(-1)?.text ?? ""));
  await later(20);
  assert.equal(w.did.length, 1);
});

test("CTL-16 a drag to another place is another step, one to the same place isn’t", async () => {
  const to = (x2) => ({
    ...press("Next"),
    action: "drag",
    effect: "move",
    x2,
    y2: 50,
  });
  const goals = [to(200), to(300), to(300)];
  const w = world({
    think: () => (goals.length ? { steps: [goals.shift()] } : { text: "Done" }),
    asks: () => false,
  });
  w.type("Move it");
  await until(() => ["done", "paused"].includes(w.state("Move it")));
  assert.equal(w.did.length, 2);
});
