const { test } = require("node:test");
const assert = require("node:assert/strict");
const { chmodSync } = require("node:fs");
const { dollars } = require("../../../app/isaac/brains/prices");
const { brainsWith, input, view } = require("./services");

const may = Date.parse("2026-12-26T10:00:00Z");
const used = (
  connection,
  model,
  newIn,
  out = 0,
  cacheRead = 0,
  cacheWrite = 0,
) => ({
  connection,
  model,
  role: "fast",
  newIn,
  cacheRead,
  cacheWrite,
  out,
});
const press = {
  calls: {
    act: { steps: [{ action: "press", ref: 3, effect: "none" }] },
  },
};
const said = (answer, lasts) => ({
  askId: "a1",
  answer,
  lasts,
  by: "click",
  startedAt: 1,
  endedAt: 2,
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("CST-1 counts new, cached, saved and written tokens at their own prices", () => {
  // Haiku 5.5: 0.10 in, 0.50 out, 0.01 from the cache, 0.125 into it, per million.
  near(
    dollars(
      used("anthropic", "claude-haiku-5-5", 10_000, 1_000, 50_000, 4_000),
      may,
    ),
    0.001 + 0.0005 + 0.0005 + 0.0005,
  );
  // Above 100,000 tokens read, the whole request costs more.
  near(
    dollars(used("anthropic", "claude-haiku-5-5", 100_001), may),
    100_001 * 0.5e-6,
  );
  near(dollars(used("anthropic", "claude-haiku-5-5", 100_000), may), 0.01);
  near(
    dollars(used("openai", "gpt-6-luna", 300_000, 1_000), may),
    0.06 + 0.00075,
  );
  // The date of a build changes nothing, and a new price starts on its day.
  near(dollars(used("anthropic", "claude-haiku-4-5-20251001", 1e6), may), 1);
  near(dollars(used("google", "gemini-3.8-flash", 1e6), may), 0.75);
  near(
    dollars(
      used("google", "gemini-3.8-flash", 1e6),
      Date.parse("2027-01-01T00:00:00Z"),
    ),
    1.5,
  );
  // What the service itself charged comes first, also if it is nothing.
  assert.equal(
    dollars({ ...used("openrouter", "x/y", 5), chargedUsd: 0.2 }, may),
    0.2,
  );
  assert.equal(
    dollars({ ...used("openrouter", "x/free", 5), chargedUsd: 0 }, may),
    0,
  );
});

test("CST-1 shows the cost after each request, and totals per conversation, playbook and month", async () => {
  let now = may;
  const { brains, folder: where } = await brainsWith(
    () => ({ ...press, usage: { fresh: 10_000, out: 1_000 } }),
    { now: () => now },
  );
  const told = [];
  const off = brains.on("usage", (u) => told.push(u.newIn));
  const ask = (taskId, playbookId, frameId) =>
    brains.think(
      "fast",
      input({ taskId, playbookId, view: view({ frameId }) }),
    );
  await ask("t1", "mail", 1);
  await ask("t1", "mail", 2);
  await ask("t2", undefined, 3);
  off();
  now = Date.parse("2027-01-15T10:00:00Z");
  await ask("t3", "mail", 4);
  assert.deepEqual(told, [10_000, 10_000, 10_000]);
  const one = 0.0015;
  const usd = async (query) => (await brains.cost(query)).usd;
  near(await usd({ taskId: "t1" }), 2 * one);
  near(await usd({ playbookId: "mail" }), 3 * one);
  near(await usd({ playbookId: "mail", month: "2026-12" }), 2 * one);
  near(await usd({ month: "2026-12" }), 3 * one);
  near(await usd({}), 4 * one);
  assert.deepEqual(await brains.cost({ taskId: "never" }), {
    usd: 0,
    unknown: 0,
    planCalls: 0,
  });
  const again = await brainsWith(() => press, {
    folder: where,
    now: () => now,
  });
  near((await again.brains.cost({ month: "2026-12" })).usd, 3 * one);
});

test("CST-1 also counts the loser of a race and speech", async () => {
  const { brains } = await brainsWith(() => press);
  await brains.book({
    ...used("google", "gemini-transcribe", 0),
    role: "speech",
    audioSec: 12,
    taskId: "t1",
  });
  assert.deepEqual(await brains.cost({ taskId: "t1" }), {
    usd: 0,
    unknown: 1,
    planCalls: 0,
  });
  await brains.book({
    ...used("google", "x", 0),
    role: "speech",
    audioSec: 12,
    chargedUsd: 0.01,
    taskId: "t1",
  });
  assert.deepEqual(await brains.cost({ taskId: "t1" }), {
    usd: 0.01,
    unknown: 1,
    planCalls: 0,
  });
});

test("CST-2 says that a price is unknown, never $0", async () => {
  assert.equal(dollars(used("anthropic", "claude-new-9", 100), may), null);
  assert.equal(dollars(used("server-1", "claude-haiku-5-5", 100), may), null);
  assert.equal(
    dollars(used("anthropic", "claude-haiku-5-5", 0), may),
    null,
    "it said no counts",
  );
  assert.equal(dollars(used("anthropic", "toString", 9), may), null);
  const { brains } = await brainsWith(() => press, {
    settings: {
      models: { fast: { connection: "anthropic", model: "claude-new-9" } },
    },
  });
  await brains.think("fast", input());
  assert.deepEqual(await brains.cost({ taskId: "t1" }), {
    usd: 0,
    unknown: 1,
    planCalls: 0,
  });
});

test("CST-3 there is no limit until someone sets one, then it pauses and asks", async () => {
  const settings = {};
  const { brains, calls, gate } = await brainsWith(() => press, { settings });
  gate.next("ask", { answer: said("no", "once") });
  const told = [];
  brains.on("limit", (...args) => told.push(args));
  await brains.book(used("anthropic", "claude-sonnet-5-6", 10e6)); // $20
  await brains.think("fast", input());
  assert.equal(gate.calls.filter(([n]) => n === "ask").length, 0);
  settings.monthlyLimit = 21;
  await brains.book(used("anthropic", "claude-sonnet-5-6", 1e6));
  assert.equal(told.length, 1);
  assert.equal(told[0][1], 21);

  const sent = calls.length;
  await assert.rejects(
    brains.think("fast", input({ view: view({ frameId: 2 }) })),
    { code: "over_limit" },
  );
  assert.equal(calls.length, sent, "nothing was sent");
  const [, question] = gate.calls.find(([n]) => n === "ask");
  assert.equal(question.kind, "over_limit");
  assert.deepEqual(question.offers, ["today"]);
  assert.deepEqual(question.receipt[1], {
    label: "Your limit",
    value: "$21.00",
  });
});

test("CST-3 yes counts for this task, or for today", async () => {
  let now = may;
  const { brains, gate } = await brainsWith(() => press, {
    settings: { monthlyLimit: 1 },
    now: () => now,
  });
  await brains.book(used("anthropic", "claude-sonnet-5-6", 1e6));
  const asked = () => gate.calls.filter(([n]) => n === "ask").length;
  let frameId = 0;
  const go = (taskId) =>
    brains.think("fast", input({ taskId, view: view({ frameId: ++frameId }) }));
  gate.next("ask", { answer: said("yes", "once") });
  await go("t1");
  await go("t1");
  assert.equal(asked(), 1);
  gate.next("ask", { answer: said("yes", "today") });
  await go("t2");
  await go("t3");
  assert.equal(asked(), 2);
  now += 24 * 3600_000;
  gate.next("ask", { answer: said("no", "once") });
  await assert.rejects(go("t4"), { code: "over_limit" });
  // The decision model costs money too.
  assert.deepEqual(await brains.decide([], { text: "" }), { failed: "limit" });
  now = Date.parse("2027-01-02T10:00:00Z");
  await go("t5");
  assert.equal(asked(), 3, "a new month starts at zero");
});

test("a full or locked disk doesn't cost the answer", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root can write everywhere");
  const { brains, folder: where } = await brainsWith(() => press);
  chmodSync(where, 0o500);
  t.after(() => chmodSync(where, 0o700));
  assert.equal((await brains.think("fast", input())).steps.length, 1);
});
