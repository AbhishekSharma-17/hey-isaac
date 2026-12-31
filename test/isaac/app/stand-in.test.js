const { test } = require("node:test");
const assert = require("node:assert/strict");
const { standIns } = require("../../../app/isaac/stand-in");
const { pretend } = require("../pretend/part");

test("a part can be used before it is made, and listeners from before stay", async () => {
  const { all, fill } = standIns();
  const heard = [];
  const off = all.tasks.on("change", (list) => heard.push(list.length));
  const never = all.tasks.on("change", () => heard.push("never"));
  never();
  assert.throws(() => all.tasks.list(), /no tasks yet/);
  const { calls, next, tell, ...tasks } = pretend("tasks");
  fill("tasks", tasks);
  tell("change", []);
  assert.deepEqual(heard, [0]);
  off();
  tell("change", []);
  assert.deepEqual(heard, [0]);
  all.tasks.on("change", () => heard.push("later"));
  tell("change", []);
  assert.deepEqual(heard, [0, "later"]);
  await all.tasks.stop("user");
  assert.ok(calls.some(([name]) => name === "stop"));
});

test("a broken message is refused by a stand-in too", async () => {
  const { all, fill } = standIns();
  const { calls, next, tell, ...tasks } = pretend("tasks");
  fill("tasks", tasks);
  await assert.rejects(async () => all.tasks.offer({ text: 1 }));
});
