const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const {
  brainsWith,
  decided,
  folder,
  input,
  json,
  later,
  textIn,
  view,
} = require("./services");

const step = { action: "press", ref: 3, effect: "none" };
const press = {
  calls: { act: { steps: [step] } },
  usage: { fresh: 1000, read: 1500, write: 200, out: 80 },
};
const use = (connection, model, thinking) => ({ connection, model, thinking });
const counts = { newIn: 1000, cacheRead: 1500, cacheWrite: 200, out: 80 };

test("BRN-3 asks decision models at Google, OpenRouter and OpenAI, and any other for JSON", async () => {
  const questions = [
    {
      name: "kind",
      kind: "choice",
      ask: "Which kind?",
      options: [
        { id: "add", meaning: "More" },
        { id: "queue", meaning: "Later" },
      ],
    },
    { name: "mine", kind: "yesno", ask: "Is it for Isaac?" },
  ];
  const evidence = { text: "and then the other one", picture: view().picture };
  const answers = [
    { name: "kind", value: "queue" },
    { name: "mine", value: true },
  ];
  const noul = {
    kind: { type: "choice", choice: "queue", confidence: 0.9 },
    mine: { type: "noul", noul: 0.8 },
  };
  for (const [key, model, reply, check] of [
    [
      "google",
      "gemini-decision-2",
      {
        answers: noul,
        usage: { total_input_tokens: 500, total_output_tokens: 0 },
      },
      (b) => {
        assert.equal(b.input[1].mime_type, "image/png");
        assert.deepEqual(b.questions.kind.criteria, {
          add: "More",
          queue: "Later",
        });
        assert.equal(b.questions.mine.type, "noul");
      },
    ],
    [
      "openrouter",
      "google/gemini-decision-2",
      {
        answers: noul,
        usage: { input_tokens: 500, output_tokens: 0, cost: 0.00005 },
      },
      (b) => {
        assert.equal(b.state[0], evidence.text);
        assert.match(b.state[1].image_url.url, /^data:image\/png;base64,/);
      },
    ],
    [
      "openai",
      "gpt-6-luna",
      {
        answers: [
          { type: "predicate", name: "mine", probability: 0.8 },
          { type: "choice", name: "kind", choice: "queue", confidence: 0.9 },
        ],
        usage: {
          input_tokens: 500,
          input_tokens_details: { cached_tokens: 100 },
        },
      },
      (b) => {
        assert.deepEqual(b.questions[0].choices[0], {
          value: "add",
          description: "More",
        });
        assert.equal(b.questions[1].type, "predicate");
      },
    ],
  ]) {
    const { brains, calls } = await brainsWith(() => json(reply), {
      keys: [key],
    });
    const found = await brains.decide(questions, evidence, { timeoutMs: 500 });
    assert.deepEqual(
      found.answers,
      answers.map((a, i) => ({ ...a, confidence: i ? 0.8 : 0.9 })),
      key,
    );
    assert.equal(found.usage.role, "decide");
    assert.equal(found.usage.newIn + found.usage.cacheRead, 500);
    assert.match(calls[0].url, /\/decisions$/);
    assert.equal(calls[0].body.model, model);
    check(calls[0].body);
  }

  const { brains, calls } = await brainsWith(() => ({
    text: 'Sure: {"kind":"queue","mine":true}',
  }));
  const found = await brains.decide(questions, evidence);
  assert.deepEqual(
    found.answers,
    answers.map((a) => ({ ...a, confidence: null })),
    "it can't say how sure it is",
  );
  assert.match(
    textIn(calls[0].body),
    /kind \(one id\): Which kind\?\n {2}add {2}More/,
  );
});

test("BRN-3 a decision that isn't one of the choices is no decision", async () => {
  const questions = [
    {
      name: "a",
      kind: "choice",
      ask: "?",
      options: [
        { id: "x", meaning: "X" },
        { id: "y", meaning: "Y" },
      ],
    },
  ];
  for (const [keys, answer] of [
    [["google"], () => json({ answers: { a: { choice: "z" } } })],
    [["openrouter"], () => json({ answers: { a: { type: "refusal" } } })],
    [["openai"], () => json({})],
    [["anthropic"], () => ({ text: "x" })],
    [["anthropic"], () => ({ text: '{"a": "z"}' })],
  ]) {
    const { brains } = await brainsWith(answer, { keys });
    assert.deepEqual(await brains.decide(questions, { text: "" }), {
      failed: "unreadable",
    });
  }
  const { brains } = await brainsWith((b, u, { signal }) =>
    later(1000, signal),
  );
  assert.deepEqual(
    await brains.decide(questions, { text: "" }, { timeoutMs: 20 }),
    { failed: "slow" },
  );
  const none = await brainsWith(() => assert.fail(), { keys: [] });
  assert.deepEqual(await none.brains.decide(questions, { text: "" }), {
    failed: "none",
  });
  // A chat model can stand in, but not where the answer has to be quick.
  const claude = await brainsWith(() => ({ text: '{"a": "x", "b": true}' }), {
    keys: ["anthropic"],
  });
  assert.deepEqual(
    await claude.brains.decide(questions, { text: "" }, { quick: true }),
    { failed: "none" },
  );
  assert.equal(claude.calls.length, 0);
});

