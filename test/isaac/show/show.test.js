// Show without real windows: which text goes where, and when it goes away.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { clock, pass, place, setUp, steps, task } = require("./fakes");
const { kindsOf } = require("./sources");

const words = (n) => "word ".repeat(Math.ceil(n / 5)).slice(0, n - 1) + ".";
const off = { on: false, reason: "user" };
const say = (s, look, text = "") =>
  s.show.state({ look, text, mic: off, waiting: 0 });
const tell = (s, id, text) => {
  s.show.start(id);
  s.show.append(id, text);
  s.show.end(id);
};
const point = (label) => ({ tool: "point", ref: 1, ...(label && { label }) });

test("SHW-2 an answer of up to 120 characters is in the bar, a longer one on one card", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", words(120));
  await pass(t);
  assert.equal(s.view("bar").answers[0].text, words(120));
  assert.equal(s.all("card").length, 0);
  tell(s, "b", words(121));
  await pass(t);
  assert.equal(s.view("card").text, words(121));
  assert.equal(s.all("card").length, 1);
  assert.ok(!s.view("bar").answers.some((a) => a.id === "b"));
});

test("SHW-2 an answer that grows moves from the bar to the card once and stays there", async (t) => {
  clock(t);
  const s = setUp();
  s.show.start("a");
  s.show.append("a", words(100));
  await pass(t);
  assert.equal(s.view("bar").answers.length, 1);
  s.show.append("a", words(60));
  await pass(t);
  assert.equal(s.view("bar").answers.length, 0);
  assert.equal(s.view("card").text, words(100) + words(60));
});

test("SHW-2 a list is never squeezed into the bar", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "- milk\n- bread");
  await pass(t);
  assert.equal(s.view("card").text, "- milk\n- bread");
});

test("SHW-2 Copy, Pin and × do what they say", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", `**Total** ${words(130)}`);
  await pass(t);
  const first = s.win("card");
  first.on.copy();
  await pass(t);
  assert.deepEqual(s.copied, [`Total ${words(130)}`]);
  first.on.pin();
  tell(s, "b", words(140));
  await pass(t);
  assert.equal(s.all("card").length, 2, "the pinned one stays");
  assert.equal(first.views.at(-1).pinned, true);
  s.win("card").on.close();
  await pass(t);
  assert.deepEqual(
    s.all("card").map((w) => w.views.at(-1).text),
    [`**Total** ${words(130)}`],
  );
});

test("SHW-2 a copy that fails is never called copied", async (t) => {
  clock(t);
  const s = setUp({
    clipboard: { writeText: () => Promise.reject(Error("busy")) },
  });
  tell(s, "a", words(200));
  await pass(t);
  s.win("card").on.copy();
  await pass(t);
  assert.equal(s.view("card").copied, 0);
  assert.match(s.view("bar").answers[0].notes[0], /Copy didn’t work/);
});

test("SHW-2 a new answer waits behind one that is still being written", async (t) => {
  clock(t);
  const s = setUp();
  s.show.start("a");
  s.show.append("a", words(200));
  tell(s, "b", words(210));
  await pass(t);
  assert.equal(s.all("card").length, 1);
  assert.equal(s.view("card").text, words(200));
  assert.equal(s.view("card").more, 1);
  s.win("card").on.next();
  await pass(t);
  assert.equal(s.view("card").text, words(210));
});

test("an answer has the name of its own task, not of the one that runs", async (t) => {
  clock(t);
  const s = setUp();
  s.tasks.tell("change", [
    task({ request: "Volume down" }),
    task({ id: "t2", request: "Read the report", state: "done" }),
  ]);
  s.show.start("a", "t2");
  s.show.append("a", words(200));
  s.show.end("a");
  await pass(t);
  assert.equal(s.view("card").title, "Read the report");
});

