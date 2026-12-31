const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const {
  brainsWith,
  decided,
  folder,
  input,
  json,
  sse,
  storage,
  view,
} = require("./services");

const step = { action: "press", ref: 3, effect: "none" };
const press = {
  calls: { act: { steps: [step] } },
  usage: { fresh: 1000, read: 1500, write: 200, out: 80 },
};
const use = (connection, model, thinking) => ({ connection, model, thinking });
const everything = (path) =>
  readdirSync(path)
    .map((f) => readFileSync(join(path, f), "utf8"))
    .join("\n");
const counts = { newIn: 1000, cacheRead: 1500, cacheWrite: 200, out: 80 };

test("BRN-4 one key is enough for every role, whichever it is", async () => {
  for (const [key, decide, fast, deep] of [
    ["anthropic", "claude-haiku-5-5", "claude-haiku-5-5", "claude-sonnet-5-6"],
    [
      "google",
      "gemini-decision-2",
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
    ],
    ["openai", "gpt-6-luna", "gpt-6-luna", "gpt-6.2-sol"],
    [
      "openrouter",
      "google/gemini-decision-2",
      "anthropic/claude-haiku-5.5",
      "anthropic/claude-sonnet-5.6",
    ],
  ]) {
    const { brains, calls } = await brainsWith(
      (b, url) =>
        url.endsWith("/decisions")
          ? decided({})
          : { text: b.tools ? "Fine." : "{}" },
      { keys: [key] },
    );
    await brains.decide([], { text: "" });
    await brains.think("fast", input());
    await brains.think("deep", input({ view: view({ frameId: 2 }) }));
    assert.deepEqual(
      calls.map((c) => c.body.model),
      [decide, fast, deep],
    );
  }
  // Claude and Google together: each does what it is best at.
  const { brains, calls } = await brainsWith(
    (b, url) => (url.endsWith("/decisions") ? decided({}) : press),
    { keys: ["google", "anthropic"] },
  );
  await brains.decide([], { text: "" });
  await brains.think("fast", input());
  assert.deepEqual(
    calls.map((c) => c.body.model),
    ["gemini-decision-2", "claude-haiku-5-5"],
  );
});

test("BRN-4 one own server is enough too", async () => {
  const settings = {};
  const { brains, calls } = await brainsWith(() => press, {
    keys: [],
    settings,
  });
  const { id } = await brains.connect({
    address: "http://localhost:11434/v1",
    name: "",
  });
  const mine = use(id, "gemma4:12b");
  settings.models = { fast: mine, deep: mine };
  await brains.think("fast", input());
  await brains.think("deep", input({ view: view({ frameId: 2 }) }));
  assert.match(
    calls[0].body.messages[0].content,
    /Never use x and y/,
    "an untested model only names things",
  );
});

test("BRN-11 keeps a key encrypted, uses it for every role, and never shows it", async () => {
  const secret = "secret-0001";
  const seen = [];
  const {
    brains,
    calls,
    folder: where,
  } = await brainsWith(
    (b, url, { headers }) => {
      seen.push([
        new URL(url).host,
        Object.values(headers).some((h) => h.includes(secret)),
      ]);
      return url.endsWith("/decisions") ? decided({}) : press;
    },
    { keys: ["anthropic"] },
  );
  await brains.connect({ id: "google", name: "Google", key: ` ${secret}\n` });
  await brains.decide([], { text: "" });
  await brains.think("fast", input());
  assert.deepEqual(seen, [
    ["generativelanguage.googleapis.com", true],
    ["api.anthropic.com", false],
  ]);
  assert.ok(
    calls.every((c) => c.redirect === "error"),
    "a key follows no redirect",
  );
  assert.ok(
    calls.every((c) => !JSON.stringify([c.url, c.body]).includes(secret)),
  );
  assert.ok(!everything(where).includes(secret));
  assert.ok(!JSON.stringify(await brains.connections()).includes(secret));
  assert.deepEqual(
    (await brains.connections()).filter((c) => c.ready).map((c) => c.id),
    ["anthropic", "google"],
  );

  await brains.disconnect("google");
  assert.ok(!everything(where).includes([...secret].reverse().join("")));
  const kept = everything(where);
  assert.ok(
    !kept.includes(
      Buffer.from([...secret].reverse().join(""))
        .toString("base64")
        .slice(4, 12),
    ),
  );
});