test("BRN-1 each role has its own service, model and time to think", async () => {
  const settings = {
    models: {
      decide: use("google", "gemini-decision-2"),
      fast: use("openai", "gpt-6-luna", "normal"),
      deep: use("anthropic", "claude-sonnet-5-6", "thorough"),
    },
  };
  const { brains, calls } = await brainsWith(
    (b, url) => (url.endsWith("/decisions") ? decided({ q: true }) : press),
    {
      keys: ["anthropic", "google", "openai"],
      settings,
      playbooks: [
        {
          id: "mail",
          name: "Mail",
          instructions: "",
          facts: [],
          usesGeneral: true,
          recordings: [],
          models: { fast: use("anthropic", "claude-haiku-5-5", "normal") },
        },
      ],
    },
  );
  await brains.think("fast", input());
  await brains.think("deep", input({ view: view({ frameId: 2 }) }));
  await brains.decide([{ name: "q", kind: "yesno", ask: "?" }], { text: "" });
  await brains.think(
    "fast",
    input({ playbookId: "mail", view: view({ frameId: 3 }) }),
  );
  settings.models.fast = use("anthropic", "claude-haiku-5-5", "quick");
  await brains.think("fast", input({ view: view({ frameId: 4 }) }));
  const seen = calls.map(({ body: b }) => [
    b.model,
    b.reasoning?.effort ?? b.output_config?.effort ?? b.thinking?.type,
  ]);
  assert.deepEqual(seen, [
    ["gpt-6-luna", "medium"],
    ["claude-sonnet-5-6", "high"],
    ["gemini-decision-2", undefined],
    ["claude-haiku-5-5", "medium"],
    ["claude-haiku-5-5", "disabled"],
  ]);
});

test("BRN-1 tells each service how long to think in its own words", () => {
  const { thinking } = require("../../../app/isaac/brains/models");
  assert.deepEqual(thinking("anthropic", "claude-sonnet-5-6", "quick"), {
    output_config: { effort: "low" },
  });
  assert.deepEqual(
    thinking("anthropic", "claude-haiku-4-5", "thorough"),
    {},
    "it has no such choice",
  );
  assert.deepEqual(thinking("google", "gemini-3.8-flash", "quick"), {
    reasoning_effort: "low",
  });
  assert.deepEqual(thinking("google", "gemini-3.5-flash-lite", "thorough"), {
    reasoning_effort: "high",
  });
  assert.deepEqual(
    thinking("openrouter", "anthropic/claude-sonnet-5.6", "quick"),
    { reasoning: { effort: "low" } },
  );
  assert.deepEqual(
    thinking("openrouter", "google/gemini-3.5-flash-lite", "quick"),
    { reasoning: { effort: "minimal" } },
  );
  // Terra can leave it out. Its larger sisters refuse that.
  for (const [model, effort] of [
    ["gpt-6.1-terra", "none"],
    ["gpt-6.2-sol", "low"],
  ])
    assert.deepEqual(thinking("chatgpt", model, "quick"), {
      reasoning: { effort },
    });
  assert.deepEqual(thinking("openrouter", "openai/gpt-6.1-terra", "quick"), {
    reasoning: { effort: "none" },
  });
  assert.deepEqual(thinking("chatgpt", "gpt-6.1-terra", "normal"), {
    reasoning: { effort: "medium" },
  });
  assert.deepEqual(thinking("server-1", "llama", "quick"), {});
});