test("SHW-2 text that comes late for a closed answer brings nothing back", async (t) => {
  clock(t);
  const s = setUp();
  s.show.start("a");
  s.show.append("a", words(200));
  await pass(t);
  s.win("card").on.close();
  await pass(t);
  s.show.append("a", words(200));
  s.show.mark("a", point(), place(10, 10, 20, 20));
  s.show.end("a");
  await pass(t);
  assert.equal(s.all("card").length, 0);
  assert.equal(s.marks().length, 0);
});

test("the card has the checklist, what waits, who asked for it and the cost", async (t) => {
  clock(t);
  const s = setUp();
  const list = steps(["Find it", "done"], ["Send it", "doing"]);
  s.tasks.tell("change", [
    task({ steps: list }),
    task({ id: "t2", request: "Volume down", state: "queued", lock: "none" }),
    task({
      id: "t3",
      request: "Note",
      state: "queued",
      from: "tool",
      caller: "Claude Code",
    }),
  ]);
  say(s, "working", "Opening Mail");
  s.brains.tell("usage", {
    connection: "c",
    model: "m",
    role: "fast",
    taskId: "task-1",
    newIn: 1,
    cacheRead: 0,
    cacheWrite: 0,
    out: 1,
  });
  await pass(t, 200);
  const { steps: shown, queue, cost } = s.view("card");
  assert.deepEqual(
    shown.map((x) => x.status),
    ["done", "doing"],
  );
  assert.deepEqual(
    queue.map((q) => [q.label, q.from]),
    [
      ["Volume down", null],
      ["Note", "Claude Code"],
    ],
  );
  assert.equal(cost, "$0.03");
  assert.deepEqual(s.view("bar").count, { done: 1, total: 2 });
});

test("ASK-6 the × of the card takes off a step or a task that is there, and nothing else", async (t) => {
  clock(t);
  const s = setUp({ answers: { tasks: { edit: { ok: true }, stop: true } } });
  const all = [
    task({ steps: steps(["Find it", "done"], ["Send it", "doing"]) }),
    task({ id: "t2", request: "Volume down", state: "queued", lock: "none" }),
    task({ id: "t0", request: "Old", state: "done" }),
  ];
  s.tasks.tell("change", all);
  say(s, "working", "Opening Mail");
  await pass(t);
  s.win("bar").on.steps();
  assert.equal(s.view("card").task, "task-1");
  const { remove } = s.win("card").on;
  const told = () => s.tasks.calls.filter(([name]) => name !== "on");
  for (const wrong of [
    undefined,
    "task-1",
    {},
    { task: "nobody" },
    { task: "t0" },
    { task: "task-1", step: "s0" }, // it is done
    { task: "task-1", step: "nothing" },
    { task: "task-1", step: null },
    { task: "t2", step: "s1" },
  ])
    remove(wrong);
  await pass(t);
  assert.deepEqual(told(), []);
  remove({ task: "task-1", step: "s1", change: "Pay" });
  remove({ task: "t2", by: "tool" });
  await pass(t);
  assert.deepEqual(told(), [
    ["edit", "task-1", { remove: "s1" }],
    ["stop", "button", "t2"],
  ]);
});

test("ASK-6 a task without a checklist stands on the card in one line, and then the next one does", async (t) => {
  clock(t);
  const next = task({ id: "t2", request: "Volume down", state: "queued" });
  const stop = () => {
    s.tasks.tell("change", [
      task({ state: "stopped" }),
      { ...next, state: "running" },
    ]);
    return true;
  };
  const s = setUp({ answers: { tasks: { stop } } });
  s.tasks.tell("change", [task(), next]);
  say(s, "working", "Opening Mail");
  await pass(t);
  assert.equal(s.view("bar").others, 1);
  s.win("bar").on.steps();
  const now = () => s.view("card").steps.map((x) => x.label);
  assert.deepEqual(now(), ["Send the June report to Priya"]);
  s.win("card").on.remove({ task: "task-1" });
  await pass(t);
  assert.deepEqual(now(), ["Volume down"]);
  // An answer to the same request says it already, one to another doesn't.
  tell(s, "a", words(300));
  await pass(t);
  assert.equal(s.view("card").title, "Volume down");
  assert.equal(s.view("card").now, null);
  s.tasks.tell("change", [
    { ...next, id: "t3", request: "Go", state: "running" },
  ]);
  await pass(t);
  assert.equal(s.all("card").length, 0, "the answer was to something else");
});

