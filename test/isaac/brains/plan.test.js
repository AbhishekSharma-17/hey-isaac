const { test } = require("node:test");
const assert = require("node:assert/strict");
const { calm, decided, input, json, later, view } = require("./services");
const { listed, names, openai, press, signedIn } = require("./openai-account");

test("BRN-14 stops at the plan's limit and says so, although another key is there", async () => {
  const limit = () =>
    json({ error: { code: "subscription_sharing_usage_limit_exceeded" } }, 429);
  const it = openai({
    answer: (body, url) => (url.includes("anthropic") ? press : limit()),
  });
  const settings = {
    models: {
      fast: { connection: "chatgpt", model: "gpt-6-luna" },
      deep: { connection: "chatgpt", model: "gpt-6.2-sol" },
    },
  };
  const { brains, calls } = await signedIn(it, { settings });
  await brains.connect({ id: "anthropic", key: "anthropic-key" });
  const sent = calls.length;
  await assert.rejects(brains.think("fast", input()), (error) => {
    assert.equal(error.code, "plan_limit");
    assert.match(
      error.message,
      /plan’s limit is reached.*chatgpt\.com\/settings\/usage/,
    );
    return true;
  });
  assert.equal(calls.length, sent + 1, "neither Deep nor Claude was asked");

  // Now someone chose Claude for this case, before it happens.
  settings.whenPlanIsUp = {
    fast: { connection: "anthropic", model: "claude-haiku-5-5" },
  };
  const reply = await brains.think("fast", input());
  assert.equal(reply.usage.connection, "anthropic");
  await brains.think("fast", input({ view: view({ frameId: 2 }) }));
  assert.match(
    calls.at(-2).url,
    /anthropic/,
    "it doesn't try the plan again right away",
  );
  it.now += 5 * 60_000;
  it.answer = () => press;
  assert.equal(
    (await brains.think("fast", input({ view: view({ frameId: 3 }) }))).usage
      .connection,
    "chatgpt",
  );
});

test("BRN-14 the limit can also come in the middle of an answer", async () => {
  const it = openai({
    answer: () =>
      new Response(
        `data: ${JSON.stringify({ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } })}\n\n`,
      ),
  });
  const { brains } = await signedIn(it);
  await assert.rejects(brains.think("fast", input()), { code: "plan_limit" });
});

test("BRN-15 offers what the account lists, starts light, and never picks a heavier model", async () => {
  const it = openai();
  const { brains, calls } = await signedIn(it);
  assert.deepEqual(
    (await brains.models("chatgpt")).map((m) => m.id),
    names,
  );
  const model = async (role, taskId) => {
    await brains.think(role, input({ taskId }));
    return calls.at(-1).body.model;
  };
  assert.equal(await model("fast", "a"), "gpt-6.1-terra");
  assert.equal(await model("deep", "b"), "gpt-6.1-terra");
  it.models = listed.filter((m) => m.slug !== "gpt-6.1-terra");
  await brains.models("chatgpt");
  assert.equal(await model("deep", "c"), "gpt-6-luna");
  it.models = listed.filter((m) => m.slug === "gpt-6.3-astra");
  await brains.models("chatgpt");
  await assert.rejects(brains.think("deep", input({ taskId: "d" })), {
    code: "not_connected",
  });
});

test("SPD-1 the plan's faster lane is asked for while it is on, and never with a key", async () => {
  const settings = { hurry: true };
  const { brains, calls } = await signedIn(openai(), { settings });
  const lane = async (taskId) => {
    await brains.think("fast", input({ taskId }));
    return calls.at(-1).body.service_tier;
  };
  assert.equal(await lane("a"), "priority");
  settings.hurry = false;
  assert.equal(await lane("b"), undefined);
  settings.hurry = true;
  settings.models = { fast: { connection: "openai", model: "gpt-6.1-terra" } };
  await brains.connect({ id: "openai", key: "openai-key" });
  assert.equal(await lane("c"), undefined);
});

test("BRN-15 marks the fastest, the strongest and a guess for the lightest", async () => {
  const it = openai();
  let ms = 0;
  it.answer = (body) => {
    ms = body.model === "gpt-6-luna" ? 1400 : 2700;
    it.now += ms;
    return {
      calls: {
        act: {
          steps: require("../../../app/isaac/brains/drawing")
            .first()
            .shapes.map(({ x, y }) => ({
              action: "click",
              x,
              y,
              effect: "none",
            })),
        },
      },
    };
  };
  const { brains } = await signedIn(it);
  const marks = async () =>
    Object.fromEntries(
      (await brains.models("chatgpt")).map((m) => [m.id, m.marks]),
    );
  assert.deepEqual(await marks(), {
    "gpt-6.3-astra": ["strongest"],
    "gpt-6.2-sol": [],
    "gpt-6.1-terra": [],
    "gpt-6-luna": ["light_guess"],
  });
  for (const model of ["gpt-6-luna", "gpt-6.3-astra"])
    await brains.test("chatgpt", model, "fast");
  assert.deepEqual((await marks())["gpt-6-luna"], ["fastest", "light_guess"]);
});

