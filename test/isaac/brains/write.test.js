const { test } = require("node:test");
const assert = require("node:assert/strict");
const { brainsWith } = require("./services");

const models = {
  fast: { connection: "anthropic", model: "claude-fast", thinking: "quick" },
  deep: { connection: "openai", model: "gpt-deep", thinking: "quick" },
};
const question = { system: "Word this.", text: "a list" };

test("REC-4 write() sends only its own words to the Deep model, says to whom, and books it", async () => {
  const { brains, calls, personal, commands } = await brainsWith(
    () => ({ text: "Better words" }),
    { keys: ["anthropic", "openai"], settings: { models } },
  );
  assert.deepEqual(await brains.writer(), {
    service: "OpenAI",
    model: "gpt-deep",
  });
  assert.equal(calls.length, 0);
  assert.equal(await brains.write(question), "Better words");
  assert.equal(calls.length, 1);
  const sent = JSON.stringify(calls[0].body);
  assert.match(sent, /Word this/);
  assert.match(sent, /a list/);
  assert.doesNotMatch(sent, /image|"tools":\[\{/);
  const asked = [...personal.calls, ...commands.calls].map(([name]) => name);
  assert.ok(!asked.includes("context") && !asked.includes("tools"));
  const { usd, unknown } = await brains.cost({});
  assert.ok(usd + unknown > 0);
});

test("CST-3 write() asks first when the monthly limit is reached, and nothing is sent after a no", async () => {
  const { brains, calls, gate } = await brainsWith(() => ({ text: "x" }), {
    settings: { models, monthlyLimit: 0 },
    keys: ["anthropic", "openai"],
    answer: { answer: "no", by: "click", askId: "a", startedAt: 1, endedAt: 1 },
  });
  await assert.rejects(() => brains.write(question), { code: "over_limit" });
  assert.equal(calls.length, 0);
  assert.ok(gate.calls.some(([name]) => name === "ask"));
});

test("REC-4 without an AI there is no writer", async () => {
  const { brains } = await brainsWith(() => ({}), { keys: [] });
  assert.equal(await brains.writer(), null);
  await assert.rejects(() => brains.write(question), { code: "not_connected" });
});