test("SHW-8 the keyboard is taken only when the user asked for it", async (t) => {
  clock(t);
  const s = setUp();
  s.ear.tell("Call", { action: "open", phase: "once", source: "wake" });
  say(s, "working", "Opening Mail");
  tell(s, "a", words(300));
  s.tasks.tell("change", [task({ state: "waiting", reason: "answer" })]);
  say(s, "asking", "Which one?");
  await pass(t);
  assert.ok(s.opened.every((w) => w.hasKeyboard === 0));
});

test("SHW-8 no window of Show can approve: what a page may tell is a fixed list without it", async () => {
  const kinds = kindsOf();
  assert.equal(kinds.marks.tells.length, 0);
  const all = Object.values(kinds).flatMap((k) => k.tells);
  assert.ok(all.length > 10);
  for (const name of all)
    assert.doesNotMatch(name, /allow|approve|yes|perform/);
  const s = setUp();
  tell(s, "a", words(300));
  assert.ok(!s.gate.calls.some(([name]) => name !== "on"));
});

test("SHW-8 a question about an action clears the marks, so nothing lies over it", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "Here.");
  s.show.mark("a", point(), place(10, 10, 20, 20));
  assert.equal(s.marks().length, 1);
  s.gate.tell("ask", {
    askId: "q",
    kind: "send",
    app: "Mail",
    target: "Priya",
    content: "Hi",
    receipt: [],
    answers: "click",
    shownAt: 1,
    expiresAt: 2,
  });
  assert.equal(s.marks().length, 0);
});
test("SHW-7 the marks of an answer go when it is closed, and only those", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "Here.");
  tell(s, "b", "And here.");
  s.show.mark("a", point("A"), place(10, 10, 20, 20));
  s.show.mark("b", point("B"), place(60, 10, 20, 20));
  await pass(t);
  s.win("bar").on.close("a");
  assert.deepEqual(
    s.marks().map((m) => m.label),
    ["B"],
  );
  s.show.clear("b");
  assert.equal(s.marks().length, 0);
});

test("SHW-7 the marks go when a display changes, but not when only the Dock moves", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "Here.");
  s.show.mark("a", point(), place(10, 10, 20, 20));
  s.screen.emit("display-metrics-changed", {}, s.screen.displays[0], [
    "workArea",
  ]);
  assert.equal(s.marks().length, 1);
  s.screen.emit("display-metrics-changed", {}, s.screen.displays[0], [
    "scaleFactor",
  ]);
  assert.equal(s.marks().length, 0);
});

test("SET-4 the theme and the mode are worn at the start and when they change", async (t) => {
  clock(t);
  const settings = { theme: "blue", mode: "dark" };
  const s = setUp({ settings });
  assert.deepEqual(s.worn, [["blue", "dark"]]);
  settings.theme = "ember";
  s.personal.tell("change", "theme", "ember");
  assert.deepEqual(s.worn.at(-1), ["ember", "dark"]);
});

test("the finished steps stay for a while, unfinished ones until they are closed", async (t) => {
  clock(t);
  const s = setUp();
  const run = (id, last) => {
    const list = steps(["One", "done"], ["Two", last]);
    s.tasks.tell("change", [task({ id, steps: list })]);
    say(s, "working", "Two");
    t.mock.timers.tick(100);
    s.win("bar").on.steps();
    s.tasks.tell("change", [task({ id, steps: list, state: "done" })]);
  };
  run("t1", "done");
  await pass(t, 20_000);
  assert.equal(s.view("card").steps.length, 2);
  await pass(t, 12_000);
  assert.equal(s.all("card").length, 0);
  run("t2", "failed");
  await pass(t, 60_000);
  assert.equal(s.view("card").steps[1].status, "failed");
  s.win("card").on.close();
  await pass(t);
  assert.equal(s.all("card").length, 0);
});

