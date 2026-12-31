// ASK-4 to ASK-6: checklists.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, press, planned, later, until } = require("./setup");

const status = (w, request) =>
  Object.fromEntries(w.task(request).steps.map((s) => [s.label, s.status]));
/** Plans first, then presses the goal of each step once. */
const byPlan =
  (...plan) =>
  (role, { checklist, step, replan }) => {
    if (!step) return checklist.length && !replan ? { text: "Done" } : { plan };
    return { steps: [press(step.goal)] };
  };

test("ASK-4 several steps become a checklist, and each is ticked only after a look", async () => {
  const order = [];
  const w = world({
    think: byPlan(
      planned("1", [], { expect: "The list is open" }),
      planned("2", ["1"], { expect: "It is sent" }),
    ),
    checks: (ask) => {
      order.push(`check ${ask}`);
      return true;
    },
    perform: (p) => {
      order.push(`do ${p.step.words}`);
      return {};
    },
  });
  w.tasks.on("change", (tasks) =>
    order.push(tasks[0].steps.map((s) => s.status).join()),
  );
  w.type("Go");
  await until(() => w.state("Go") === "done");
  const told = order.filter((o, i) => o && o !== order[i - 1]);
  assert.deepEqual(told, [
    "todo,todo",
    "doing,todo",
    "do Goal 1",
    "doing,todo",
    "check Is this true now? The list is open",
    "done,doing",
    "do Goal 2",
    "done,doing",
    "check Is this true now? It is sent",
    "done,done",
  ]);
});

