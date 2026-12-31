const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createOrders } = require("../../../app/isaac/orders");
const { english } = require("../../../app/isaac/personal/texts");
const { final, spoken, world, until } = require("../tasks/setup");

const books = [
  { id: "general", name: "General" },
  { id: "p1", name: "Weekly invoices" },
];
function orders(more) {
  const did = [];
  const say =
    (name) =>
    async (...args) => (did.push([name, ...args]), {});
  const personal = {
    playbooks: () => books,
    run: say("run"),
    open: async (id) => (
      did.push(["open", id]),
      books.find((b) => b.id === id)
    ),
    propose: async ({ text }) =>
      text.startsWith("remember")
        ? { draft: text.slice(9), scope: "general" }
        : null,
    remember: say("remember"),
    ...more,
  };
  const texts = [];
  const asked = [];
  const cleared = [];
  const show = {
    start: (id, taskId) => texts.push(...(taskId ? [taskId] : [])),
    end() {},
    clear: (id) => cleared.push(id),
    append: (id, text) => texts.push(text),
    choose: (doubt, choose) => asked.push({ ...doubt, choose }),
  };
  return {
    ...createOrders({
      personal,
      recordings: { state: () => ({ isOn: false }), ready: async () => null },
      show,
      tr: english,
    }),
    did,
    texts,
    asked,
    cleared,
  };
}

test("MEM-1 a playbook is opened and run by its name, and nothing else is taken", async () => {
  const o = orders();
  assert.equal(await o.obey(final("open weekly invoices")), true);
  assert.equal(await o.obey(final("run weekly invoices for March")), true);
  assert.equal(await o.obey(final("open Mail")), false);
  assert.deepEqual(o.did, [
    ["open", "p1"],
    ["run", "p1", "run weekly invoices for March"],
  ]);
  assert.deepEqual(o.texts, ["You are in “Weekly invoices” now."]);
});

test("a playbook that didn’t start says so", async () => {
  const o = orders({ run: async () => ({ error: "It didn’t start." }) });
  assert.equal(await o.obey(final("run weekly invoices")), true);
  assert.deepEqual(o.texts, ["It didn’t start."]);
});

test("MEM-5 only the click on Save saves a fact", async () => {
  const o = orders();
  assert.equal(await o.obey(final("remember I like tea")), true);
  assert.deepEqual(o.asked[0].choices, ["save", "ignore"]);
  assert.equal(o.asked[0].text, "I like tea");
  await o.asked[0].choose("ignore");
  assert.deepEqual(o.did, []);
  await o.asked[0].choose("save");
  assert.equal(o.did[0][0], "remember");
  assert.deepEqual(o.texts, ["Saved."]);
});

test("a fact that can’t be saved is refused with the reason", async () => {
  const o = orders({ propose: async () => ({ refused: "No passwords." }) });
  assert.equal(await o.obey(final("remember x")), true);
  assert.deepEqual([o.texts, o.asked], [["No passwords."], []]);
});

test("CMD-13 only the newest line of a program is there, with the name of its task", () => {
  const o = orders();
  o.progress({ taskId: "t1", text: "Building" });
  o.progress({ taskId: "t2", text: "Copying" });
  assert.equal(o.cleared.length, 0);
  o.progress({ taskId: "t1", text: "Done" });
  assert.equal(o.cleared.length, 1);
  assert.deepEqual(o.texts, ["t1", "Building", "t2", "Copying", "t1", "Done"]);
});

test("an order from before Stop does nothing until the user says so again", async () => {
  const did = [];
  const w = world({ obeyed: async ({ text }) => (did.push(text), true) });
  const old = spoken("run weekly invoices", { startedAt: Date.now() - 50 });
  await w.tasks.stop("user");
  await w.tasks.offer(old);
  assert.deepEqual(did, []);
  await until(() => /didn’t start this/.test(w.said()));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await w.tasks.offer(final("run weekly invoices"));
  assert.deepEqual(did, ["run weekly invoices"]);
  assert.equal(w.tasks.list().length, 0);
});
