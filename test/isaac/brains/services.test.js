const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { brainsWith, input, json, sse, view } = require("./services");

const step = { action: "press", ref: 3, effect: "none" };
const press = {
  calls: { act: { steps: [step] } },
  usage: { fresh: 1000, read: 1500, write: 200, out: 80 },
};
const use = (connection, model, thinking) => ({ connection, model, thinking });
const counts = { newIn: 1000, cacheRead: 1500, cacheWrite: 200, out: 80 };

test("BRN-3 Claude, through Anthropic's own address", async () => {
  const { brains, calls } = await brainsWith(() => ({
    ...press,
    text: "Pressing it.",
  }));
  const reply = await brains.think("fast", input());
  const [{ url, headers, body }] = calls;
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(headers["x-api-key"], "anthropic-key");
  assert.equal(headers["anthropic-version"], "2026-10-21");
  assert.deepEqual([body.model, body.stream], ["claude-haiku-5-5", true]);
  assert.equal(body.tools[0].input_schema.type, "object");
  // Claude clicks better if the words come before the picture.
  const [text, image] = body.messages[0].content;
  assert.deepEqual(image.source, {
    type: "base64",
    media_type: "image/png",
    data: "iVBORw==",
  });
  assert.equal(text.type, "text");
  assert.deepEqual(reply.steps, [step]);
  assert.equal(reply.text, undefined, "words beside a step are its own");
  assert.deepEqual(body.tool_choice, { type: "any" });
  assert.deepEqual(reply.usage, {
    connection: "anthropic",
    model: "claude-haiku-5-5",
    role: "fast",
    taskId: "t1",
    ...counts,
  });
});

test("BRN-3 Google", async () => {
  const { brains, calls } = await brainsWith(() => press, { keys: ["google"] });
  const reply = await brains.think("fast", input());
  const [{ url, headers, body }] = calls;
  assert.equal(
    url,
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  );
  assert.equal(headers.authorization, "Bearer google-key");
  assert.deepEqual(
    [body.model, body.reasoning_effort],
    ["gemini-3.5-flash-lite", "minimal"],
  );
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.messages[0].role, "system");
  assert.match(body.messages[0].content, /from 0 to 1000/);
  assert.equal(
    body.messages[1].content[0].image_url.url,
    "data:image/png;base64,iVBORw==",
  );
  assert.equal(body.tools[0].function.name, "act");
  assert.deepEqual(reply.steps, [step]);
  assert.deepEqual(reply.usage.newIn, 1000);
});