test("ASK-4 a step that didn’t work isn’t ticked, whatever the model says", async () => {
  let looks = 0;
  const w = world({
    think: (role, input) =>
      input.step
        ? { steps: [press("Try")] }
        : { plan: [planned("1", [], { expect: "It is open" })] },
    checks: () => {
      assert.equal(status(w, "Go")["Goal 1"], "doing");
      return ++looks > 2;
    },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 3);
  // The check doesn't see it, and the model doesn't say that it is done.
  const v = world({
    think: (role, { step }) =>
      step
        ? { steps: [press(step.goal)] }
        : { plan: [planned("1", [], { expect: "It is open" })] },
    checks: () => false,
    limits: { rounds: 6 },
  });
  v.type("Go");
  await until(() => v.state("Go") === "failed");
  assert.equal(status(v, "Go")["Goal 1"], "failed");
});

test("ASK-4 no model can check it: the step counts, and the next picture shows it", async () => {
  const w = world({
    think: byPlan(planned("1", [], { expect: "It is open" })),
    checks: () => null,
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(status(w, "Go")["Goal 1"], "done");
});

test("ASK-4 a plan that can never finish is refused", async () => {
  const w = world({
    think: () => ({ plan: [planned("1", ["2"]), planned("2", ["1"])] }),
  });
  w.type("Go");
  await until(() => w.state("Go") === "failed");
  assert.match(w.said(), /never start|none of them/);
});

test("ASK-4 the first steps come with the plan, so the model isn’t asked twice", async () => {
  let asked = 0;
  const w = world({
    think: (role, { step }) => {
      asked++;
      return step
        ? { text: "Done" }
        : { plan: [planned("1"), planned("2")], steps: [press("Next")] };
    },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Next"]);
  assert.equal(asked, 2); // the plan with its first step, and the second part
});

test("ASK-4 one reply ticks the parts it saw done and goes on, without a second model", async () => {
  let checks = 0;
  let asked = 0;
  const seen = (id) => planned(id, [], { expect: `Seen ${id}` });
  const w = world({
    think: (role, { step }) => {
      asked++;
      if (!step)
        return {
          plan: [seen("1"), seen("2"), seen("3")],
          steps: [press("First")],
          handOver: "smaller", // as the deep model says with every plan
        };
      if (step.goal === "Goal 1")
        return { part: "2", steps: [press("Second")] };
      return { part: "3", steps: [{ action: "done", effect: "none" }] };
    },
    checks: () => {
      checks++;
      return true;
    },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["First", "Second"]);
  assert.deepEqual(Object.values(status(w, "Go")), ["done", "done", "done"]);
  assert.deepEqual([asked, checks], [3, 0]);
});

test("ASK-5 after a failure only steps that don’t need it go on, and the rest is listed", async () => {
  const w = world({
    think: byPlan(
      planned("1"),
      planned("2", ["1"]),
      planned("3", ["2"]),
      planned("4"),
    ),
    perform: (p) =>
      p.step.words === "Goal 1"
        ? { status: "failed", message: "The button is grey" }
        : {},
  });
  w.type("Go");
  await until(() => w.state("Go") === "failed");
  assert.deepEqual(status(w, "Go"), {
    "Goal 1": "failed",
    "Goal 2": "skipped",
    "Goal 3": "skipped",
    "Goal 4": "done",
  });
  assert.equal(w.whats().at(-1), "Goal 4");
  assert.ok(!w.whats().includes("Goal 2"));
  const said = w.said();
  assert.match(said, /Not done:\n• Goal 1: .*The button is grey/);
  assert.match(said, /• Goal 2: it needs a step that wasn’t done/);
  assert.match(said, /• Goal 3/);
  assert.doesNotMatch(said, /• Goal 4/);
});

test("ASK-6 add, change and remove steps while it works", async () => {
  const w = world({
    think: (role, { step, checklist, corrections, replan }) => {
      if (step) return { steps: [press(step.goal)] };
      if (!checklist.length)
        return { plan: [planned("1"), planned("2"), planned("3")] };
      if (!replan) return { text: "Done" };
      // The model takes the list as it is now.
      const open = checklist.filter((s) => s.status !== "done");
      return {
        plan: open.map((s, i) => planned(`${i}`, [], { goal: s.label })),
      };
    },
    perform: () => later(15).then(() => ({})),
  });
  w.type("Go");
  await until(() => w.did.length === 1);
  const { id, steps } = w.task("Go");
  const edit = (change) => w.tasks.edit(id, change);
  assert.deepEqual(await edit({ remove: steps[1].id }), { ok: true });
  assert.deepEqual(
    await edit({ change: { id: steps[2].id, text: "Make it blue" } }),
    { ok: true },
  );
  assert.deepEqual(await edit({ add: "Close the window" }), { ok: true });
  assert.deepEqual(Object.keys(status(w, "Go")), [
    "Goal 1",
    "Make it blue",
    "Close the window",
  ]);
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Goal 1", "Make it blue", "Close the window"]);
  for (const wrong of [{ add: "x" }, { remove: steps[0].id }])
    assert.ok((await edit(wrong)).error);
});

test("ASK-6 a change of the step that runs halts it, and wrong changes are refused", async () => {
  const w = world({
    think: (role, { step, replan, checklist }) =>
      step
        ? { steps: [press(step.goal)] }
        : { plan: [planned("1"), planned("2")] },
  });
  w.slow = 15;
  w.type("Go");
  await until(() => w.gate.calls.some(([n]) => n === "perform"));
  const { id, steps, epoch } = w.task("Go");
  for (const wrong of [
    {},
    { add: "  " },
    { remove: "nothing" },
    { change: { id: "nothing", text: "x" } },
    { change: { id: steps[0].id, text: "" } },
  ])
    assert.ok((await w.tasks.edit(id, wrong)).error, JSON.stringify(wrong));
  assert.equal(w.task("Go").epoch, epoch);
  await w.tasks.edit(id, { remove: steps[0].id });
  assert.ok(w.task("Go").epoch > epoch);
  await later(5);
  assert.equal(w.did.length, 0);
  await w.tasks.edit(id, { change: "Do something else" });
  assert.equal(w.task("Go").corrections.at(-1), "Do something else");
});

test("ASK-6 “also …” by voice is added without starting again", async () => {
  const w = world({
    think: (role, { corrections, done }) =>
      done.length > corrections.length
        ? { text: "Done" }
        : { steps: [press(corrections.at(-1) ?? "One")] },
    sorts: { "and close it": { kind: "add", task: "0" } },
    perform: () => later(10).then(() => ({})),
  });
  w.type("Go");
  await until(() => w.did.length === 1);
  const { epoch } = w.task("Go");
  await w.speak("and close it");
  await until(() => w.state("Go") === "done");
  assert.equal(w.task("Go").epoch, epoch);
  assert.deepEqual(w.whats(), ["One", "and close it"]);
});

test("ASK-5 a new plan can try a failed step again, and what needs it", async () => {
  let isOpen = false;
  const plan = [
    planned("1", [], { goal: "Open notes" }),
    planned("2", ["1"], { goal: "Write it" }),
  ];
  const w = world({
    think: (role, { step, replan, checklist }) => {
      if (replan) return { plan };
      if (!checklist.length) return { plan: [...plan, planned("3")] };
      if (step.goal === "Goal 3") return new Promise(() => {});
      return step.goal === "Open notes" && !isOpen
        ? { handOver: "unsure", text: "It is locked" }
        : { steps: [press(step.goal)] };
    },
  });
  w.type("Go");
  await until(() => w.task("Go")?.steps[2]?.status === "doing");
  assert.equal(w.task("Go").steps[0].status, "failed");
  isOpen = true;
  await w.tasks.resume("I unlocked it, try the notes again");
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["Open notes", "Write it"]);
  assert.equal(w.task("Go").steps.length, 2);
});

test("SHW-11 Brains hears which words are the user’s own, without what Isaac wrote for them", async () => {
  const goal = "Open the figure and sketch over it";
  const heard = [];
  const w = world({
    think: (role, input) => {
      heard.push(input);
      if (input.step) return new Promise(() => {});
      return { plan: [planned("1"), planned("2", [], { goal })] };
    },
  });
  w.type("Summarise this page");
  await until(() => w.task("Summarise this page")?.steps.length === 2);
  const { id, steps } = w.task("Summarise this page");
  await w.tasks.edit(id, { remove: steps[1].id });
  await w.tasks.edit(id, { change: "Be brief" });
  await until(() => heard.at(-1).corrections.length === 2);
  assert.deepEqual(heard.at(-1).corrections[0], `Leave this out: ${goal}`);
  assert.deepEqual(heard.at(-1).words, ["Summarise this page", "Be brief"]);
});
