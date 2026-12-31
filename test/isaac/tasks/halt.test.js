// CTL-1, 2, 4, 6, 8, 14: Pause, Stop, Esc and the user's own hands.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createStopControls,
} = require("../../../app/isaac/tasks/stop-controls");
const wake = { action: "open", phase: "once", source: "wake" };
const {
  world,
  script,
  endless,
  press,
  send,
  final,
  later,
  until,
} = require("./setup");

const esc = { id: "isaac-pause", phase: "down" };
const click = (w, button) =>
  button === "main" ? w.tasks.pause("button") : w.tasks.stop("button");
const count = (w, name) => w.computer.calls.filter(([n]) => n === name).length;
const QUIET = 40; // long enough for anything that is still on its way

const halts = {
  "a click on Pause": (w) => click(w, "main"),
  Esc: (w) => w.computer.tell("hotkey", esc),
  "a click on Stop": (w) => click(w, "side"),
  "the spoken word": (w) => w.speak("Stop."),
  "a shortcut": (w) =>
    w.ear.tell("Call", { action: "pause", phase: "down", source: "key" }),
};
for (const [name, halt] of Object.entries(halts))
  test(`CTL-1 ${name} halts at once, with no model and no network`, async () => {
    const w = world({ think: endless() });
    w.type("Go");
    await until(() => w.did.length > 2);
    // From here on no model and no other part answers any more.
    w.brains.next("think", { never: true });
    w.computer.next("releaseAll", { never: true });
    const asked = w.brains.calls.length;
    const released = count(w, "releaseAll");
    const start = performance.now();
    halt(w);
    const { id, epoch } = w.task("Go");
    assert.equal(w.tasks.mayAct({ taskId: id, epoch }), false);
    assert.ok(performance.now() - start < 100);
    assert.equal(count(w, "releaseAll"), released + 1);
    const before = w.did.length;
    await later(QUIET);
    assert.equal(w.did.length, before);
    assert.equal(w.brains.calls.length, asked);
  });

test("CTL-1 nothing happens after a halt, wherever the step was", async () => {
  // The halt comes 0, 1, 2 … ms after the start: while it looks, while a model
  // thinks, while the gate checks, and between two steps.
  for (const halt of ["pause", "stop"])
    for (let ms = 0; ms < 24; ms++) {
      const w = world({
        think: async () => {
          await later(4);
          return { steps: [press("Next"), press("Next"), press("Next")] };
        },
      });
      w.slow = 3;
      w.type("Go");
      await later(ms);
      w.tasks[halt]("button");
      const before = w.did.length;
      await later(20);
      assert.equal(w.did.length, before, `${halt} after ${ms} ms`);
    }
});

test("CTL-1 background work halts too, and hears of it in the same moment", async () => {
  const w = world({
    think: (role, { request }) => ({
      steps: [
        request === "Go"
          ? press(`Next ${Math.random()}`)
          : { action: "find_files", text: `${Math.random()}`, effect: "none" },
      ],
    }),
    sorts: { "find it": { kind: "queue", place: "none" } },
  });
  w.type("Go");
  await until(() => w.did.length > 1);
  await w.type("find it");
  await until(() => w.did.some((d) => d.step.action === "find_files"));
  let told = null;
  w.tasks.on("change", (tasks) => (told ??= tasks.map((t) => t.state)));
  w.tasks.pause("button");
  // Commands freezes its programs when it hears this, so it can't be later.
  assert.deepEqual(told, ["paused", "paused"]);
  const before = w.did.length;
  await later(QUIET);
  assert.equal(w.did.length, before);
  await w.tasks.resume();
  await until(() => w.did.length > before + 3);
  assert.deepEqual(
    w.tasks.list().map((t) => t.state),
    ["running", "running"],
  );
});

