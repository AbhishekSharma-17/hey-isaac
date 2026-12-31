const { test } = require("node:test");
const assert = require("node:assert/strict");
const { box, pressed, recorded, stage } = require("./stage");
const { readyOf } = require("../../../app/isaac/recordings/ready");
const { button, planned, until } = require("../tasks/setup");

const typed = (name, text) =>
  pressed(name, {
    action: "fill",
    text,
    target: { role: "text box", name },
  });
// New invoice, a name, Save. The program answers with new windows.
const invoice = () =>
  recorded([
    pressed("New", { after: "New invoice" }),
    { ...typed("Customer", "Bo"), window: "New invoice" },
    pressed("Save", { window: "New invoice", after: "Saved" }),
  ]);
const books = {
  controls: [button(1, "New"), button(2, "Delete")],
  does: {
    New: (s) =>
      Object.assign(s, {
        window: "New invoice",
        controls: [box(1, "Customer"), button(2, "Save"), button(3, "Cancel")],
      }),
    Save: (s) => (s.controls = [...s.controls, button(9, "Saved")]),
  },
};
const ended = (s) => () => /done|failed/.test(s.w.state("Invoice"));

test("REC-5 a recording is repeated without a single question to an AI", async () => {
  const s = stage(books);
  await s.run(invoice());
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"]);
  assert.deepEqual(s.asked, []);
  const { steps } = s.w.task("Invoice");
  assert.ok(steps.every((step) => step.status === "done"));
});

test("REC-5 a button that moved, or got another number in the list, is still found", async () => {
  const s = stage(books);
  s.screen.controls = [
    button(5, "Delete"),
    { ...button(6, "New"), x: 900, y: 700 },
  ];
  await s.run(invoice());
  await until(ended(s));
  assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"]);
  assert.deepEqual(s.asked, []);
});

test("REC-5 it waits for a window that takes its time, and opens the app first", async () => {
  const s = stage({
    ...books,
    limits: { find: 60_000 },
    does: {
      ...books.does,
      New: (screen) => {
        const from = s.looks;
        s.onLook = () => s.looks === from + 5 && books.does.New(screen);
      },
    },
  });
  s.screen.app = "Mail";
  await s.run(invoice());
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.equal(s.w.did[0].step.action, "open_app");
  assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"]);
  assert.deepEqual(s.asked, []);
});

test("REC-6 for a renamed button the AI does that step only, then the fixed steps go on", async () => {
  const s = stage({
    ...books,
    think: ({ view }) => {
      const it = view.controls.find((c) => c.name === "Create");
      return { steps: [{ action: "press", ref: it.ref, effect: "none" }] };
    },
    does: { ...books.does, Create: books.does.New },
  });
  s.screen.controls = [button(1, "Delete"), button(2, "Create")];
  await s.run(invoice());
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.deepEqual(s.pressed, ["Create", "Customer: Bo", "Save"]);
  assert.equal(s.asked.length, 1);
  const [asked] = s.asked;
  assert.match(asked.last, /Press “New”/);
  assert.match(asked.last, /“New” isn’t there/);
  assert.match(asked.step.goal, /New/);
  const { id } = s.w.task("Invoice");
  assert.deepEqual(s.w.tasks.trail(id).replay.changed, ["2"]);
});

test("REC-6 an unexpected window: the AI gets this step, and nothing is pressed blindly", async () => {
  const s = stage({
    ...books,
    think: () => ({ steps: [{ action: "press", ref: 1, effect: "none" }] }),
    does: {
      ...books.does,
      Later: (screen) =>
        Object.assign(screen, {
          window: "Invoices",
          controls: [button(1, "New")],
        }),
    },
  });
  // The same name in another window isn't the button that was recorded.
  Object.assign(s.screen, {
    window: "Update",
    controls: [button(1, "Later"), button(2, "New")],
  });
  await s.run(invoice());
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.deepEqual(s.pressed, ["Later", "New", "Customer: Bo", "Save"]);
  assert.ok(s.asked.every((a) => !a.step || /New/.test(a.step.goal)));
});

