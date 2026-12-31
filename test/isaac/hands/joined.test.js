// The gate together with the real Tasks and the real Commands. The computer and
// the models are pretended.
const { after, test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createGate } = require("../../../app/isaac/hands");
const { createCommands } = require("../../../app/isaac/commands");
const { part } = require("../../../app/isaac/parts");
const { script, until, world } = require("../tasks/setup");
const { setup, thing, wait } = require("./gate-setup");

const deleting = { action: "press", ref: 1, effect: "none" };

/** The real Tasks and the real gate on the computer of setup(). */
function joined(answer, think) {
  const does = ({ change }) => change({ controls: [] });
  const s = setup({ controls: [thing("button", "Delete", { does })] });
  const [windows, closed] = [[], []];
  let gate;
  const w = world({
    think,
    gate: {
      actions: () => gate.actions(),
      ask: (question) => gate.ask(question),
      answer: (given) => gate.answer(given),
      perform: (given) => gate.perform(given),
    },
  });
  gate = part(
    "gate",
    createGate({
      computer: s.mac,
      tasks: w.tasks,
      eyes: s.eyes,
      commands: s.commands,
      personal: s.personal,
      openWindow: (ask, hooks) => {
        const one = { ask, ...hooks, closed: false };
        windows.push(one);
        queueMicrotask(() => {
          hooks.onShown();
          answer(one, w);
        });
        return { close: () => (one.closed = true) };
      },
    }),
  );
  for (const event of ["ask", "closed"])
    gate.on(event, (...given) => w.gate.tell(event, ...given));
  gate.on("closed", (askId, given) => closed.push(given));
  return { s, w, windows, closed };
}

const click = (answer) => async (one) => {
  await wait(450);
  one.onAnswer({ answer });
};

test("SAF-2 without an answer the task pauses and says why", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const { s, w, windows, closed } = joined(() => {}, script(deleting));
  w.type("clean up");
  const pass = async (steps, ms) => {
    for (let i = 0; i < steps; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(ms);
    }
  };
  await pass(300, 10);
  assert.equal(w.state("clean up"), "waiting");
  await pass(300, 200);
  assert.equal(closed[0].by, "nobody");
  assert.equal(windows.length, 1);
  assert.equal(w.state("clean up"), "paused");
  assert.match(JSON.stringify(w.states), /No answer/);
  assert.deepEqual(s.did(), []);
});

describe("the gate with the real Tasks", { concurrency: 8 }, () => {
  test("SAF-3 a step waits for the click and happens once", async () => {
    const { s, w, windows, closed } = joined(click("yes"), script(deleting));
    w.type("clean up");
    await until(() => w.state("clean up") === "waiting", 3000);
    assert.deepEqual(s.did(), []);
    await until(() => w.state("clean up") === "done", 5000);
    assert.deepEqual(s.did(), ["press"]);
    assert.equal(windows.length, 1);
    assert.equal(windows[0].ask.taskId, w.task("clean up").id);
    assert.equal(closed[0].answer, "yes");
  });

  test("SAF-2 after a no nothing happens and nobody is asked again", async () => {
    const { s, w, windows } = joined(click("no"), () => ({
      steps: [deleting],
    }));
    w.type("clean up");
    await until(() => windows.length, 5000);
    await until(
      () => !["running", "waiting"].includes(w.state("clean up")),
      5000,
    );
    await wait(100);
    assert.deepEqual(s.did(), []);
    assert.equal(windows.length, 1);
  });

  test("SAF-2 Stop closes the window, and a late yes does nothing", async () => {
    const stop = async (one, w) => {
      await wait(450);
      w.tasks.stop("click");
      await wait(20);
      one.onAnswer({ answer: "yes" });
    };
    const { s, w, windows, closed } = joined(stop, script(deleting));
    w.type("clean up");
    await until(() => closed.length, 5000);
    await wait(100);
    assert.equal(w.state("clean up"), "stopped");
    assert.equal(windows[0].closed, true);
    assert.equal(closed[0].answer, "no");
    assert.deepEqual(s.did(), []);
  });
});

test("CST-3 CTL-1 Stop takes away the question about speech", async () => {
  const { w, windows, closed } = joined(() => {}, script());
  const about = { kind: "over_limit", app: "Isaac", target: "Monthly limit" };
  const answered = w.gate.ask({ ...about, content: "Again?", receipt: [] });
  await until(() => windows.length, 3000);
  await wait(30);
  await w.tasks.stop("click");
  const { answer, by } = await answered;
  assert.deepEqual([answer, by], ["no", "nobody"]);
  assert.equal(windows[0].closed, true);
  assert.equal(closed.length, 1);
});

describe("the gate with the real Commands", { concurrency: 8 }, () => {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "isaac-gate-")),
  );
  const shop = path.join(home, "shop");
  fs.mkdirSync(shop);
  after(() => fs.rmSync(home, { recursive: true, force: true }));

  /** What was asked and started for this command. */
  async function run(input, answer = "yes") {
    let commands;
    const s = setup({
      answer,
      settings: { commands: true },
      others: {
        commands: {
          judge: (command) => commands.judge(command),
          run: (command, how) => commands.run(command, how),
        },
      },
    });
    commands = createCommands({
      computer: s.mac,
      tasks: s.tasks,
      gate: s.gate,
      personal: s.personal,
      mayLeave: async () => true,
      storage: {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text),
        decryptString: String,
      },
      folder: path.join(home, "data"),
      own: { app: "/Isaac.app", data: path.join(home, "data") },
      home,
    });
    await commands.allow(shop);
    const { status, message } = await s.perform({
      action: "run_command",
      input: {
        folder: shop,
        why: "Test",
        ...input,
      },
    });
    const started = s.did().filter((name) => name === "program.start");
    return { status, message, asked: s.asked, started: started.length };
  }

  test("SAF-1 only a command that reads runs without a question", async () => {
    const reads = await run({ program: "ls", args: [] });
    assert.equal(reads.asked.length, 0);
    assert.ok(reads.started >= 1, reads.message);
    const changes = { program: "git", args: ["push"] };
    const no = await run(changes, "no");
    assert.deepEqual([no.asked.length, no.started], [1, 0]);
    assert.match(no.asked[0].content, /git push/);
    const yes = await run(changes);
    assert.equal(yes.asked.length, 1);
    assert.ok(yes.started >= 1, yes.message);
  });

  test("SAF-1 what Commands refuses is never asked about", async () => {
    const { status, asked, started } = await run({
      program: "rm",
      args: ["-rf", "/"],
    });
    assert.deepEqual([status, asked.length, started], ["refused", 0, 0]);
  });
});