test("CTL-1 a listener that breaks can’t hold a halt back", async () => {
  const w = world({ think: endless() });
  w.tasks.on("change", () => {
    throw Error("broken");
  });
  w.show.next("state", ...Array(50).fill({ fails: "broken" }));
  w.type("Go");
  await until(() => w.did.length > 1);
  w.computer.next("releaseAll", { fails: "broken" });
  await w.tasks.pause();
  assert.equal(w.state("Go"), "paused");
});

test("CTL-1 twice in a row is the same as once", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  click(w, "main");
  click(w, "main");
  w.computer.tell("hotkey", esc);
  await later(QUIET);
  assert.equal(w.state("Go"), "paused");
  click(w, "side");
  click(w, "side");
  await w.speak("Stop");
  assert.equal(w.state("Go"), "stopped");
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-1 Esc works before the first step, and a second window never comes", async () => {
  const w = world({ think: script(press("One"), press("Two")) });
  w.computer.next("hotkeys.register", { late: 25 });
  await w.type("Go");
  await later(10);
  assert.equal(w.did.length, 0);
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["One", "Two"]);
  assert.equal(count(w, "pauseWindow.show"), 0);
});

test("CTL-1 if another app has Esc, Isaac says so and works on", async () => {
  const w = world({ think: script(press("One")) });
  w.computer.next("hotkeys.register", { fails: "failed" });
  await w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.ok(w.states.some(({ text }) => /Use Pause in the bar/.test(text)));
});

test("CTL-4 Esc is Isaac’s only while a task runs", async () => {
  const w = world({ think: endless() });
  const keys = () =>
    w.computer.calls
      .filter(([n]) => n.startsWith("hotkeys."))
      .map(([n]) => n.slice(8));
  w.computer.tell("hotkey", esc);
  await later(5);
  assert.deepEqual(keys(), []);
  w.type("Go");
  await until(() => w.did.length);
  const registered = w.computer.calls.find(([n]) => n === "hotkeys.register");
  assert.deepEqual(registered.slice(2), ["escape", { halts: true }]);
  assert.deepEqual(keys(), ["register"]);
  w.computer.tell("hotkey", esc);
  await until(() => keys().length === 2);
  assert.deepEqual(keys(), ["register", "release"]);
  await w.tasks.resume();
  await until(() => keys().length === 3);
  await w.tasks.stop();
  await until(() => keys().length === 4);
  assert.equal(keys().at(-1), "release");
  w.computer.tell("hotkey", esc); // one that was still on its way
  assert.equal(w.state("Go"), "stopped");
});

test("CTL-4 Esc is given back although the task ended before it was registered", async () => {
  const w = world();
  w.computer.next("hotkeys.register", { late: 20 });
  await w.type("Go");
  await until(() => w.state("Go") === "done");
  await until(() => count(w, "hotkeys.release") === 1);
  // and if giving it back fails, Isaac tries again
  const v = world();
  v.computer.next("hotkeys.release", { fails: "failed" });
  await v.type("Go");
  await until(() => count(v, "hotkeys.release") === 2);
});

test("CTL-4 if another app has Esc, Isaac says so and the button still works", async () => {
  const w = world({ think: endless() });
  w.computer.next("hotkeys.register", { fails: "taken" });
  w.type("Go");
  await until(() => w.states.some((s) => /Esc doesn’t work/.test(s.text)));
  await until(() => w.did.length);
  click(w, "main");
  assert.equal(w.state("Go"), "paused");
});

test("CTL-4 Isaac’s own Esc doesn’t pause it, and the button works meanwhile", async () => {
  // Hands sends its Esc straight to the app, so no shortcut event comes.
  let pressing = false;
  const w = world({
    think: script(press("Close", { input: { keys: "escape" } }), press("Next")),
    perform: async (p) => {
      if (p.step.words !== "Close") return {};
      pressing = true;
      await later(15);
      return {};
    },
  });
  w.type("Go");
  await until(() => pressing);
  assert.equal(w.state("Go"), "running");
  click(w, "main");
  assert.equal(w.state("Go"), "paused");
  await later(QUIET);
  assert.deepEqual(w.whats(), ["Close"]);
});