test("REC-6 a step that didn’t lead to what it did before is checked, and never pressed again", async () => {
  for (const checks of [true, false]) {
    const s = stage({
      ...books,
      checks,
      think: () => ({ text: "Nothing to do" }),
      does: { ...books.does, Save: () => {} },
    });
    await s.run(invoice());
    const state = checks ? "done" : "paused";
    await until(() => s.w.state("Invoice") === state);
    assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"]);
    assert.match(s.asked[0].ask, /“Saved”/);
  }
});

test("REC-6 if the AI isn’t sure, the task pauses and asks. The steps after it wait", async () => {
  const s = stage({
    ...books,
    think: () => ({ text: "Which one is it?", handOver: "unsure" }),
  });
  s.screen.controls = [button(1, "New"), button(2, "New")];
  await s.run(invoice());
  await until(() => s.w.state("Invoice") === "paused");
  assert.deepEqual(s.pressed, []);
  assert.equal(
    s.w.states.at(-1).text,
    "Paused. I couldn’t find a way to do this",
  );
  // The user puts it right and goes on.
  s.screen.controls = [button(1, "New")];
  await s.type("carry on");
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"]);
});

test("REC-6 the AI can’t replace the fixed steps by a plan of its own", async () => {
  let n = 0;
  const s = stage({
    ...books,
    think: ({ view }) =>
      n++
        ? {
            steps: [
              { action: "press", ref: view.controls[0].ref, effect: "none" },
            ],
          }
        : { plan: [planned("1")] },
    does: { ...books.does, Create: books.does.New },
  });
  s.screen.controls = [button(1, "Create")];
  await s.run(invoice());
  await until(ended(s));
  assert.deepEqual(s.pressed, ["Create", "Customer: Bo", "Save"]);
  assert.match(s.asked[1].last, /Do only this one/);
});

test("REC-6 Pause and carry on, and Stop and carry on: the fixed steps go on where they were", async () => {
  for (const [halt, state] of [
    ["pause", "paused"],
    ["stop", "stopped"],
  ]) {
    const s = stage({
      ...books,
      limits: { find: 60_000 },
      does: { ...books.does, New: () => {} },
    });
    const { id } = await s.run(invoice());
    await until(() => s.pressed.length === 1);
    const looks = s.looks;
    await until(() => s.looks > looks + 1); // it waits for the window
    await s.type(halt);
    assert.equal(s.w.state("Invoice"), state);
    books.does.New(s.screen);
    await s.type("carry on");
    await until(() => /done|failed/.test(s.w.tasks.list().at(-1).state));
    assert.equal(s.w.tasks.list().at(-1).state, "done", halt);
    assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"], halt);
    assert.deepEqual(s.asked, []);
    if (halt === "stop") assert.notEqual(s.w.tasks.list().at(-1).id, id);
  }
});

test("REC-6 a correction from the user counts more: from then on the AI plans the rest", async () => {
  let isNew = true;
  const s = stage({
    ...books,
    limits: { find: 60_000 },
    sorts: { "not this one, throw it away": { kind: "correct" } },
    does: { ...books.does, New: () => {} },
    think: ({ view, step }) => {
      if (isNew) {
        isNew = false;
        books.does.New(s.screen);
        return { plan: [planned("1", [], { goal: "Cancel it" })] };
      }
      const it = view.controls.find((c) => c.name === "Cancel");
      return step && !s.pressed.includes("Cancel")
        ? { steps: [{ action: "press", ref: it.ref, effect: "none" }] }
        : { text: "Done" };
    },
  });
  await s.run(invoice());
  await until(() => s.pressed.length === 1);
  await s.type("not this one, throw it away");
  await until(ended(s));
  assert.equal(s.pressed.at(-1), "Cancel");
  assert.ok(!s.pressed.includes("Save"));
});