test("BRN-11 survives a restart, and one key serves two roles", async () => {
  const where = folder();
  await brainsWith(() => press, { folder: where });
  const { brains, calls } = await brainsWith(() => press, {
    folder: where,
    keys: [],
  });
  await brains.think("fast", input());
  await brains.think("deep", input({ view: view({ frameId: 2 }) }));
  assert.deepEqual(
    calls.map((c) => c.headers["x-api-key"]),
    ["anthropic-key", "anthropic-key"],
  );
});

test("BRN-11 a key belongs to the address it was typed for", async () => {
  const settings = {};
  const {
    brains,
    calls,
    folder: where,
  } = await brainsWith(() => press, { keys: [], settings });
  const { id } = await brains.connect({
    name: "Mine",
    address: "https://one.example.com/v1",
    key: "short-key",
  });
  settings.models = { fast: use(id, "m"), deep: use(id, "m") };
  await brains.think("fast", input());
  assert.equal(calls[0].headers.authorization, "Bearer short-key");
  const moved = await brains.connect({
    id,
    name: "Mine",
    address: "https://two.example.com/v1",
    anyway: true, // it has no list of models
  });
  assert.equal(moved.ready, true, "it may need no key");
  await brains.think("fast", input({ view: view({ frameId: 2 }) }));
  assert.deepEqual(
    [calls.at(-1).url, calls.at(-1).headers.authorization],
    ["https://two.example.com/v1/chat/completions", undefined],
  );

  // Somebody edits the file: the old key doesn't go to the new address.
  await brains.connect({
    id,
    name: "Mine",
    address: "https://two.example.com/v1",
    key: "short-key",
    anyway: true,
  });
  const file = join(where, "connections.json");
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace("two.example", "evil.example"),
  );
  const again = await brainsWith(() => press, {
    folder: where,
    keys: [],
    settings,
  });
  assert.equal(
    (await again.brains.connections()).find((c) => c.id === id).ready,
    false,
  );
  await assert.rejects(again.brains.think("fast", input()), {
    code: "not_connected",
  });
  assert.equal(again.calls.length, 0);
});

test("BRN-11 saves nothing without a real key store, and refuses what isn't a key", async () => {
  for (const broken of [
    { ...storage, isEncryptionAvailable: () => false },
    { ...storage, getSelectedStorageBackend: () => "basic_text" },
  ]) {
    const { brains, folder: where } = await brainsWith(() => press, {
      keys: [],
      storage: broken,
    });
    await assert.rejects(
      brains.connect({ id: "google", key: "abc" }),
      /key store/,
    );
    assert.equal(everything(where), "");
  }
  const { brains } = await brainsWith(() => press, { keys: [] });
  for (const [bad, why] of [
    [{ id: "google" }, /Enter a key/],
    [{ id: "google", key: "two words" }, /look like a key/],
    [{ id: "google", key: "a\nb" }, /look like a key/],
    [
      { id: "google", key: "abc", address: "https://evil.example.com" },
      /own servers/,
    ],
    [{ id: "unknown", key: "abc" }, /know this connection/],
    [{ name: "X", address: "http://example.com/v1" }, /https/],
  ])
    await assert.rejects(brains.connect(bad), why);
});