test("CTL-6 “carry on” looks again and goes on. No step is done twice", async () => {
  const w = world({
    think: script(press("One"), press("Two"), press("Three")),
    perform: () => later(10).then(() => ({})),
  });
  w.type("Go");
  await until(() => w.did.length === 2); // "Two" is under way
  await w.tasks.pause();
  await w.tasks.resume(); // before "Two" is over
  await until(() => w.state("Go") === "done");
  assert.deepEqual(w.whats(), ["One", "Two", "Three"]);
  assert.ok(w.did[2].frameId > w.did[1].frameId);
  assert.ok(w.did[2].epoch > w.did[1].epoch);
});

test("CTL-6 spoken, clicked and twice: it goes on once", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.pause();
  await later(2);
  assert.equal(await w.speak("Carry on"), "handled");
  assert.equal(await w.speak("Okay, keep going"), "handled");
  assert.equal(w.state("Go"), "running");
  const { epoch } = w.task("Go");
  await later(10);
  assert.equal(w.task("Go").epoch, epoch);
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-6 a “carry on” from before the pause doesn’t undo it", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  const old = Date.now() - 50; // speech recognition took a while
  await w.tasks.pause("button");
  await w.speak("Carry on", { startedAt: old, endedAt: old + 20 });
  assert.equal(w.state("Go"), "paused");
});