test("SHW-2 the parts of the work stand on the card by themselves, until it is closed", async (t) => {
  clock(t);
  const s = setUp();
  const list = [
    { label: "Open WhatsApp", status: "done" },
    { label: "Find the chat", status: "doing" },
  ];
  s.tasks.tell("change", [task({ list, newest: "Write to Piju" })]);
  say(s, "working", "Opening WhatsApp");
  await pass(t);
  const { title, steps: shown } = s.view("card");
  assert.equal(title, "Write to Piju");
  assert.deepEqual(shown, list);
  s.win("card").on.close();
  await pass(t);
  assert.equal(s.all("card").length, 0);
  s.tasks.tell("change", [task({ list: list.toReversed() })]);
  await pass(t);
  assert.equal(s.all("card").length, 0, "it doesn't come back by itself");
  s.tasks.tell("change", [task({ id: "t2", list })]);
  await pass(t);
  assert.equal(s.view("card").steps.length, 2);
});

test("SHW-2 once the user moves on, the old answer is gone, and a pinned one stays", async (t) => {
  clock(t);
  const s = setUp();
  const old = task({ id: "old", state: "done" });
  const answers = async () => {
    await pass(t);
    return s.all("card").map((c) => c.views.at(-1).text);
  };
  tell(s, "a", words(200));
  s.tasks.tell("change", [old]);
  assert.deepEqual(await answers(), [words(200)]);
  s.tasks.tell("change", [old, task({ id: "tool", from: "tool" })]);
  assert.deepEqual(await answers(), [words(200)], "a program is no reason");
  s.tasks.tell("change", [old, task({ id: "new" })]);
  assert.deepEqual(await answers(), []);
  tell(s, "b", words(210));
  await pass(t);
  s.win("card").on.pin();
  s.tasks.tell("change", [old, task({ id: "new", newest: "In red" })]);
  assert.deepEqual(await answers(), [words(210)]);
});

test("ASK-1 Isaac's question goes away with its answer", async (t) => {
  clock(t);
  const s = setUp();
  s.tasks.tell("change", [task({ state: "waiting", reason: "answer" })]);
  tell(s, "q", "Which profile?");
  await pass(t);
  assert.equal(s.view("bar").answers.length, 1);
  s.tasks.tell("change", [task({ newest: "Babita" })]);
  await pass(t);
  assert.equal(s.view("bar").answers.length, 0);
});

test("a change made while it paints is painted too", async (t) => {
  clock(t);
  const s = setUp();
  s.show.start("a");
  for (let i = 0; i < 200; i++) s.show.append("a", `${i} `);
  await pass(t, 100);
  assert.match(s.view("card").text, /199 $/);
});

test("SHW-2 the newest answer takes the card, and the one that waited is one press away", async (t) => {
  clock(t);
  const s = setUp();
  s.show.start("a");
  s.show.append("a", words(200));
  tell(s, "b", words(210));
  s.show.end("a");
  await pass(t, 6000);
  tell(s, "c", words(220));
  await pass(t);
  assert.equal(s.view("card").text, words(220));
  assert.equal(s.view("card").more, 1);
  s.win("card").on.next();
  await pass(t);
  assert.equal(s.view("card").text, words(210));
  // It ended long ago, but it is on the card only since a moment.
  tell(s, "d", words(230));
  await pass(t);
  assert.equal(s.view("card").text, words(210));
});

test("SHW-2 a short answer goes away also after the pointer was on it", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "Done.");
  await pass(t);
  s.win("bar").on.hover(true);
  await pass(t, 40_000);
  assert.ok(s.win("bar").isShown);
  s.win("bar").on.hover(false);
  await pass(t);
  assert.ok(!s.win("bar").isShown);
});

test("clear() takes the steps of a failed task away too", async (t) => {
  clock(t);
  const s = setUp();
  const list = steps(["One", "done"], ["Two", "failed"]);
  s.tasks.tell("change", [task({ steps: list })]);
  say(s, "working", "Two");
  await pass(t);
  s.win("bar").on.steps();
  s.tasks.tell("change", [task({ steps: list, state: "failed" })]);
  await pass(t, 40_000);
  assert.equal(s.all("card").length, 1);
  s.show.clear();
  await pass(t);
  assert.equal(s.all("card").length, 0);
});

