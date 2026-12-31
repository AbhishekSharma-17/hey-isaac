// The log says how long things took and where a mistake was, and nothing private.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, rm, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createLog } = require("../../app/isaac/log");

async function setup(t) {
  const folder = await mkdtemp(join(tmpdir(), "isaac-log-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, "isaac.log");
  const log = createLog({ file });
  const lines = async () => {
    await log.write("end");
    const all = (await readFile(file, "utf8")).trim().split("\n");
    return all.map((line) => JSON.parse(line)).slice(0, -1);
  };
  return { file, log, lines };
}

test("the log has times, actions and codes, and nothing that was said, seen or typed", async (t) => {
  const { log, lines, file } = await setup(t);
  const secret = "made-up private words";
  const steps = [{ action: "type", text: secret, effect: "none" }];
  const brains = log.timed("brains", {
    think: async () => ({ steps, note: secret }),
    decide: async () => {
      throw Object.assign(Error(secret), { code: "slow" });
    },
    list: () => "now",
  });
  assert.deepEqual(
    (await brains.think("fast", { request: secret })).steps,
    steps,
  );
  await assert.rejects(brains.decide([{ name: "kind", ask: secret }], secret));
  assert.equal(brains.list(), "now"); // what isn't in the log stays as it was
  const gate = log.timed("gate", { perform: async () => ({ status: "done" }) });
  await gate.perform({ taskId: "t1", step: steps[0] });
  const answers = [
    { held: "unchecked", message: "Another window covers this one" },
    { held: "ask_app", message: secret },
  ];
  const eyes = log.timed("eyes", { capture: async () => answers.shift() });
  await eyes.capture();
  await eyes.capture();
  log.trouble(Error(secret));
  log.trouble(new SyntaxError(`Unexpected token in ${secret}`));
  const [think, decide, perform, covered, asks, trouble] = await lines();
  assert.deepEqual([think.what, think.steps], ["brains.think", ["type"]]);
  assert.deepEqual([decide.error, decide.asks], ["slow", ["kind"]]);
  assert.deepEqual([perform.action, perform.status], ["type", "done"]);
  assert.match(covered.why, /covers/);
  assert.deepEqual([asks.held, asks.why], ["ask_app", undefined]);
  assert.ok(!Number.isNaN(Date.parse(trouble.at)), "the time stays");
  assert.match(trouble.places[0], /^log\.test\.js:\d+$/);
  assert.ok(!(await readFile(file, "utf8")).includes(secret));
  assert.equal((await stat(file)).mode & 0o077, 0);
});

test("a log that is full begins again, and one that can’t be written holds nothing up", async (t) => {
  const { file, log, lines } = await setup(t);
  await writeFile(file, "x".repeat(1_000_001));
  log.write("new");
  assert.deepEqual(
    (await lines()).map((l) => l.what),
    ["new"],
  );
  assert.equal((await stat(file + ".old")).size, 1_000_001);
  const broken = createLog({ file: join(file, "nowhere") });
  const eyes = broken.timed("eyes", { capture: async () => ({ held: "x" }) });
  assert.deepEqual(await eyes.capture(), { held: "x" });
});