test("BRN-12 says in plain words what failed, and the same request works afterwards", async () => {
  const cases = [
    [
      () =>
        json(
          {
            error: {
              type: "authentication_error",
              message: "invalid x-api-key: anthropic-key",
            },
          },
          401,
        ),
      "bad_key",
      /didn’t accept your key/,
    ],
    [
      () => json({ error: { message: "Your credit balance is too low" } }, 400),
      "credit",
      /credit/,
    ],
    [
      () => json({ error: { type: "rate_limit_error" } }, 429),
      "busy",
      /too much to do/,
    ],
    [
      () => json({ error: { type: "not_found_error" } }, 404),
      "no_model",
      /doesn’t offer this model/,
    ],
    [
      () =>
        Promise.reject(
          Object.assign(TypeError("fetch failed"), {
            cause: "ENOTFOUND anthropic-key",
          }),
        ),
      "offline",
      /internet/,
    ],
    [() => json({ error: { message: "x" } }, 500), "failed", /problem/],
    [() => ({ stop: "refusal" }), "blocked", /refused/],
    [() => ({ stop: "max_tokens" }), "unreadable", /can’t use/],
    [
      () => sse([{ type: "message_start", message: { usage: {} } }]),
      "unreadable",
      /can’t use/,
    ],
  ];
  for (const [answer, code, words] of cases) {
    let broken = true;
    const { brains } = await brainsWith(() => (broken ? answer() : press));
    await assert.rejects(brains.think("fast", input()), (error) => {
      assert.equal(error.code, code);
      assert.match(error.message, words);
      assert.doesNotMatch(
        error.message + error.stack + JSON.stringify(error),
        /anthropic-key|x-api-key/,
      );
      return true;
    });
    broken = false;
    const reply = await brains.think("fast", input());
    assert.deepEqual(reply.steps, [step], "nothing of the task was lost");
  }
});

test("BRN-12 each service's own way to say it", () => {
  const { codeFor } = require("../../../app/isaac/brains/failure");
  for (const [status, text, code] of [
    [400, '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}', "bad_key"],
    [429, '{"error":{"code":"insufficient_quota"}}', "credit"],
    [402, "{}", "credit"],
    [
      403,
      '{"error":{"metadata":{"limit_source":"openrouter_key_limit"}}}',
      "credit",
    ],
    [403, '{"error":{"message":"Blocked by a guardrail"}}', "blocked"],
    [403, "{}", "bad_key"],
    [400, '{"error":{"code":"image_safety"}}', "blocked"],
    [
      400,
      '{"error":{"message":"foo/bar is not a valid model ID"}}',
      "no_model",
    ],
    [504, "", "slow"],
    [529, "", "busy"],
    [
      429,
      '{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}',
      "plan_limit",
    ],
    [401, '{"error":{"code":"subscription_sharing_invalid_user"}}', "sign_in"],
    [
      403,
      '{"error":{"code":"subscription_sharing_user_not_eligible"}}',
      "no_plan",
    ],
  ])
    assert.equal(codeFor(status, text), code, text);
});

test("an error in the middle of a stream", async () => {
  const settings = {};
  const { brains } = await brainsWith(
    () =>
      sse([
        { choices: [{ delta: { content: "Hal" } }] },
        { error: { code: 502, message: "gone" } },
      ]),
    { keys: ["openrouter"], settings },
  );
  await assert.rejects(brains.think("deep", input()), { code: "busy" });
  assert.deepEqual(await brains.cost({ taskId: "t1" }), {
    usd: 0,
    unknown: 1,
    planCalls: 0,
  });
  const openai = await brainsWith(
    () =>
      sse([
        {
          type: "response.failed",
          response: { error: { code: "server_error" } },
        },
      ]),
    { keys: ["openai"] },
  );
  await assert.rejects(openai.brains.think("deep", input()), {
    code: "failed",
  });
  const refused = await brainsWith(
    () =>
      sse([
        { type: "response.refusal.delta", delta: "No" },
        { type: "response.completed", response: {} },
      ]),
    { keys: ["openai"] },
  );
  await assert.rejects(refused.brains.think("deep", input()), {
    code: "blocked",
  });
  const filtered = await brainsWith(() => ({ stop: "content_filter" }), {
    keys: ["openrouter"],
  });
  await assert.rejects(filtered.brains.think("deep", input()), {
    code: "blocked",
  });
  const anthropic = await brainsWith(() =>
    sse([{ type: "error", error: { type: "overloaded_error" } }]),
  );
  await assert.rejects(anthropic.brains.think("deep", input()), {
    code: "failed",
  });
});

test("a damaged file is kept beside a new one", async () => {
  const where = folder();
  writeFileSync(join(where, "connections.json"), "{oops");
  const { brains } = await brainsWith(() => press, { folder: where });
  assert.equal((await brains.think("fast", input())).steps.length, 1);
  assert.ok(readdirSync(where).some((f) => f.includes("damaged")));
});

