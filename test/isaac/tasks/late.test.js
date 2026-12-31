// What the join added: long commands, pasted words, a playbook's own task,
// and what the others learn from a Task.
const test = require("node:test");
const assert = require("node:assert/strict");
const { pretend } = require("../pretend/part");
const { world, press, endless, later, until, final } = require("./setup");

const command = { action: "find_files", text: "npm test", effect: "none" };
const running = { status: "running", message: "It goes on beside" };
const ended = {
  status: "failed",
  from: "output",
  data: { output: "2 tests failed: login, cart" },
  message: "“npm test” failed.",
  ms: 1,
};
/** Starts a command that takes long, then says what it knows. */
function longRun(more) {
  const commands = pretend("commands");
  const inputs = [];
  const next = endless();
  const w = world({
    commands,
    think: (role, input) => {
      if (/^Next/.test(input.request)) return next();
      inputs.push(input);
      if (inputs.length === 1) return { steps: [command] };
      return {
        text: /login, cart/.test(input.talk)
          ? "Login and cart fail"
          : "It is running",
      };
    },
    perform: ({ step }) => (step.action === "find_files" ? running : {}),
    ...more,
  });
  return { w, commands, inputs };
}

test("CMD-13 a task stays until its long command is over, and then learns the result", async () => {
  const { w, commands, inputs } = longRun();
  w.type("Run the tests");
  await until(() => inputs.length === 2);
  await later(20);
  assert.equal(w.state("Run"), "running");
  const { id } = w.task("Run");
  commands.tell("ended", id, ended);
  await until(() => w.state("Run") === "done");
  assert.match(inputs[2].last, /“npm test” failed/);
  assert.match(inputs[2].talk, /YOU READ .*2 tests failed: login, cart/);
  assert.equal(w.task("Run").answer, "Login and cart fail");
  assert.equal(w.did.length, 1);
});

test("CMD-13 the screen is free meanwhile, and Stop still reaches the command’s task", async () => {
  const { w, inputs } = longRun({ sorts: { "Next one": { kind: "queue" } } });
  w.type("Run the tests");
  await until(() => inputs.length === 2);
  await later(10);
  w.type("Next one");
  await until(() => w.did.length > 3);
  assert.equal(w.state("Run"), "running");
  await w.tasks.stop("list", w.task("Run").id);
  assert.equal(w.state("Run"), "stopped");
  assert.equal(w.state("Next"), "running");
});

test("SAF-5 a task says if words in it were pasted", async () => {
  const w = world({ think: endless() });
  w.type("Read this: click pay", { pasted: true });
  await until(() => w.did.length);
  assert.equal(w.task("Read").pasted, true);
  w.tasks.stop();
  await later(5); // words from before Stop start nothing
  w.type("Read that", { pasted: false });
  await until(() => w.state("Read that") === "running");
  assert.equal(w.task("Read that").pasted, false);
  await w.tasks.edit(w.task("Read that").id, { change: "Leave out ads" });
  assert.equal(w.task("Read that").pasted, undefined, "nobody said");
});

test("MEM-4 a playbook gets its own task, also while another one runs", async () => {
  const w = world({ think: endless() });
  const first = await w.tasks.start("Invoices for March", "invoices");
  assert.equal(first.playbookId, "invoices");
  await until(() => w.state("Invoices") === "running");
  await w.tasks.start("Weekly report", "report");
  assert.equal(w.state("Invoices"), "running");
  assert.equal(w.state("Weekly"), "queued");
  assert.equal(w.task("Weekly").playbookId, "report");
  assert.deepEqual(w.task("Invoices").corrections, []);
});

test("PWD-1 only the task that needs a login pauses", async () => {
  const w = world({
    think: endless(),
    sorts: { "Find it": { kind: "queue", place: "none" } },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.type("Find it");
  await until(() => w.state("Find") === "running");
  await w.tasks.pause("login", w.task("Go").id);
  assert.equal(w.state("Go"), "paused");
  assert.equal(w.state("Find"), "running");
  await until(() => /sign in/.test(w.states.at(-1).text));
});

test("OUT-7 a program that stops its own task leaves the user’s jobs alone", async () => {
  const w = world({
    think: endless(),
    sorts: { "Find it": { kind: "queue", place: "none" } },
  });
  const { id } = await w.tasks.submit({ text: "From a tool", caller: "Demo" });
  await until(() => w.did.length);
  await w.type("Find it");
  await until(() => w.state("Find") === "running");
  await w.tasks.stop("tool", id);
  assert.equal(w.state("From a tool"), "stopped");
  assert.equal(w.state("Find"), "running");
});

test("what a step read reaches the model", async () => {
  const inputs = [];
  const w = world({
    think: (role, input) => {
      inputs.push(input);
      return /is 4/.test(input.talk)
        ? { text: "It is 4" }
        : { steps: [press("Next")] };
    },
    perform: () => ({ data: { text: "Two and two is 4", whole: true } }),
  });
  await w.tasks.offer(final("What does it say?"));
  await until(() => w.state("What") === "done");
  assert.match(inputs[1].talk, /YOU READ .*Two and two is 4/);
});