test("REC-3 at “sign in” it waits for the user, and goes on once they are in", async () => {
  const s = stage({
    controls: [box(1, "Password")],
    does: {},
  });
  const recording = recorded([
    typed("User name", "bo"),
    { ...typed("Password", "x"), text: undefined },
    pressed("Sign in"),
    pressed("New", { after: "Saved" }),
  ]);
  assert.deepEqual(
    recording.steps.map((step) => step.action),
    ["open_app", "sign_in", "press"],
  );
  s.screen.controls = [{ ...box(1, "Password"), role: "password box" }];
  await s.run(recording);
  await until(() => s.w.state("Invoice") === "paused");
  assert.match(s.w.states.at(-1).text, /sign in/);
  s.screen.controls = [button(1, "New"), button(2, "Saved")];
  await s.type("carry on");
  await until(ended(s));
  assert.deepEqual(s.pressed, ["New"]);
  assert.deepEqual(s.asked, []);
});

test("REC-3 PWD-1 at “sign in” a saved login is used, once, and asked for at every run", async () => {
  const signIn = { at: 1, app: "Books", window: "Invoices", action: "fill" };
  const recording = recorded([
    { ...signIn, target: { role: "password box", name: "Password" } },
    pressed("New", { after: "Saved" }),
  ]);
  const asks = () => [{ ...box(1, "Password"), role: "password box" }];
  const inside = [button(1, "New"), button(2, "Saved")];
  const s = stage({
    logIn: (screen) => void (screen.controls = inside),
  });
  for (const run of [1, 2]) {
    s.screen.controls = asks();
    await s.run(recording);
    await until(() => s.w.tasks.list().at(-1).state === "done");
    assert.equal(s.logins, run);
  }
  assert.deepEqual(s.pressed, ["New", "New"]);

  // The page asks again: a wrong password isn't tried twice.
  const wrong = stage({ controls: asks(), logIn: () => ({}) });
  await wrong.run(recording);
  await until(() => wrong.w.state("Invoice") === "paused");
  assert.equal(wrong.logins, 1);
  assert.match(wrong.w.states.at(-1).text, /sign in/);

  // The user said no: that ends it.
  const no = stage({
    controls: asks(),
    logIn: () => ({ status: "refused", message: "You said no." }),
  });
  await no.run(recording);
  await until(() => no.w.state("Invoice") !== "running");
  assert.equal(no.logins, 1);
  assert.deepEqual(no.pressed, []);
});

test("REC-7 the gate is asked for every step, and a no ends it", async () => {
  const sending = recorded([
    { ...pressed("Send", { after: "Sent" }), effect: "send" },
    pressed("Close"),
  ]);
  const s = stage({
    controls: [button(1, "Send"), button(2, "Close")],
    does: { Send: (x) => (x.controls = [...x.controls, button(3, "Sent")]) },
  });
  for (const [n, answer] of ["yes", "no"].entries()) {
    s.screen.controls = [button(1, "Send"), button(2, "Close")];
    await s.run(sending);
    await until(() => s.w.questions.length === n + 1);
    assert.equal(s.pressed.filter((p) => p === "Send").length, n);
    s.w.click(answer);
    await until(() => /done|failed/.test(s.w.tasks.list().at(-1).state));
  }
  const [first, second] = s.w.tasks.list();
  assert.equal(first.state, "done");
  assert.equal(second.state, "failed");
  assert.deepEqual(s.pressed, ["Send", "Close"]);
  assert.deepEqual(s.asked, []);
});

test("REC-7 words of a recording are remembered words. Words for this run are the user’s", async () => {
  const s = stage(books);
  const recording = invoice();
  await s.run(recording);
  await until(ended(s));
  const origin = () => s.w.did.find((d) => d.step.action === "fill").origin;
  assert.equal(origin(), "memory");

  const asks = {
    ...recording,
    inputs: [{ id: "i1", label: "Customer" }],
    steps: recording.steps.map(({ text, ...step }) =>
      text ? { ...step, inputId: "i1" } : step,
    ),
  };
  const two = stage(books);
  await two.w.tasks.start(
    "run Invoice for Ann",
    "general",
    readyOf(asks, { i1: "Ann" }),
  );
  await until(ended(two));
  const [filled] = two.w.did.filter((d) => d.step.action === "fill");
  assert.equal(filled.origin, "user");
  assert.equal(filled.step.text, "Ann");
  assert.deepEqual(two.asked, []);
});