test("CTL-6 the last step before Pause never answers: Isaac goes on without repeating it", async () => {
  let n = 0;
  const w = world({
    think: (role, input) => {
      n++;
      if (input.unsure.length) return { text: "Done" };
      return { steps: [send("Hi")] };
    },
    asks: () => false,
    perform: () => new Promise(() => {}),
    limits: { settle: 20 },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.pause();
  await w.tasks.resume();
  await until(() => w.state("Go") !== "running");
  assert.equal(w.did.length, 1);
  assert.match(w.said(), /can’t tell if this still happened: Send Hi/);
});

test("CTL-6 keys that can’t be released: no next step", async () => {
  const w = world({ think: endless(), limits: { release: 10 } });
  w.type("Go");
  await until(() => w.did.length);
  w.computer.next("releaseAll", { never: true }, { never: true });
  await w.tasks.pause();
  const before = w.did.length;
  await w.tasks.resume();
  await until(() => /doesn’t answer/.test(w.states.at(-1).text));
  assert.equal(w.did.length, before);
  await w.tasks.pause(); // the next one works again
  await w.tasks.resume();
  await later(1);
  w.tasks.stop();
});

test("CTL-8 Stop ends the task, waiting ones stay and nothing starts", async () => {
  const w = world({
    think: endless(),
    sorts: { "Open my calendar": { kind: "queue", place: "screen" } },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("Open my calendar");
  await w.tasks.stop("button");
  assert.equal(w.state("Go"), "stopped");
  assert.equal(w.state("calendar"), "queued");
  const before = w.did.length;
  await later(QUIET);
  assert.equal(w.did.length, before);
  // Nobody is asked about their own old requests.
  assert.deepEqual(w.questions, []);
});

test("CTL-8 after Stop a new request ends what still waited, and it never comes back", async () => {
  const next = endless();
  const w = world({
    think: (role, { request }) =>
      request === "Go" ? next() : { text: "Done" },
    sorts: { "Open my calendar": { kind: "queue", place: "screen" } },
  });
  w.type("Go");
  await until(() => w.state("Go") === "running");
  await w.type("Open my calendar");
  await w.tasks.stop("button");
  await later(2);
  await w.type("Open Notes");
  await until(() => w.state("Open Notes") === "done");
  await later(QUIET);
  assert.equal(w.state("calendar"), "stopped");
  assert.deepEqual(w.questions, []);
});

/** Another program hands in a job, and the user stops everything. */
async function toolWaits() {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.submit({ text: "Tool job", caller: "Test" });
  await w.tasks.stop();
  await until(() => w.open.size);
  assert.equal(w.questions[0].kind, "start_waiting");
  return w;
}
test("CTL-8 another program’s waiting task is asked about, and “no” ends it", async () => {
  const w = await toolWaits();
  w.click("no");
  await until(() => w.state("Tool") === "stopped");
  assert.equal(w.questions.length, 1);
});

test("CTL-8 a second Stop also takes back the question", async () => {
  const w = await toolWaits();
  await w.tasks.stop();
  await later(5);
  assert.equal(w.open.size, 0);
  assert.equal(w.questions.length, 1);
  assert.equal(w.state("Tool"), "queued");
});

test("CTL-8 “carry on” starts a new task that knows what was done", async () => {
  const inputs = [];
  const w = world({
    think: async (role, input) => {
      inputs.push(input);
      if (inputs.length === 2) await later(20); // Stop comes now
      const steps = ["One", "Two"]
        .slice(input.done.length)
        .map((s) => press(s));
      return steps.length ? { steps: [steps[0]] } : { text: "Done" };
    },
  });
  w.type("Go");
  await until(() => inputs.length === 2);
  await w.tasks.stop();
  await later(3); // in the same millisecond it would count as said before the stop
  await w.speak("carry on");
  await w.speak("carry on"); // twice in a row
  await until(() => w.state("Go") === "done");
  assert.deepEqual(
    w.tasks.list().map((t) => t.state),
    ["stopped", "done"],
  );
  assert.deepEqual(w.whats(), ["One", "Two"]);
  assert.match(inputs[2].done[0], /^press “One”/);
});

test("CTL-8 words from before Stop start nothing, and aren’t lost", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  const old = Date.now() - 100;
  await w.tasks.stop();
  const before = w.did.length;
  await w.speak("add the March invoice", { startedAt: old, endedAt: old + 90 });
  await later(QUIET);
  assert.equal(w.did.length, before);
  assert.match(w.said(), /I didn’t start this: “add the March invoice”/);
  // A new sentence is a new order.
  await w.type("Open Notes");
  await until(() => w.did.length > before);
});

test("CTL-8 Stop while a question is open: no, also for a question that comes late", async () => {
  const w = world({ think: () => ({ steps: [send()] }) });
  w.type("Go");
  await until(() => w.open.size === 1);
  assert.equal(w.task("Go").reason, "approval");
  const click = [...w.open.values()][0];
  await w.tasks.stop();
  await later(5);
  assert.equal(w.open.size, 0);
  click("yes"); // the click was already on its way
  await later(QUIET);
  assert.equal(w.did.length, 0);
  const { id } = w.task("Go");
  const late = {
    askId: "late",
    taskId: id,
    kind: "send",
    app: "Demo",
    target: "Priya",
    content: "Hello",
    receipt: [],
    answers: "click",
    shownAt: 1,
    expiresAt: 2,
  };
  w.gate.tell("ask", late);
  await later(1);
  const [, answer] = w.gate.calls.findLast(([n]) => n === "answer");
  assert.deepEqual([answer.askId, answer.answer], ["late", "no"]);
  // Nor do the words of a stopped task go out to another program.
  w.gate.tell("ask", { ...late, askId: "words", kind: "hand_over" });
  await later(1);
  assert.equal(
    w.gate.calls.findLast(([n]) => n === "answer")[1].askId,
    "words",
  );
});

test("OUT-10 the words of a task that is done may be asked about, and nothing else then", async () => {
  const w = world({ think: () => ({ text: "Notes is open." }) });
  await w.type("What is open?");
  await until(() => w.state("What is open?") === "done");
  const { id } = w.task("What is open?");
  const ask = {
    ...{ askId: "words", taskId: id, kind: "hand_over", app: "Editor" },
    ...{ target: "Editor", content: "Notes is open.", receipt: [] },
    ...{ answers: "click", shownAt: 1, expiresAt: 2 },
  };
  const refused = () =>
    w.gate.calls.filter(([n]) => n === "answer").map(([, a]) => a.askId);
  w.gate.tell("ask", ask);
  await later(1);
  assert.deepEqual(refused(), []);
  assert.equal(w.state("What is open?"), "done");
  const at = Date.now();
  const yes = { answer: "yes", by: "click", startedAt: at, endedAt: at };
  w.gate.tell("closed", "words", { askId: "words", ...yes });
  assert.equal(w.state("What is open?"), "done");
  w.gate.tell("ask", { ...ask, askId: "send", kind: "send" });
  await later(1);
  assert.deepEqual(refused(), ["send"]);
});

test("CTL-8 a send that was already out when Stop came is reported", async () => {
  const w = world({
    think: () => ({ steps: [send("Hi")] }),
    perform: () => later(15).then(() => ({})),
    asks: () => false,
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.stop();
  await until(() => /already done before I stopped: Send/.test(w.said()));
});

test("CTL-14 while the user clicks or types in the same app the next step waits, and nothing is paused", async () => {
  const w = world({ think: endless(), limits: { hands: 40 } });
  const touch = (app = "Demo", at = Date.now() + 1) =>
    w.ear.tell("UserTookOver", { app, at });
  touch();
  w.type("Go");
  await until(() => w.did.length);
  const goesOn = async () => {
    const before = w.did.length;
    await later(15);
    return w.did.length > before;
  };
  touch("Notes"); // another app
  touch("Demo", Date.now() - 5000); // old news
  assert.ok(await goesOn());
  touch();
  await later(5); // a step that had begun may end
  assert.ok(!(await goesOn()));
  touch("test.demo"); // still busy
  await later(10);
  assert.ok(!(await goesOn()));
  assert.equal(w.state("Go"), "running");
  assert.ok(!w.states.some((s) => s.look === "paused"));
  await later(40);
  assert.ok(await goesOn());
});

test("CTL-14 what is being typed or dragged ends when the user takes the mouse, and is tried again", async () => {
  let isFirst = true;
  const w = world({
    think: (role, { done }) =>
      done.length ? { text: "Done" } : { steps: [press("Next")] },
    perform: async () => {
      if (!isFirst) return {};
      isFirst = false;
      w.ear.tell("UserTookOver", { app: "Demo", at: Date.now() + 1 });
      return { status: "failed", message: "The user was there." };
    },
    limits: { hands: 10, tries: 1 },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 2);
  assert.ok(w.computer.calls.some(([name]) => name === "releaseAll"));
});

test("CTL-3 a word that sounds like stop pauses while it works, and only then", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  await w.speak("Top."); // somebody else in the room
  assert.equal(w.state("Go"), "running");
  w.ear.tell("Call", wake);
  await w.speak("Top.");
  assert.equal(w.state("Go"), "paused");
  assert.match(w.states.at(-1).text, /Did you say stop/);
  await later(1);
  await w.tasks.resume();
  await w.tasks.stop();
  const v = world();
  await v.type("Stock");
  await until(() => v.state("Stock") === "done"); // nothing runs, so it is a request
});

test("“stop listening” turns only the microphone off", async () => {
  const w = world({ think: endless() });
  w.type("Go");
  await until(() => w.did.length);
  assert.equal(await w.tasks.offer(final("Stop listening")), "handled");
  assert.deepEqual(
    w.ear.calls.filter(([n]) => n === "mic"),
    [["mic", false]],
  );
  assert.equal(w.state("Go"), "running");
  w.tasks.stop();
});

test("CTL-4 Esc is given back with the task, also if its end is told twice in one moment", async () => {
  const keys = [];
  const controls = createStopControls(
    {
      on: () => {},
      hotkeys: {
        register: async () => void keys.push("taken"),
        release: async () => void keys.push("given back"),
      },
    },
    {},
  );
  await controls.set("working");
  controls.set("working");
  await controls.set("off");
  assert.deepEqual(keys, ["taken", "given back"]);
});
