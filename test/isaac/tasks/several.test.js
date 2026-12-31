// CTL-12, 13, 18: several tasks, and results for the next one.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, endless, press, later, until } = require("./setup");

const find = (text = "x") => ({ action: "find_files", text, effect: "none" });

const sorts = (says) => ({ kind: "queue", place: says.split(" ")[0] });
const running = (w) =>
  w.tasks
    .list()
    .filter((t) => t.state === "running")
    .map((t) => t.request);

test("CTL-12 one task on the screen, three jobs beside it, one of them in the browser", async () => {
  let n = 0;
  const w = world({
    think: (role, { request }) => ({
      steps: [
        request.startsWith("none") ? find(`${++n}`) : press(`Next ${++n}`),
      ],
    }),
    sorts,
  });
  w.type("Go");
  await until(() => w.did.length);
  for (const text of [
    "screen 1",
    "browser 1",
    "browser 2",
    "none 1",
    "none 2",
    "none 3",
  ])
    await w.type(text);
  await later(10);
  assert.deepEqual(running(w), ["Go", "browser 1", "none 1", "none 2"]);
  await w.tasks.stop("list", w.task("browser 1").id);
  assert.deepEqual(running(w), ["Go", "browser 2", "none 1", "none 2"]);
  await w.tasks.stop("list", w.task("none 1").id);
  assert.deepEqual(running(w), ["Go", "browser 2", "none 2", "none 3"]);
  const inBrowser = w.task("browser 2").id;
  await until(() => w.did.some((d) => d.taskId === inBrowser));
  for (const d of w.did)
    assert.equal(
      d.where,
      /browser/.test(w.tasks.list().find((t) => t.id === d.taskId)?.request)
        ? "browser"
        : undefined,
    );
});

test("CTL-3 why a job paused is gone from the bar once that job was removed, also while another task waits for a yes", async () => {
  const w = world({
    think: (role, { request }) => {
      if (request.startsWith("none"))
        throw Object.assign(Error("No key."), { code: "no_key" });
      return { steps: [press("Send")] };
    },
    sorts,
    asks: () => true,
  });
  w.type("Go");
  await until(() => w.open.size);
  await w.type("none 1");
  await until(() => w.state("none 1") === "paused");
  assert.match(w.states.at(-1).text, /No key/);
  await w.tasks.stop("list", w.task("none 1").id);
  await later(2);
  assert.doesNotMatch(w.states.at(-1).text, /No key/);
});

test("CTL-12 two tasks never act on the screen at the same time, also around a change", async () => {
  const w = world({
    think: endless(),
    sorts: { "Now this": { kind: "first", place: "screen" } },
  });
  let inside = 0;
  let most = 0;
  const { perform } = w.gate;
  w.gate.perform = async (p) => {
    most = Math.max(most, ++inside);
    await later(8);
    const result = await perform(p);
    inside--;
    return result;
  };
  w.type("Go");
  await until(() => inside);
  await w.type("Now this");
  await until(() => w.did.some((d) => d.taskId === w.task("Now this").id));
  assert.equal(most, 1);
  assert.equal(w.state("Go"), "stopped");
  await w.tasks.stop("list", w.task("Now this").id);
});

test("CTL-12 “then go on”: only then does the other task come back afterwards", async () => {
  let n = 0;
  const w = world({
    think: (role, { request, done }) =>
      request === "Go" || !done.length
        ? { steps: [press(`${request} ${++n}`)] }
        : { text: "Done" },
    sorts: { "Now this, then go on": { kind: "first", place: "screen" } },
  });
  w.type("Go");
  await until(() => w.did.length > 1);
  await w.type("Now this, then go on");
  await until(() => w.state("Now this") === "done");
  const before = w.did.length;
  await until(() => w.did.length > before);
  assert.equal(w.state("Go"), "running");
  const all = w.whats();
  assert.equal(new Set(all).size, all.length);
});