test("lists what each service offers, and what a list doesn't say", async () => {
  const lists = {
    anthropic: [
      {
        data: [
          {
            id: "claude-haiku-5-5",
            display_name: "Claude Haiku 5.5",
            capabilities: { image_input: { supported: true } },
          },
        ],
      },
      ["claude-haiku-5-5"],
    ],
    google: [
      {
        models: [
          {
            name: "models/gemini-decision-2",
            displayName: "Gemini Decision 2",
          },
          { name: "models/gemini-embedding-1" },
          { name: "models/veo-4" },
        ],
      },
      ["gemini-decision-2"],
    ],
    openai: [
      {
        data: [
          { id: "gpt-6-luna" },
          { id: "gpt-image-2.5" },
          { id: "whisper-1" },
        ],
      },
      ["gpt-6-luna"],
    ],
  };
  for (const [key, [reply, ids]] of Object.entries(lists)) {
    const { brains } = await brainsWith(() => json(reply), { keys: [key] });
    const models = await brains.models(key);
    assert.deepEqual(
      models.map((m) => m.id),
      ids,
    );
    assert.equal(models[0].sees, true);
    assert.deepEqual(models[0].marks, key === "anthropic" ? [] : ["decides"]);
  }
  const router = await brainsWith(
    (b, url) =>
      json({
        data: url.includes("decisions")
          ? [{ id: "typesafe/jev-1.16", name: "Jev" }]
          : [
              {
                id: "a/b",
                name: "B",
                supported_parameters: ["tools"],
                architecture: { input_modalities: ["text", "image"] },
              },
              { id: "c/d", name: "D", supported_parameters: [] },
            ],
      }),
    { keys: ["openrouter"] },
  );
  assert.deepEqual(await router.brains.models("openrouter"), [
    { id: "typesafe/jev-1.16", name: "Jev", sees: false, marks: ["decides"] },
    { id: "a/b", name: "B", sees: true, marks: [] },
  ]);
  const own = await brainsWith(
    () =>
      json({
        data: [{ id: "qwen3-vl" }, { id: "llama" }, { id: "nomic-embed" }],
      }),
    { keys: [] },
  );
  const { id } = await own.brains.connect({
    address: "http://localhost:11434/v1",
  });
  assert.deepEqual(
    (await own.brains.models(id)).map((m) => [m.id, m.sees]),
    [
      ["qwen3-vl", true],
      ["llama", false],
    ],
  );
  const odd = await brainsWith(() => json([]));
  await assert.rejects(odd.brains.models("anthropic"), { code: "unreadable" });
  const text = await brainsWith(
    () => new Response("<html>", { headers: { "content-type": "text/html" } }),
  );
  await assert.rejects(text.brains.models("anthropic"), { code: "unreadable" });
  await assert.rejects(text.brains.models("openai"), { code: "not_connected" });
});

test("BRN-3 OpenRouter's list says which models decide, whatever their name", async () => {
  const where = folder();
  const settings = {
    models: { decide: { connection: "openrouter", model: "some/clef-2" } },
  };
  const handler = (body, url) => {
    if (url.endsWith("/decisions")) return decided({ q: true });
    return json({
      data: url.includes("=decisions")
        ? [{ id: "some/clef-2", name: "C" }]
        : [],
    });
  };
  const more = { keys: ["openrouter"], settings, folder: where };
  const { brains } = await brainsWith(handler, more);
  const [model] = await brains.models("openrouter");
  assert.deepEqual(model.marks, ["decides"]);
  const again = await brainsWith(handler, { ...more, keys: [] });
  const question = [{ name: "q", kind: "yesno", ask: "?" }];
  await again.brains.decide(question, { text: "" });
  assert.match(again.calls[0].url, /\/decisions$/);
});

test("BRN-1 a model that passed for decisions changes nothing for Fast and Deep", async () => {
  const { brains, calls } = await brainsWith(
    (body, url) => (url.endsWith("/messages") ? press : { text: "{}" }),
    {
      keys: ["google", "anthropic"],
      settings: { decisionModels: ["gemini-3.5-flash-lite"] },
    },
  );
  await brains.think("fast", input());
  assert.deepEqual(calls.map((c) => c.body.model).sort(), [
    "claude-haiku-5-5",
    "gemini-3.5-flash-lite",
  ]);
});

test("the decision role starts with the first model in the order that passed", async () => {
  const model = async (decisionModels) => {
    const { brains, calls } = await brainsWith(() => json({}, 500), {
      keys: ["google", "anthropic"],
      settings: { decisionModels },
    });
    await brains.decide([], { text: "" });
    return calls[0].body.model;
  };
  assert.equal(await model(undefined), "gemini-decision-2");
  assert.equal(
    await model(["claude-haiku-5-5", "gemini-3.5-flash-lite"]),
    "gemini-3.5-flash-lite",
  );
  assert.equal(await model(["claude-haiku-5-5"]), "claude-haiku-5-5");
});

test("a message sends people only to pages that Settings has", () => {
  const app = join(__dirname, "../../../app/isaac");
  const text = (file) => readFileSync(join(app, file), "utf8");
  const pages = text("personal/pages/settings.js");
  const named = [
    ...text("brains/failure.js").matchAll(/in Settings, under (.+?)\./g),
  ];
  assert.ok(named.length);
  for (const [, page] of named)
    assert.ok(pages.includes(`tr("${page}")`), page);
});
