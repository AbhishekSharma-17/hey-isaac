// The list of the work that the card shows.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, press, until } = require("./setup");
const { nextTodo } = require("../../../app/isaac/tasks/shown");

const marks = { done: "+", doing: ">", todo: "-", failed: "x", skipped: "o" };
const read = (list) => list?.map((s) => marks[s.status] + s.label).join(" ");

test("ASK-4 the card's list follows the model from part to part", async () => {
  const seen = [];
  const todo = ["Open WhatsApp", "Find Piju", "Write"];
  const rounds = [
    { todo, part: "1", steps: [press("One")] },
    { part: "2", steps: [press("Two")] },
    { steps: [press("Three")] },
    { part: "3", text: "Done" },
  ];
  const w = world({
    think: () => {
      seen.push(read(w.task("Write")?.list));
      return rounds[seen.length - 1];
    },
  });
  w.type("Write to Piju");
  await until(() => w.state("Write") === "done");
  assert.deepEqual(seen, [
    undefined,
    ">Open WhatsApp -Find Piju -Write",
    "+Open WhatsApp >Find Piju -Write",
    "+Open WhatsApp >Find Piju -Write",
  ]);
  assert.equal(read(w.task("Write").list), "+Open WhatsApp +Find Piju +Write");
});

test("ASK-4 without a list the card has what was done", async () => {
  let round = 0;
  const w = world({
    think: () =>
      ++round < 3 ? { steps: [press(`Button ${round}`)] } : { text: "Done" },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(w.task("Go").list.length, 2);
  assert.ok(w.task("Go").list.every((s) => s.status === "done"));
});

test("a part that isn't on the list changes nothing", () => {
  const old = { parts: ["a", "b"], at: 1 };
  for (const part of [undefined, "0", "3", "x", "1.5"])
    assert.deepEqual(nextTodo(old, { part }), old);
  assert.equal(nextTodo(null, { part: "1" }), null);
  assert.deepEqual(nextTodo(old, { todo: ["c", "d"] }), {
    parts: ["c", "d"],
    at: 0,
  });
});