test("BRN-3 Google's hidden thinking counts as output", async () => {
  const { brains } = await brainsWith(
    () =>
      sse([
        {
          choices: [{ delta: { content: "Hi" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 45 },
        },
      ]),
    { keys: ["google"] },
  );
  assert.equal((await brains.think("fast", input())).usage.out, 35);
});

test("BRN-3 OpenAI", async () => {
  const { brains, calls } = await brainsWith(() => press, { keys: ["openai"] });
  const reply = await brains.think("fast", input());
  const [{ url, headers, body }] = calls;
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(headers.authorization, "Bearer openai-key");
  assert.deepEqual(
    [body.model, body.reasoning],
    ["gpt-6-luna", { effort: "low" }],
  );
  assert.equal(body.input[0].content[0].detail, "original");
  assert.deepEqual(reply.steps, [step]);
  assert.deepEqual(reply.usage, {
    connection: "openai",
    model: "gpt-6-luna",
    role: "fast",
    taskId: "t1",
    ...counts,
  });
});

test("BRN-3 OpenRouter, with its own figure for the cost", async () => {
  const { brains, calls } = await brainsWith(
    () => ({ ...press, cost: 0.0123 }),
    { keys: ["openrouter"] },
  );
  const reply = await brains.think("fast", input());
  const [{ url, body }] = calls;
  assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
  assert.deepEqual(
    [body.model, body.reasoning],
    ["anthropic/claude-haiku-5.5", { effort: "none" }],
  );
  assert.deepEqual(body.messages[0].content.at(-1).cache_control, {
    type: "ephemeral",
  });
  assert.equal(reply.usage.chargedUsd, 0.0123);
});

test("BRN-3 any server in OpenAI's format, such as Ollama, without a key", async () => {
  const settings = {};
  const { brains, calls } = await brainsWith(
    // It doesn't stream and leaves the index and the reason out where it can.
    () =>
      json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "a",
                  function: {
                    name: "act",
                    arguments: JSON.stringify({ steps: [step] }),
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
    { keys: [], settings },
  );
  const { id, ready } = await brains.connect({
    name: "Ollama",
    address: "http://localhost:11434/v1/",
  });
  assert.equal(ready, true);
  settings.models = { fast: use(id, "qwen3-vl:8b") };
  const reply = await brains.think("fast", input());
  assert.equal(calls[0].url, "http://localhost:11434/v1/chat/completions");
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[0].redirect, "error");
  assert.deepEqual(reply.steps, [step]);
  assert.deepEqual(await brains.cost({}), { usd: 0, unknown: 1, planCalls: 0 });
});

test("BRN-3 a long answer in many small pieces arrives whole", async () => {
  const pieces = 8000;
  const { brains } = await brainsWith(
    () =>
      sse([
        ...Array.from({ length: pieces }, (_, i) => ({
          type: "response.output_text.delta",
          item_id: "msg_" + "0".repeat(48),
          obfuscation: "x".repeat(16),
          sequence_number: i,
          delta: "word ",
        })),
        { type: "response.completed", response: {} },
      ]),
    { keys: ["openai"] },
  );
  const { text } = await brains.think("fast", input());
  assert.equal(text.length, 5 * pieces - 1);
});

test("BRN-9 the conversation stands first and can be cached, for every service", async () => {
  const talk = "[10:00] PERSON  Hello";
  const say = (body) => JSON.stringify(body.messages ?? body.input);
  for (const [keys, place] of [
    [["anthropic"], (b) => b.messages[0].content[0]],
    [["google"], (b) => b.messages[1].content[0]],
    [["openai"], (b) => b.input[0].content[0]],
    [["openrouter"], (b) => b.messages[1].content[0]],
  ]) {
    const { brains, calls } = await brainsWith(() => press, { keys });
    await brains.think("fast", input({ talk }));
    await brains.think("fast", input({ epoch: 1, view: view({ frameId: 2 }) }));
    const [first, second] = calls.map((c) => c.body);
    assert.match(place(first).text, /YOUR MEMORY[\s\S]*Hello/, keys[0]);
    if (["anthropic", "openrouter"].includes(keys[0]))
      assert.deepEqual(place(first).cache_control, { type: "ephemeral" });
    assert.doesNotMatch(say(second), /YOUR MEMORY/);
  }
});

test("BRN-9 a service is told to act only where that works", async () => {
  const { mustAct } = require("../../../app/isaac/brains/models");
  assert.equal(mustAct("anthropic", "claude-haiku-5-5", "quick"), true);
  assert.equal(mustAct("anthropic", "claude-haiku-5-5", "normal"), false);
  assert.equal(mustAct("anthropic", "claude-sonnet-5-6", "quick"), false);
  assert.equal(mustAct("openrouter", "anthropic/claude-opus-5.6"), false);
  assert.equal(mustAct("google", "gemini-3.8-flash"), true);
  assert.equal(mustAct("chatgpt", "gpt-6-luna"), false);
  assert.equal(mustAct("own-1", "llama"), false);
});

test("BRN-9 a tool call written as text is asked for again and never an answer", async () => {
  let n = 0;
  const { brains } = await brainsWith(() =>
    n++ ? press : { text: '<invoke name="act"><parameter name="steps">[]' },
  );
  const reply = await brains.think("fast", input());
  assert.equal(reply.text, undefined);
  assert.deepEqual(reply.steps, [step]);
});

test("BRN-9 the note is kept, and the answer is only what done says", async () => {
  const { brains } = await brainsWith(() => ({
    text: "The request is unclear, I will finish.",
    calls: {
      act: {
        note: "Two prices found",
        steps: [{ action: "done", text: "It costs 5.", effect: "none" }],
      },
    },
  }));
  const reply = await brains.think("fast", input());
  assert.equal(reply.note, "Two prices found");
  assert.equal(reply.text, "It costs 5.");
});