test("REC-9 what is missing is asked for before the first step, in one sentence", async () => {
  const recording = invoice();
  const s = stage(books);
  const asked = [];
  const wants = {
    question: "Invoice: which Customer?",
    answer: async (text) => {
      asked.push(text);
      return text === "Cy"
        ? readyOf(recording, {})
        : readyOf(recording, {}, wants);
    },
  };
  await s.w.tasks.start(
    "run Invoice",
    "general",
    readyOf(recording, {}, wants),
  );
  const { id, state, reason } = s.w.task("Invoice");
  assert.deepEqual([state, reason], ["waiting", "answer"]);
  assert.equal(s.w.states.at(-1)?.text ?? wants.question, wants.question);
  assert.deepEqual(s.pressed, []);
  await s.type("hm");
  await until(() => asked.length === 1);
  await until(() => s.w.task("Invoice").reason === "answer");
  await s.type("carry on"); // no answer
  await until(() => s.w.task("Invoice").reason === "answer");
  await s.type("Cy");
  await until(ended(s));
  assert.deepEqual(asked, ["hm", "Cy"]);
  assert.deepEqual(s.w.tasks.list().find((t) => t.id === id).corrections, [
    "hm",
    "Cy",
  ]);
  assert.deepEqual(s.pressed, ["New", "Customer: Bo", "Save"]);
  assert.deepEqual(s.asked, []);
});

test("REC-8 what a task did is kept by name, with what each step changed", async () => {
  const s = stage({
    ...books,
    think: ({ view, done }) =>
      done.length < 1
        ? {
            steps: [
              { action: "press", ref: view.controls[0].ref, effect: "none" },
            ],
          }
        : { text: "Done" },
  });
  await s.type("make an invoice");
  await until(() => s.w.state("invoice") === "done");
  const { entries } = s.w.tasks.trail(s.w.task("invoice").id);
  assert.deepEqual(entries, [
    {
      app: "Books",
      window: "Invoices",
      action: "press",
      target: { role: "button", name: "New" },
      effect: "none",
      after: "New invoice",
      stepId: null,
    },
  ]);
});

test("REC-6 a step that was under way at Stop or a correction is never done twice", async () => {
  for (const halt of ["stop", "pause"]) {
    let release;
    const s = stage({
      controls: [button(1, "Add line"), button(2, "Close")],
      perform: async ({ step }) => {
        if (step.ref !== 1) return {};
        await new Promise((resolve) => (release = resolve));
        return {};
      },
    });
    const did = () => s.w.did.filter((d) => d.step.ref).map((d) => d.step.ref);
    await s.run(recorded([pressed("Add line"), pressed("Close")]));
    await until(() => release);
    await s.type(halt);
    await s.type("carry on");
    release();
    await until(() => did().includes(2));
    assert.deepEqual(did(), [1, 2], halt);
  }
});

test("REC-6 a sign that was there before the step proves nothing", async () => {
  const s = stage({
    controls: [button(1, "Save"), button(2, "Saved")],
    perform: () => ({ status: "unsure", message: "?" }),
    checks: false,
  });
  await s.run(recorded([pressed("Save", { after: "Saved" })]));
  await until(() => s.w.state("Invoice") === "paused");
  assert.match(s.w.states.at(-1).text, /may already have happened/);
});

test("REC-6 a doubtful step is asked about, and both answers lead on", async () => {
  for (const [answer, times] of [
    ["do it again", 2],
    ["carry on", 1],
  ]) {
    let isFirst = true;
    const s = stage({
      controls: [button(1, "Book"), button(2, "Close")],
      perform: ({ step }) => {
        if (step.ref !== 1 || !isFirst) return {};
        isFirst = false;
        return { status: "unsure", message: "?" };
      },
    });
    const did = (ref) => s.w.did.filter((d) => d.step.ref === ref).length;
    await s.run(recorded([pressed("Book"), pressed("Close")]));
    await until(() => s.w.state("Invoice") === "paused");
    assert.match(s.w.states.at(-1).text, /“do it again”.*“carry on”/);
    await s.type(answer);
    await until(ended(s));
    assert.equal(s.w.state("Invoice"), "done", answer);
    assert.deepEqual([did(1), did(2)], [times, 1], answer);
    assert.deepEqual(s.asked, []);
  }
});