test("CTL-12 an old request never comes back by itself, however many follow it", async () => {
  const next = endless();
  const some = ["Open the calculator", "Close these tabs", "Write a list"];
  const w = world({
    think: (role, { request }) =>
      /chat|carry/i.test(request) ? next() : { text: "Done" },
    sorts: (says) => ({
      kind: some.indexOf(says) % 2 ? "replace" : "first",
      place: "screen",
    }),
  });
  w.type("Go to the start of this chat");
  await until(() => w.did.length);
  for (const text of some) {
    await w.type(text);
    await until(() => w.state(text) === "done");
    const before = w.did.length;
    await later(20);
    assert.equal(w.did.length, before, text);
    assert.equal(w.state("start of this chat"), "stopped");
  }
});

test("CTL-8 “carry on” brings back what another request took the place of", async () => {
  const next = endless();
  const w = world({
    think: (role, { request }) =>
      request === "Go" ? next() : { text: "Done" },
    sorts: { "Now this": { kind: "first", place: "screen" } },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("Now this");
  await until(() => w.state("Now this") === "done");
  const before = w.did.length;
  await w.type("carry on");
  await until(() => w.did.length > before);
  assert.equal(w.state("Go"), "running");
});

test("CTL-12 what should go on afterwards ends with the next request", async () => {
  const next = endless();
  let finish;
  const w = world({
    think: (role, { request }) =>
      request === "Go"
        ? next()
        : request === "Open Notes"
          ? { text: "Done" }
          : new Promise((resolve) => (finish = () => resolve({ text: "" }))),
    sorts: {
      "This, then continue": { kind: "first", place: "screen" },
      "Open Notes": { kind: "first", place: "screen" },
    },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("This, then continue");
  await until(() => finish);
  assert.equal(w.task("Go").reason, "screen");
  await w.type("Open Notes");
  await until(() => w.state("Open Notes") === "done");
  await later(20);
  assert.equal(w.state("Go"), "stopped");
});

test("CTL-12 a job that turns out to need the screen waits for its turn", async () => {
  const next = endless();
  const w = world({
    think: (role, { request }) =>
      request === "Go"
        ? next()
        : { steps: [{ action: "open_app", text: "Mail", effect: "none" }] },
    sorts: { "find it": { kind: "queue", place: "none" } },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("find it");
  await until(() => w.state("find it") === "waiting");
  assert.equal(w.task("find it").lock, "screen");
  await later(10);
  assert.ok(!w.whats().includes("Mail"));
});

test("CTL-12 take(): the screen goes round one after the other, also to another part", async () => {
  const w = world({ think: () => new Promise(() => {}) });
  w.type("Go");
  await until(() => w.brains.calls.length);
  const { id } = await w.tasks.submit({ text: "From a tool", caller: "Codex" });
  assert.equal(w.task("From a tool").from, "tool");
  let got = null;
  const taken = w.tasks.take(id, "screen").then((free) => (got = free));
  await later(5);
  assert.equal(got, null);
  const { id: go, epoch } = w.task("Go");
  assert.equal(w.tasks.mayAct({ taskId: go, epoch }), false); // no step is open
  await w.tasks.stop("list", id);
  await w.tasks.stop();
  await assert.rejects(taken, { code: "stopped" });
});

test("CTL-13 “send it to them” gets the person from the task before", async () => {
  const priya = { kind: "person", id: "p1", label: "Priya Shah" };
  let results;
  const w = world({
    think: (role, input) => {
      if (input.request === "Who wrote it?")
        return input.done.length
          ? { text: "Priya" }
          : { steps: [{ action: "find_person", effect: "none" }] };
      results = input.results;
      return { text: "Done" };
    },
    perform: () => later(15).then(() => ({ data: { results: [priya] } })),
    sorts: {
      "Send it to them": { kind: "queue", place: "screen", uses: "0" },
    },
  });
  w.type("Who wrote it?");
  await until(() => w.did.length);
  await w.type("Send it to them");
  assert.deepEqual(w.task("Send").needs, [w.task("Who").id]);
  await until(() => w.state("Send") === "done");
  assert.deepEqual(results, [priya]);
});

test("CTL-13 nobody is asked who is meant: the next one gets all that was found", async () => {
  const people = ["Priya Shah", "Priya Rao"].map((label, i) => ({
    kind: "person",
    id: `p${i}`,
    label,
  }));
  for (const found of [people, []]) {
    let input;
    const w = world({
      think: (role, given) => {
        if (given.request !== "Look") input = given;
        return given.request === "Look" && !given.done.length
          ? { steps: [{ action: "find_person", effect: "none" }] }
          : { text: "Done" };
      },
      perform: () => later(10).then(() => ({ data: { results: found } })),
      sorts: { "Write to them": { kind: "queue", place: "screen", uses: "0" } },
    });
    w.type("Look");
    await until(() => w.did.length);
    await w.type("Write to them");
    await until(() => w.state("Write") === "done");
    assert.deepEqual(input.results, found);
    assert.deepEqual(w.questions, []);
    assert.match(input.talk, /PERSON {2}Look/);
  }
});

test("a question of the model waits for the user’s words", async () => {
  const w = world({
    think: (role, { corrections }) =>
      corrections.length
        ? { steps: [{ action: "done", text: "It is open.", effect: "none" }] }
        : {
            steps: [
              press("Files"),
              { action: "ask_user", text: "Which folder?", effect: "none" },
            ],
          },
  });
  w.type("Go");
  await until(() => w.state("Go") === "waiting");
  assert.equal(w.task("Go").reason, "answer");
  await later(2);
  await w.type("Downloads");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.task("Go").corrections, ["Downloads"]);
  assert.match(w.said(), /It is open\./);
  // Neither end is a step for the gate.
  assert.deepEqual(w.whats(), ["Files"]);
  assert.equal(w.gate.calls.filter(([n]) => n === "perform").length, 1);
});

test("CMD-16 a program beside the task can ask while no step is under way", async () => {
  let answered;
  const w = world({
    think: async (role, { taskId }) => {
      answered = w.gate.ask({
        taskId,
        kind: "code_ask",
        app: "Claude Code",
        target: "Bash",
        content: "npm test",
        receipt: [],
      });
      await answered;
      return { text: "Done" };
    },
  });
  w.type("Go");
  await until(() => w.open.size);
  assert.equal(w.task("Go").reason, "approval");
  w.click("yes");
  assert.equal((await answered).answer, "yes");
});

test("the gate is asked nothing twice when Brains asks about the monthly limit", async () => {
  for (const answer of ["yes", "no"]) {
    const w = world({
      think: async (role, { taskId }) => {
        const got = await w.gate.ask({
          taskId,
          kind: "over_limit",
          app: "Isaac",
          target: "Monthly limit",
          content: "Go on?",
          receipt: [],
        });
        if (got.answer !== "yes") {
          const text = "Your monthly limit is reached.";
          throw Object.assign(Error(text), { code: "over_limit" });
        }
        return { text: "Done" };
      },
    });
    w.type("Go");
    await until(() => w.open.size);
    assert.equal(w.task("Go").reason, "approval");
    w.click(answer);
    const end = answer === "yes" ? "done" : "paused";
    await until(() => w.state("Go") === end);
    assert.equal(w.questions.length, 1);
  }
});

test("Stop works while Eyes waits for a permission, and the picture that comes then is ignored", async () => {
  const w = world({ think: endless() });
  w.eyes.next("capture", { late: 20 });
  w.type("Go");
  await later(5);
  await w.tasks.stop();
  await later(30);
  assert.equal(w.state("Go"), "stopped");
  assert.ok(!w.brains.calls.some(([n]) => n === "think"));
});

test("SHW-3 the card gets the checked answer, never what the model writes on the way", async () => {
  const events = [];
  const mark = { tool: "circle", ref: 1 };
  const w = world({
    think: async (role, input, { onText, onMark }) => {
      onText?.("I will hand this over, because ".repeat(8));
      onMark(mark);
      return { text: "It is here.", marks: [mark] };
    },
    eyes: { find: () => ({ none: "gone" }) },
  });
  for (const name of ["start", "append", "mark", "end"]) {
    const old = w.show[name];
    w.show[name] = (...args) => (events.push([name, ...args]), old(...args));
  }
  w.type("Where is it?");
  await until(() => events.some(([n]) => n === "mark"));
  assert.deepEqual(
    events.filter(([n]) => n === "append").map(([, , text]) => text),
    ["It is here."],
  );
});

test("SHW-11 Eyes is asked for the area around all points of a sketch, and Show gets the points", async () => {
  const points = [
    { x: 30, y: 40 },
    { x: 10, y: 60 },
    { x: 50, y: 20 },
  ];
  const mark = { tool: "freehand", points, label: "This way" };
  const found = {
    place: { x: 5, y: 5, w: 20, h: 20, frameId: 1 },
    by: "pixels",
    loose: true,
  };
  const w = world({
    think: async (role, input, { onMark }) => {
      onMark(mark);
      onMark({ tool: "freehand", points: [] });
      return { text: "Here.", marks: [mark] };
    },
    eyes: { find: () => found },
  });
  const called = (part, name) => part.calls.filter(([n]) => n === name);
  w.type("Sketch the way");
  await until(() => called(w.show, "mark").length === 2);
  assert.deepEqual(called(w.eyes, "find"), [
    ["find", { tool: "freehand", x: 10, y: 20, x2: 50, y2: 60 }, 1, "show"],
  ]);
  const shown = called(w.show, "mark").map(([, , ...rest]) => rest);
  assert.ok(shown.some(([m, f]) => m === mark && f === found));
  assert.ok(shown.some(([m, f]) => !m.points.length && f === null));
});

test("CTL-18 the next task starts by itself after a good end, one after the other", async () => {
  const w = world({
    think: async (role, { request, done }) => {
      await later(5);
      return done.length ? { text: "Done" } : { steps: [press(request)] };
    },
    sorts: () => ({ kind: "queue", place: "screen" }),
  });
  w.type("One");
  await w.type("Two");
  await w.type("Three");
  await until(() => w.state("Three") === "done");
  assert.deepEqual(w.whats(), ["One", "Two", "Three"]);
  assert.equal(w.questions.length, 0);
});

test("CTL-18 after a failure the next one starts, and it knows what went wrong", async () => {
  let talk;
  const w = world({
    think: async (role, input) => {
      await later(5);
      if (input.request === "One") return { handOver: "failed" };
      talk = input.talk;
      return { text: "Done" };
    },
    sorts: () => ({ kind: "queue", place: "screen" }),
  });
  w.type("One");
  await w.type("Two");
  await until(() => w.state("Two") === "done");
  assert.equal(w.state("One"), "failed");
  assert.deepEqual(w.questions, []);
  assert.match(talk, /THEN {2}This ended: I couldn’t find a way/);
});

test("CTL-18 after Stop the next one waits for “carry on”, and doesn’t ask for what is missing", async () => {
  const w = world({
    think: async () => {
      await later(5);
      return { text: "Done" };
    },
    sorts: { "Print that file": { kind: "queue", place: "screen", uses: "0" } },
  });
  w.type("One");
  await w.type("Print that file");
  await w.tasks.stop("list", w.task("One").id);
  assert.equal(w.state("Print"), "queued");
  await later(5); // words from the moment of Stop don't count
  await w.speak("carry on");
  await until(() => w.state("Print") === "done");
  assert.deepEqual(w.questions, []);
});

test("CTL-11 while nothing runs, a new sentence is done at once and not kept waiting", async () => {
  for (const [words, kind] of [
    ["Which is cheaper", "question"],
    ["Open Notes", "queue"],
  ]) {
    const next = endless();
    const w = world({
      think: (role, { request }) =>
        request === "One" ? next() : { text: "Done" },
      sorts: { [words]: { kind, place: "screen" } },
    });
    w.type("One");
    await until(() => w.did.length);
    await w.tasks.pause("list", w.task("One").id);
    await later(5);
    await w.type(words);
    await until(() => w.state(words) === "done");
    // They went on to something else, so it never comes back by itself.
    assert.equal(w.state("One"), "stopped");
  }
});

test("CTL-8 a job that waits for a silent step says so, and Esc is free", async () => {
  let end;
  const w = world({
    think: (role, { request, done }) =>
      request === "Go"
        ? new Promise((resolve) => (end = () => resolve({ text: "Done" })))
        : done.length
          ? { text: "Found" }
          : { steps: [{ action: "find_files", text: "x", effect: "none" }] },
    sorts: { "find it": { kind: "queue", place: "none" } },
    perform: () => new Promise((resolve) => (found = resolve)),
    limits: { patience: 15 },
  });
  let found;
  const esc = () =>
    w.computer.calls.map((c) => c[0]).findLast((c) => c.startsWith("hotkeys"));
  w.type("Go");
  await until(() => end);
  await w.type("find it");
  await until(() => found);
  end();
  await until(() => w.state("Go") === "done");
  await w.tasks.pause();
  await w.tasks.resume();
  await until(() => esc() === "hotkeys.register");
  await until(() => /I go on once this is over: Find files/.test(w.said()));
  await until(() => esc() === "hotkeys.release");
  assert.equal(w.state("find it"), "running");
  found({});
  await until(() => w.state("find it") === "done");
  assert.equal(w.did.length, 1);
});

for (const reply of ["do it again", "once more please"])
  // Words that aren't clear are asked about once more.
  test(`CTL-16 a job asks before it repeats: “${reply}” reaches that job`, async () => {
    let end;
    const mail = { action: "volume", text: "Hi", effect: "send" };
    const w = world({
      asks: () => false,
      sorts: {
        Job: { kind: "queue", place: "none" },
        "in blue": { kind: "correct", task: "0" },
      },
      think: (role, { request, corrections, done }) => {
        if (request === "Go")
          return new Promise((resolve) => (end = () => resolve({ text: "" })));
        if (done.length && !corrections.length) return new Promise(() => {});
        return done.length > 1 ? { text: "Done" } : { steps: [mail] };
      },
    });
    w.type("Go");
    await until(() => end);
    await w.type("Job");
    await until(() => w.did.length);
    end();
    await until(() => w.state("Go") === "done");
    await w.type("in blue");
    await until(() => w.state("Job") === "paused");
    await later(2);
    await w.type(reply);
    const isClear = reply === "do it again";
    await until(() => w.state("Job") === (isClear ? "done" : "paused"));
    assert.equal(w.did.length, isClear ? 2 : 1);
    assert.equal(w.tasks.list().length, 2);
  });

test("CTL-8 what already went on as a job isn’t started once more by “carry on”", async () => {
  let end;
  let fail;
  const mail = { action: "volume", text: "Hi", effect: "send" };
  const w = world({
    asks: () => false,
    sorts: async (says) => {
      if (says === "Job") return { kind: "queue", place: "none" };
      fail(); // while the sentence is being understood
      await later(10);
      return { kind: "correct", task: "0" };
    },
    think: (role, { request, corrections, done }) => {
      if (request === "Go")
        return new Promise((resolve) => (end = () => resolve({ text: "" })));
      if (corrections.length)
        return done.length ? new Promise(() => {}) : { steps: [mail] };
      return new Promise((resolve) => {
        fail = () => resolve({ handOver: "failed", text: "I can’t" });
      });
    },
  });
  w.type("Go");
  await until(() => end);
  await w.type("Job");
  await until(() => fail);
  end();
  await until(() => w.state("Go") === "done");
  await w.tasks.stop(); // then the job goes on in the place of the main task
  await later(2);
  fail = null;
  await w.tasks.resume();
  await until(() => fail);
  await w.type("in blue");
  await until(() => w.did.length);
  const { length } = w.tasks.list();
  await w.tasks.pause();
  await w.tasks.resume();
  await later(20);
  assert.equal(w.did.length, 1);
  assert.equal(w.tasks.list().length, length);
});