test("SET-5 F6 reaches every card, the open one first, and then the bar", async (t) => {
  clock(t);
  const s = setUp();
  say(s, "listening");
  tell(s, "a", words(200));
  await pass(t);
  s.win("card").on.pin();
  tell(s, "b", words(210));
  await pass(t);
  const [pinned, open] = s.all("card");
  const bar = s.win("bar");
  const keyboard = () => [bar, open, pinned].map((w) => w.hasKeyboard);
  bar.on.card();
  assert.deepEqual(keyboard(), [0, 1, 0]);
  open.on.bar();
  assert.deepEqual(keyboard(), [0, 1, 1]);
  pinned.on.bar();
  assert.deepEqual(keyboard(), [1, 1, 1]);
});

test("SET-5 F6 goes to an open question first, and while sharing the shortcut does", async (t) => {
  clock(t);
  let went = 0;
  const s = setUp({ toQuestion: () => !!++went });
  say(s, "listening");
  tell(s, "a", words(200));
  await pass(t);
  const card = s.win("card");
  const press = () =>
    s.ear.tell("Call", { action: "open", phase: "down", source: "key" });
  s.win("bar").on.card();
  assert.deepEqual([went, card.hasKeyboard], [0, 1], "there is no question");
  const askId = "ask-1";
  s.gate.tell("ask", {
    askId,
    kind: "send",
    app: "Mail",
    target: "Send",
    content: "Hello",
    receipt: [],
    answers: "click",
    shownAt: 1,
    expiresAt: 60_001,
  });
  s.win("bar").on.card();
  assert.deepEqual([went, card.hasKeyboard], [1, 1]);
  press();
  assert.equal(went, 1, "the shortcut opens the bar, as always");
  s.show.quiet(true);
  press();
  assert.equal(went, 2);
  s.gate.tell("closed", askId, {
    askId,
    answer: "no",
    by: "click",
    startedAt: 1,
    endedAt: 1,
  });
  press();
  assert.equal(went, 2);
});

test("REC-8 a short answer in the bar offers the steps of its task as well", async (t) => {
  clock(t);
  const s = setUp({ answers: { recordings: { keeps: true } } });
  s.tasks.tell("change", [task()]);
  s.show.start("a", "task-1");
  s.show.append("a", "It is done.");
  s.show.end("a");
  await pass(t);
  assert.equal(s.view("bar").answers[0].keeps, false, "not while it works");
  s.tasks.tell("change", [task({ state: "done" })]);
  await pass(t);
  assert.equal(s.view("bar").answers[0].keeps, true);
  s.win("bar").on.keep();
  await pass(t);
  assert.deepEqual(s.recordings.calls.at(-1), ["keep", "task-1"]);
  assert.equal(s.view("bar").answers[0].keeps, false);
});

test("REC-8 the card of a finished task offers its steps quietly, and a click only opens their page", async (t) => {
  clock(t);
  const s = setUp({
    answers: { recordings: { keeps: (id) => id === "task-1" } },
  });
  const listed = steps(["Open Mail", "done"], ["Write it", "done"]);
  s.tasks.tell("change", [task({ steps: listed })]);
  say(s, "working", "Write it");
  await pass(t);
  s.win("bar").on.steps();
  assert.equal(s.view("card").keeps, false, "not while it works");
  s.tasks.tell("change", [task({ steps: listed, state: "done" })]);
  await pass(t);
  assert.equal(s.view("card").keeps, true);
  assert.ok(!s.recordings.calls.some(([name]) => name === "keep"));
  s.win("card").on.keep();
  await pass(t);
  assert.deepEqual(
    s.recordings.calls.filter(([name]) => name === "keep"),
    [["keep", "task-1"]],
  );
  assert.equal(s.view("card").keeps, false);
});
