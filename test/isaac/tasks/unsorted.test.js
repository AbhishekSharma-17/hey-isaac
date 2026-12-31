// Without a decision model: nobody sorts the words, and they come first.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, press, actions, later, until } = require("./setup");

const off = {
  get: (key) => (key === "decisions" ? false : undefined),
  active: () => ({ facts: [] }),
};
const none = () => assert.fail("a decision model was asked");
const unsorted = (more) =>
  world({ personal: off, sorts: none, checks: none, ...more });

test("BRN-16 words while nothing runs start at once, whoever they are for", async () => {
  const w = unsorted();
  assert.equal(await w.speak("Nice weather"), "handled");
  await until(() => w.state("Nice weather") === "done");
});

test("BRN-16 words during a thought end it, and the next one knows them", async () => {
  const asked = [];
  const w = unsorted({
    think: async (role, input, { signal }) => {
      asked.push({ signal, corrections: input.corrections });
      if (asked.length === 1) await later(1000);
      return { text: "Done" };
    },
  });
  w.type("Write a note");
  await until(() => asked.length === 1);
  await w.speak("The red one first");
  await until(() => w.state("Write a note") === "done");
  assert.equal(asked[0].signal.aborted, true);
  assert.deepEqual(asked[1].corrections, ["The red one first"]);
  assert.equal(w.tasks.list().length, 1);
});

test("CTL-9 in a room where people talk on, a thought still comes to its end", async () => {
  let asked = 0;
  const w = unsorted({
    think: async () => {
      asked++;
      await later(30);
      return { steps: [press(`Step ${asked}`)] };
    },
  });
  w.type("Go");
  for (let i = 0; i < 12 && !w.did.length; i++) {
    await w.speak(`Something else ${i}`);
    await later(12);
  }
  assert.ok(w.did.length, "nothing was ever done");
  await w.tasks.stop();
});

for (const [risk, isWaitedFor] of [
  [0, false],
  [1, true],
])
  test(`CTL-9 a step with risk ${risk} that hangs ${isWaitedFor ? "is" : "isn’t"} waited for when words come`, async () => {
    let thoughts = 0;
    const slow = { ...actions[0], name: "find_person", risk, lock: "none" };
    const open = Promise.withResolvers();
    const w = unsorted({
      think: () =>
        ++thoughts === 1
          ? { steps: [{ action: "find_person", effect: "none" }] }
          : { text: "Done" },
      gate: {
        actions: () => [...actions.filter((a) => a.name !== slow.name), slow],
        perform: () => open.promise,
      },
    });
    w.type("Write to Piju");
    await until(() => thoughts === 1);
    await later(5);
    await w.speak("Open the browser first");
    await later(20);
    assert.equal(thoughts, isWaitedFor ? 1 : 2);
    open.resolve({ status: "done", message: "", ms: 1 });
    await until(() => w.state("Write") === "done");
  });

test("CTL-14 a question of macOS during a step is said at once, and gone after it", async () => {
  let asks = "Your Mac asks something";
  const open = Promise.withResolvers();
  let thoughts = 0;
  const w = unsorted({
    limits: { watch: 5 },
    eyes: { macAsks: async () => asks },
    think: () =>
      ++thoughts === 1 ? { steps: [press("One")] } : { text: "Done" },
    gate: { perform: () => open.promise },
  });
  w.type("Go");
  await until(() => w.states.at(-1)?.text === asks);
  asks = null;
  await until(() => w.states.at(-1).text !== "Your Mac asks something");
  open.resolve({ status: "done", message: "", ms: 1 });
  await until(() => w.state("Go") === "done");
});

test("CTL-10 beside a paused task new words are a new task", async () => {
  const w = unsorted({
    think: (role, { request }) =>
      request.startsWith("First")
        ? later(1000).then(() => ({}))
        : { text: "Done" },
  });
  w.type("First job");
  await until(() => w.state("First") === "running");
  await w.tasks.pause("voice");
  await later(2);
  await w.speak("Look up the weather");
  await until(() => w.state("Look up the weather") === "done");
  assert.equal(w.state("First"), "paused");
});