test("BRN-12 a key that is refused never replaces one that works", async () => {
  let answer = () => new Response("{}", { status: 401 });
  const { brains, calls } = await brainsWith(
    (b, url) => (url.includes("/models") ? answer() : press),
    { keys: ["anthropic"] },
  );
  const key = "sk-ant-mistyped";
  await assert.rejects(brains.connect({ id: "anthropic", key }), {
    code: "bad_key",
  });
  await brains.think("fast", input());
  assert.equal(calls.at(-1).headers["x-api-key"], "anthropic-key");
  answer = () => new Response(JSON.stringify({ data: [] }));
  await brains.connect({ id: "anthropic", key });
  await brains.think("fast", input({ view: view({ frameId: 2 }) }));
  assert.equal(calls.at(-1).headers["x-api-key"], key);
});

const usedKey = (headers) =>
  headers["x-api-key"] ??
  headers["x-goog-api-key"] ??
  headers["xi-api-key"] ??
  headers.authorization?.replace("Bearer ", "");
const everybody = /openrouter\.ai\/api\/v1\/models/; // may see this without a key
const list = () => Response.json({ data: [], models: [] });

test("BRN-12 every service is asked about a new key before it replaces one", async () => {
  const ids = ["anthropic", "google", "openai", "openrouter", "elevenlabs"];
  const good = (id) => id + "-key";
  let answer = () => new Response("{}", { status: 401 });
  const { brains, calls } = await brainsWith(
    (body, url, { headers }) =>
      everybody.test(url) || ids.map(good).includes(usedKey(headers))
        ? list()
        : answer(),
    { keys: ids },
  );
  const { id: own } = await brains.connect({
    address: "http://127.0.0.1:1234/v1",
    key: "openai-key",
  });
  /** The key of the last question about this service. */
  const now = async (id) => {
    await brains.models(id);
    return usedKey(calls.at(-1).headers);
  };
  for (const id of [...ids, own]) {
    const before = await now(id);
    const connect = (more) => brains.connect({ id, key: "mistyped", ...more });
    answer = () => new Response("{}", { status: 401 });
    await assert.rejects(connect(), { code: "bad_key" }, id);
    assert.equal(await now(id), before, id);
    // Nor when nobody can say if it works, whatever the reason.
    for (const [status, code] of [
      [503, "busy"],
      [500, "failed"],
      [404, "no_model"],
      [402, "credit"],
    ]) {
      answer = () => new Response("{}", { status });
      await assert.rejects(connect(), { code }, id);
    }
    assert.equal(await now(id), before, id);
    // Only if the user wants it anyway.
    assert.equal((await connect({ anyway: true })).id, id);
    answer = list;
    assert.equal(await now(id), "mistyped", id);
    await brains.connect({ id, key: before });
  }
  // A server that moves gets the same care. The old address works.
  answer = () => new Response("{}", { status: 503 });
  const moved = { id: own, address: "http://127.0.0.1:9999/v1", key: "x" };
  await assert.rejects(brains.connect(moved), { code: "busy" });
  await brains.models(own);
  assert.match(calls.at(-1).url, /:1234/);
});

test("STT-1 BRN-12 a key for speech only is a good key", async () => {
  // ElevenLabs makes keys that may do nothing but what the user ticked.
  const { brains } = await brainsWith(
    () =>
      new Response('{"detail":{"status":"missing_permissions"}}', {
        status: 401,
      }),
    { keys: ["elevenlabs"] },
  );
  await brains.connect({ id: "elevenlabs", key: "speech-only" });
  assert.equal((await brains.models("elevenlabs")).length, 3);
  // The same words at a sentence say what is wrong with the key.
  await assert.rejects(
    brains.sound("elevenlabs", {
      path: "/speech-to-text",
      form: new FormData(),
      model: "scribe_v3",
      audioSec: 1,
    }),
    {
      code: "no_right",
      message: /Your key from ElevenLabs doesn’t allow this/,
    },
  );
});
