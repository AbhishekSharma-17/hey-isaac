// The real Ear and the real Tasks: words after "Hey Isaac" are always for Isaac.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { standIns } = require("../../../app/isaac/stand-in");
const { ear, say, silence, settle } = require("../ear/voice");
const { until, world } = require("../tasks/setup");

/** The microphone is always on, and a model says that nothing is for Isaac. */
async function listening(settings) {
  const { all, fill } = standIns();
  const w = world({
    ear: all.ear,
    sorts: () => ({ kind: "not_for_me" }),
  });
  const e = ear({ settings, tasks: w.tasks, time: Date.now() - 60_000 });
  fill("ear", e.isaac);
  const answers = [];
  e.isaac.on("Final", async (final) =>
    answers.push(await w.tasks.offer(final)),
  );
  await e.isaac.mic(true);
  await settle(40);
  return { ...e, w, answers };
}

test("MIC-5 with the microphone always on, a sentence with the name is a task and one without is not", async () => {
  const { hear, w, answers } = await listening();
  await hear(say("press the green button"), silence(1300));
  await until(() => answers.length === 1);
  assert.deepEqual(answers, ["pass"]);
  assert.equal(w.tasks.list().length, 0);
  await hear(say("hey isaac press the red button"), silence(1300));
  await until(() => answers.length === 2);
  assert.deepEqual(answers, ["pass", "handled"]);
  assert.equal(w.tasks.list().length, 1);
  assert.match(w.tasks.list()[0].request, /press the red button/);
});