test("BRN-15 a plan costs no dollars and doesn't count towards the monthly limit", async () => {
  const it = openai();
  const { brains, gate } = await signedIn(it, {
    settings: { monthlyLimit: 0.001 },
  });
  const usage = {
    model: "claude-sonnet-5-6",
    role: "deep",
    newIn: 1e6,
    cacheRead: 0,
    cacheWrite: 0,
    out: 0,
  };
  await brains.think("fast", input());
  assert.deepEqual(await brains.cost({ taskId: "t1" }), {
    usd: 0,
    unknown: 0,
    planCalls: 1,
  });
  await brains.book({ connection: "anthropic", ...usage }); // now the limit is reached
  await brains.think("fast", input({ taskId: "t2" }));
  assert.ok(!gate.calls.some(([name]) => name === "ask"));
});

test("CST-3 asks before a paid service takes over from the plan", async () => {
  const it = openai({
    answer: (body, url) =>
      url.includes("anthropic")
        ? press
        : json(
            { error: { code: "subscription_sharing_usage_limit_exceeded" } },
            429,
          ),
  });
  const instead = { connection: "anthropic", model: "claude-haiku-5-5" };
  const own = { connection: "chatgpt", model: "gpt-6-luna" };
  const { brains, calls, gate } = await signedIn(it, {
    settings: {
      models: { fast: own, deep: own },
      whenPlanIsUp: { fast: instead },
      monthlyLimit: 1,
    },
  });
  await brains.connect({ id: "anthropic", key: "anthropic-key" });
  await brains.book({
    connection: "anthropic",
    model: "claude-sonnet-5-6",
    role: "deep",
    newIn: 1e6,
    cacheRead: 0,
    cacheWrite: 0,
    out: 0,
  });
  const asked = () => gate.calls.filter(([name]) => name === "ask").length;
  const say = (answer) =>
    gate.next("ask", {
      answer: {
        askId: "a1",
        answer,
        lasts: "once",
        by: "click",
        startedAt: 1,
        endedAt: 2,
      },
    });
  say("no");
  await assert.rejects(brains.think("fast", input()), { code: "over_limit" });
  say("no"); // the plan is still used up, so it asks before anything is sent
  await assert.rejects(brains.think("fast", input()), { code: "over_limit" });
  assert.equal(asked(), 2);
  assert.ok(!calls.some((c) => c.url.includes("anthropic")));
  say("yes");
  const { usage } = await brains.think("fast", input());
  assert.deepEqual([usage.connection, asked()], ["anthropic", 3]);
});

test("REC-4 at the plan’s limit write() sends the list to nobody else before the page has named them", async () => {
  const it = openai({
    answer: (body, url) =>
      url.includes("anthropic")
        ? press
        : json(
            { error: { code: "subscription_sharing_usage_limit_exceeded" } },
            429,
          ),
  });
  const { brains, calls } = await signedIn(it, {
    settings: {
      models: { deep: { connection: "chatgpt", model: "gpt-6-luna" } },
      whenPlanIsUp: {
        deep: { connection: "anthropic", model: "claude-haiku-5-5" },
      },
    },
  });
  await brains.connect({ id: "anthropic", key: "anthropic-key" });
  const before = await brains.writer();
  const question = { system: "Word this.", text: "a list" };
  await assert.rejects(brains.write(question), { code: "plan_limit" });
  assert.ok(!calls.some((c) => c.url.includes("anthropic") && c.body));
  const now = await brains.writer();
  assert.notEqual(now.service, before.service);
  assert.equal(now.service, "Anthropic");
});

test("CST-3 nothing is asked or paid for an answer that lost the race", async () => {
  const it = openai({
    answer: async (body, url) => {
      if (url.includes("anthropic")) return press;
      if (url.endsWith("/decisions"))
        return decided({
          ...calm,
          action: "press",
          press_target: "e01",
          text_target: "other",
        });
      await later(40);
      return json(
        { error: { code: "subscription_sharing_usage_limit_exceeded" } },
        429,
      );
    },
  });
  const { brains, calls, gate } = await signedIn(it, {
    settings: {
      models: { fast: { connection: "chatgpt", model: "gpt-6-luna" } },
      whenPlanIsUp: {
        fast: { connection: "anthropic", model: "claude-haiku-5-5" },
      },
      decisionModels: ["gemini-decision-2"],
    },
  });
  await brains.connect({ id: "anthropic", key: "anthropic-key" });
  await brains.connect({ id: "google", key: "google-key" });
  assert.equal((await brains.think("fast", input())).usage.role, "decide");
  await later(80);
  assert.ok(!calls.some((c) => c.url.includes("anthropic")));
  assert.ok(!gate.calls.some(([name]) => name === "ask"));
});

test("BRN-15 a round that uses only the plan asks for no money", async () => {
  const it = openai();
  const luna = { connection: "chatgpt", model: "gpt-6-luna" };
  const sol = { connection: "chatgpt", model: "gpt-6.2-sol" };
  const { brains, gate } = await signedIn(it, {
    settings: {
      models: { decide: luna, fast: sol, deep: sol },
      decisionModels: ["gpt-6-luna"],
      monthlyLimit: 0,
    },
  });
  await brains.think("fast", input());
  assert.ok(!gate.calls.some(([name]) => name === "ask"));
});