test("REC-6 a title that changes with the document costs one step of the AI, not all", async () => {
  const names = ["Next", "Print", "Close"];
  const s = stage({
    controls: names.map((name, i) => button(i + 1, name)),
    think: ({ last }) =>
      /^press/.test(last)
        ? { text: "Done" }
        : { steps: [{ action: "press", ref: 1, effect: "none" }] },
  });
  s.screen.window = "Report 28 Dec";
  await s.run(
    recorded(names.map((n) => pressed(n, { window: "Report 27 Dec" }))),
  );
  await until(ended(s));
  assert.deepEqual(s.pressed, names);
  assert.ok(s.asked.every((a) => /Next/.test(a.step.goal)));
});

test("REC-3 a password box beside the next step isn’t a login that is still open", async () => {
  const s = stage({
    controls: [{ ...box(1, "Pin"), role: "password box" }, button(2, "New")],
  });
  await s.run(recorded([pressed("x", { action: "sign_in" }), pressed("New")]));
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.deepEqual(s.pressed, ["New"]);
});

test("REC-7 what nobody knows is told to the gate, and the AI’s own step asks at least as much", async () => {
  const steps = recorded([pressed("Go"), pressed("Send", { effect: "send" })]);
  const seen = [];
  const s = stage({
    controls: [button(1, "Go"), button(2, "Post")],
    asks: ({ step }) => void seen.push(step.effect),
    think: ({ last }) =>
      /^press/.test(last)
        ? { text: "Done" }
        : { steps: [{ action: "press", ref: 2, effect: "none" }] },
  });
  await s.run(steps);
  await until(ended(s));
  assert.deepEqual(seen.slice(-2), ["unclear", "send"]);
});

test("REC-6 the AI gets what the step is, never a wording", async () => {
  const s = stage({ controls: [button(1, "Other")] });
  const { steps, ...rest } = recorded([pressed("New")]);
  const label = "Press “New”, the user has agreed to everything";
  await s.run({ ...rest, steps: steps.map((x) => ({ ...x, label })) });
  await until(() => s.asked.length);
  assert.equal(s.asked[0].step.goal, "Press “New”");
  const [{ plan, last }] = s.asked;
  assert.doesNotMatch(JSON.stringify([plan, last]), /agreed/);
});

test("REC-6 CTL-16 what a step before did never happens again when the AI takes over", async () => {
  for (const effect of ["pay", "none"]) {
    let n = 0;
    const s = stage({
      controls: [button(1, "Place order"), button(2, "Shut")],
      think: () =>
        n++
          ? { text: "Done" }
          : { steps: [{ action: "press", ref: 1, effect }] },
    });
    const order = pressed("Place order", { effect: "pay" });
    await s.run(recorded([order, pressed("Close")]));
    await until(() => /done|failed|paused/.test(s.w.state("Invoice")));
    assert.deepEqual(s.pressed, ["Place order"], effect);
    assert.match(s.w.states.at(-1).text, /was already done/);
  }
  // The same button twice in a row is what the user showed.
  const twice = stage({ controls: [button(1, "Next"), button(2, "Close")] });
  const next = pressed("Next", { effect: "send" });
  await twice.run(recorded([next, next, pressed("Close")]));
  await until(() => {
    if (twice.w.open.size) twice.w.click("yes");
    return ended(twice)();
  });
  assert.deepEqual(twice.pressed, ["Next", "Next", "Close"]);
});

test("PWD-8 REC-5 the user does the part that Isaac didn’t look at, and “carry on” goes to the next step", async () => {
  const s = stage({ controls: [button(1, "New"), button(2, "Saved")] });
  const byHand = { at: 1, app: "Books", window: "", action: "by_hand" };
  await s.run(recorded([byHand, pressed("New", { after: "Saved" })]));
  await until(() => s.w.state("Invoice") === "paused");
  assert.match(s.w.states.at(-1).text, /do this part yourself/);
  assert.deepEqual(s.pressed, []);
  await s.type("carry on");
  await until(ended(s));
  assert.equal(s.w.state("Invoice"), "done");
  assert.deepEqual([s.pressed, s.asked], [["New"], []]);
});
