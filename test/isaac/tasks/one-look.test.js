// A reply that says “and then it is done”: no round only to say so (CTL-22).
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, press, until } = require("./setup");

const done = (more) => ({ action: "done", effect: "none", ...more });
const three = ["One", "Two", "Three"].map((name) => press(name));
const run = async (more) => {
  let rounds = 0;
  const w = world({
    think: () => (
      rounds++,
      rounds === 1
        ? { steps: [...three, done({ expect: "All three are closed" })] }
        : { steps: [done()] }
    ),
    ...more,
  });
  w.type("Close all three");
  await until(() => ["done", "failed"].includes(w.state("Close all")));
  return { w, rounds };
};

test("CTL-22 three steps and the end are one thought, if the end can be seen", async () => {
  const asked = [];
  const { w, rounds } = await run({ checks: (ask) => (asked.push(ask), true) });
  assert.deepEqual([w.whats(), rounds], [["One", "Two", "Three"], 1]);
  assert.deepEqual(asked, ["Is this true now? All three are closed"]);
});

test("CTL-22 if it can't be seen, or nobody knows, the model looks again", async () => {
  for (const answer of [false, null]) {
    const { w, rounds } = await run({ checks: () => answer });
    assert.deepEqual([w.whats().length, rounds], [3, 2]);
  }
});

test("CTL-22 a step that failed is never the end", async () => {
  const perform = ({ step }) =>
    step.words === "Two" ? { status: "failed", message: "Gone" } : {};
  const { w, rounds } = await run({ perform });
  assert.deepEqual([w.whats(), rounds], [["One", "Two"], 2]);
});
