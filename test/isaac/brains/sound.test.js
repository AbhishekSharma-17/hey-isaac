const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createCloud } = require("../../../app/isaac/ear/cloud");
const { brainsWith, input, json, later } = require("./services");
const { ear, say, silence } = require("../ear/voice");

const keys = ["elevenlabs", "openai", "openrouter", "anthropic", "google"];
/** What Ear sends, made by Ear itself: one second of sound. */
async function sentence(
  brains,
  connection,
  model,
  signal = new AbortController().signal,
) {
  const personal = { get: () => ({ speech: { connection, model } }) };
  const cloud = createCloud({ brains, personal });
  return cloud.read(Buffer.alloc(32_000), { signal, language: "en" });
}
const said = (path) => ({
  path,
  form: new FormData(),
  model: "m",
  audioSec: 60,
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("STT-1 a sentence goes to the chosen service, with the key where it wants it", async () => {
  const { brains, calls } = await brainsWith(
    () => json({ text: " Open  mail " }),
    { keys },
  );
  const { id } = await brains.connect({
    name: "Mine",
    address: "http://localhost:9000/v1",
  });
  for (const [connection, url, header, value, field] of [
    [
      "elevenlabs",
      "https://api.elevenlabs.io/v1/speech-to-text",
      "xi-api-key",
      "elevenlabs-key",
      "model_id",
    ],
    [
      "openai",
      "https://api.openai.com/v1/audio/transcriptions",
      "authorization",
      "Bearer openai-key",
      "model",
    ],
    [
      "openrouter",
      "https://openrouter.ai/api/v1/audio/transcriptions",
      "authorization",
      "Bearer openrouter-key",
      "model",
    ],
    [
      id,
      "http://localhost:9000/v1/audio/transcriptions",
      "authorization",
      undefined,
      "model",
    ],
  ]) {
    assert.equal(await sentence(brains, connection, "some-model"), "Open mail");
    const call = calls.at(-1);
    assert.deepEqual(
      [call.url, call.method, call.redirect],
      [url, "POST", "error"],
    );
    assert.equal(call.headers[header], value);
    assert.equal(
      Object.values(call.headers).filter(Boolean).length,
      value ? 1 : 0,
      "the form names its own type",
    );
    assert.equal(call.body.get(field), "some-model");
  }
});

test("STT-1 BRN-11 a key goes to its own address and to no other", async () => {
  const { brains, calls } = await brainsWith(() => json({ text: "x" }), {
    keys,
  });
  const refused = (id, path) =>
    assert.rejects(brains.sound(id, said(path), {}), { code: "not_connected" });
  for (const path of [
    "//evil.example.com/x",
    "@evil.example.com",
    "/models",
    "/../speech-to-text",
    undefined,
    "/audio/transcriptions?x=1",
  ])
    for (const id of keys) await refused(id, path);
  await refused("elevenlabs", "/audio/transcriptions");
  await refused("openai", "/speech-to-text");
  for (const id of ["anthropic", "google", "chatgpt", "nobody", "toString"])
    await refused(id, "/audio/transcriptions");
  assert.equal(calls.length, 0);

  // A server that sends the request on to another address gets no second one.
  const moved = await brainsWith(
    (body, url, { redirect }) => {
      assert.equal(redirect, "error");
      return Promise.reject(
        TypeError(
          "unexpected redirect to evil.example.com with elevenlabs-key",
        ),
      );
    },
    { keys },
  );
  await assert.rejects(
    sentence(moved.brains, "elevenlabs", "scribe_v3"),
    (error) => {
      assert.equal(error.code, "offline");
      assert.doesNotMatch(
        error.message + error.stack + JSON.stringify(error),
        /evil|elevenlabs-key|https:/,
      );
      return true;
    },
  );
  assert.equal(moved.calls.length, 1);
});

test("STT-1 ElevenLabs is for speech only", async () => {
  const use = { connection: "elevenlabs", model: "scribe_v3" };
  const settings = {
    models: { decide: use, fast: use, deep: use },
    decisionModels: ["scribe_v3"],
  };
  for (const more of [{}, { settings }]) {
    const { brains, calls } = await brainsWith(
      (_, url) =>
        url.endsWith("/user") ? json({}) : assert.fail("nothing is sent"),
      { keys: ["elevenlabs"], ...more },
    );
    for (const role of ["fast", "deep"])
      await assert.rejects(brains.think(role, input()), {
        code: "not_connected",
      });
    assert.deepEqual(await brains.decide([], { text: "" }), { failed: "none" });
    assert.equal(
      (await brains.test("elevenlabs", "scribe_v3", "fast")).result,
      "cannot",
    );
    assert.deepEqual(
      (await brains.models("elevenlabs")).map((m) => m.id),
      ["scribe_v3", "scribe_v2", "scribe_v2_medical"],
    );
    // Only this last one asked something, and nothing that costs money.
    assert.deepEqual(
      calls.map((c) => c.url),
      ["https://api.elevenlabs.io/v1/user"],
    );
  }
  const { brains } = await brainsWith(() => {}, { keys: [] });
  assert.ok(
    (await brains.connections()).some((c) => c.id === "elevenlabs" && !c.ready),
  );
});

test("STT-1 every failure is in Brains' own words", async () => {
  for (const [answer, code] of [
    [
      () =>
        json(
          { detail: { code: "invalid_api_key", message: "elevenlabs-key" } },
          401,
        ),
      "bad_key",
    ],
    [() => json({ detail: { code: "insufficient_credits" } }, 402), "credit"],
    [() => json({ detail: { code: "rate_limit_exceeded" } }, 429), "busy"],
    [() => json({ detail: { code: "model_not_found" } }, 404), "no_model"],
    [() => new Response("<html>"), "unreadable"],
  ]) {
    const { brains } = await brainsWith(answer, { keys });
    await assert.rejects(
      sentence(brains, "elevenlabs", "scribe_v3"),
      (error) => {
        assert.equal(error.code, code);
        assert.doesNotMatch(error.message, /elevenlabs-key|https:/);
        return true;
      },
    );
  }
  const { brains } = await brainsWith(
    (b, u, { signal }) => later(5000, signal),
    { keys },
  );
  const stop = new AbortController();
  const read = sentence(brains, "elevenlabs", "scribe_v3", stop.signal);
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(read, { code: "stopped" });
});

test("CST-1 CST-2 speech is booked by its length, and an unknown price is unknown", async () => {
  const cost = async (id, path, model, answer = { text: "x" }) => {
    const { brains } = await brainsWith(() => json(answer), { keys });
    const told = [];
    brains.on("usage", (u) => told.push([u.role, u.audioSec]));
    await brains.sound(id, { ...said(path), model });
    assert.deepEqual(told, [["speech", 60]]);
    return brains.cost({});
  };
  const openai = "/audio/transcriptions";
  near(
    (await cost("elevenlabs", "/speech-to-text", "scribe_v3")).usd,
    0.2 / 60,
  );
  near((await cost("openai", openai, "gpt-4o-mini-transcribe")).usd, 0.003);
  near(
    (
      await cost("openrouter", openai, "x/y", {
        text: "x",
        usage: { cost: 0.0005 },
      })
    ).usd,
    0.0005,
  );
  const unknown = { usd: 0, unknown: 1, planCalls: 0 };
  assert.deepEqual(
    await cost("elevenlabs", "/speech-to-text", "scribe_v9"),
    unknown,
  );
  assert.deepEqual(await cost("openrouter", openai, "x/y"), unknown);
  // A model for text has no price for sound.
  assert.deepEqual(await cost("openai", openai, "gpt-6-luna"), unknown);
  // Nothing is booked for what the service refused.
  const { brains } = await brainsWith(() => json({}, 429), { keys });
  await assert.rejects(brains.sound("openai", said(openai)));
  assert.deepEqual(await brains.cost({}), { usd: 0, unknown: 0, planCalls: 0 });
});

test("SET-3 CST-1 the speech models of a service come with their price for an hour", async () => {
  const { brains, calls } = await brainsWith(() => {}, { keys });
  const { id } = await brains.connect({
    name: "Mine",
    address: "http://localhost:9000/v1",
  });
  const first = async (connection) =>
    (await brains.speechModels(connection))[0];
  assert.deepEqual(await first("elevenlabs"), {
    id: "scribe_v3",
    name: "Scribe v3",
    usdPerHour: 0.2,
  });
  const openai = await first("openai");
  assert.equal(openai.id, "gpt-transcribe");
  near(openai.usdPerHour, 0.27);
  const routed = await brains.speechModels("openrouter");
  assert.deepEqual(
    routed.map((m) => [m.usdPerHour, !!m.isByTime]),
    [
      [0.1, false],
      [0.1, false],
      [0.22, true],
      [0.22, true],
    ],
  );
  assert.deepEqual(await brains.speechModels(id), []); // nobody knows its price
  // Those that can't read a recording at all.
  for (const connection of ["anthropic", "google", "chatgpt", "toString"])
    assert.equal(await brains.speechModels(connection), null);
  assert.equal(calls.length, 0);
  const all = await brains.connections();
  assert.deepEqual(
    all.filter((c) => c.speechOnly).map((c) => c.id),
    ["elevenlabs"],
  );
});

const live = (id, event_schema, more) => ({
  id,
  name: id,
  endpoints: [{ event_schema }],
  output_modalities: ["transcription", more]
    .filter(Boolean)
    .map((type) => ({ type })),
});
test("SET-3 the list of speech models comes from the service, with the price where it is known", async () => {
  const lists = {
    "openrouter.ai/alpha": [
      live("elevenlabs/scribe-v3-live", "elevenlabs_scribe"),
      live("new/one:free", "inworld_stt"),
      live("other/kind", "nobody_knows"), // messages that Isaac can’t read
      live("talks/back", "inworld_stt", "audio"),
    ],
    "openrouter.ai": [
      { id: "a/stt", name: "A", pricing: { prompt: "0", completion: "0" } },
      { id: "a/stt:batch", name: "A (batch)" },
      { id: "b/stt", name: "B", pricing: { prompt: "0.1", completion: "0" } },
    ],
    "api.openai.com": [
      { id: "gpt-6-luna" },
      { id: "whisper-1" },
      { id: "gpt-realtime-whisper" },
    ],
    localhost: [{ id: "llama" }, { id: "my-whisper" }],
  };
  const { brains, calls } = await brainsWith(
    (_, url) => {
      const { hostname, pathname } = new URL(url);
      const isLive = pathname === "/api/alpha/realtime/models";
      return json({ data: lists[hostname + (isLive ? "/alpha" : "")] });
    },
    { keys },
  );
  const list = (id) => brains.listSpeech(id);
  assert.deepEqual(await list("openrouter"), [
    {
      id: "elevenlabs/scribe-v3-live",
      name: "elevenlabs/scribe-v3-live",
      live: "elevenlabs_scribe",
      usdPerHour: 0.22,
      isByTime: true,
    },
    {
      id: "new/one:free",
      name: "new/one:free",
      live: "inworld_stt",
      usdPerHour: 0,
    },
    { id: "a/stt", name: "A", usdPerHour: 0 },
    { id: "b/stt", name: "B", usdPerHour: undefined },
  ]);
  assert.match(calls[0].url, /output_modalities=transcription/);
  const [whisper, ...more] = await list("openai");
  assert.deepEqual([whisper.id, more], ["whisper-1", []]);
  near(whisper.usdPerHour, 0.36);
  const { id } = await brains.connect({
    name: "Mine",
    address: "http://localhost:9000/v1",
  });
  assert.deepEqual(
    (await list(id)).map((m) => m.id),
    ["my-whisper", "llama"],
  );
});

test("SET-3 a test sends one second to the service that was picked, and says what came of it", async () => {
  const test = async (handler) => {
    const { brains, calls } = await brainsWith(handler, { keys });
    // Nothing is chosen yet, and the test doesn't change that.
    const e = ear({ brains });
    const answer = e.isaac.testService({
      connection: "openai",
      model: "whisper-1",
    });
    return { answer, brains, calls };
  };
  const good = await test(() => json({ text: "" }));
  assert.equal(typeof (await good.answer).seconds, "number");
  assert.equal(good.calls.length, 1);
  assert.equal(good.calls[0].body.get("model"), "whisper-1");
  near((await good.brains.cost({})).usd, 0.006 / 60);
  const bad = await test(() => json({ error: {} }, 401));
  await assert.rejects(bad.answer, { code: "bad_key" });
});

const speech = { connection: "elevenlabs", model: "scribe_v3" };
/** Someone who says something at this limit, and what they answer when asked. */
async function talking(
  handler,
  monthlyLimit,
  answer,
  { isShown = true, models } = {},
) {
  let time = Date.parse("2026-12-10T12:00:00");
  const made = await brainsWith(handler, {
    keys,
    settings: { monthlyLimit, ...(models && { models }) },
    now: () => time,
    ...(answer && {
      answer: () => {
        const { taskId } = made.gate.calls.at(-1)[1];
        if (isShown)
          made.gate.tell("ask", { ...open, ...(taskId && { taskId }) });
        return answer();
      },
    }),
  });
  const e = ear({ brains: made.brains, settings: { models: { speech } } });
  await e.isaac.mic(true);
  await e.hear(silence(400));
  return {
    ...made,
    e,
    say: async (text) => {
      await e.hear(say(text), silence(1300));
      return e.texts().at(-1);
    },
    asked: () =>
      made.gate.calls.filter(([name]) => name === "ask").map(([, q]) => q),
    tomorrow: () => (time += 24 * 3600_000),
  };
}
const open = {
  askId: "a",
  kind: "over_limit",
  app: "Isaac",
  target: "Monthly limit",
  content: "",
  receipt: [],
  answers: "click",
  shownAt: 1,
  expiresAt: 60_001,
};
const there = () => json({ text: "From the service" });
const given = (answer, lasts, by = "click") => ({
  askId: "a",
  answer,
  ...(lasts && { lasts }),
  by,
  startedAt: 1,
  endedAt: 1,
});

test("CST-3 at the monthly limit Isaac asks before it sends more sound, and reads it here", async () => {
  const under = await talking(there, null);
  assert.equal(await under.say("open mail"), "From the service");
  assert.deepEqual(under.asked(), []);

  // While nobody has answered, the words go on from this computer.
  const open = await talking(there, 0, () => new Promise(() => {}));
  assert.equal(await open.say("open mail"), "open mail");
  assert.equal(await open.say("press send"), "press send");
  assert.equal(open.calls.length, 0);
  const [question, ...more] = open.asked();
  assert.equal(more.length, 0, "one question at a time");
  assert.equal(question.kind, "over_limit");
  assert.equal(question.taskId, undefined);
  assert.match(question.content, /limit.*reached.*this computer.*ElevenLabs/s);
  assert.deepEqual(question.offers, ["today"]);
  assert.ok(question.receipt.some((r) => r.label === "Your limit"));
  // The microphone works, so nobody is told that it doesn't.
  assert.ok(open.e.all("MicState").every((m) => m.on && !m.reason));
});

test("CST-3 what the user answers about speech counts for speech, and as long as it says", async () => {
  const today = await talking(there, 0, () => given("yes", "today"));
  assert.equal(await today.say("open mail"), "open mail", "it asks first");
  assert.equal(await today.say("open mail"), "From the service");
  assert.equal(await today.say("open mail"), "From the service");
  assert.equal(today.asked().length, 1);
  // It was about speech. A task asks for itself.
  assert.deepEqual(await today.brains.decide([], { text: "" }), {
    failed: "limit",
  });
  today.tomorrow();
  assert.equal(await today.say("open mail"), "open mail");
  assert.equal(today.asked().length, 2);

  const once = await talking(there, 0, () => given("yes", "once"));
  assert.equal(await once.say("open mail"), "open mail");
  assert.equal(await once.say("open mail"), "From the service");
  assert.equal(await once.say("open mail"), "open mail");
  assert.deepEqual([once.calls.length, once.asked().length], [1, 2]);

  const no = await talking(there, 0, () => given("no"));
  for (let i = 0; i < 3; i++)
    assert.equal(await no.say("open mail"), "open mail");
  assert.deepEqual([no.calls.length, no.asked().length], [0, 1]);
  no.tomorrow();
  await no.say("open mail");
  assert.equal(no.asked().length, 2);

  // Nobody was there, Stop took it away, or it failed: a no until tomorrow.
  for (const answer of [
    () => given("no", undefined, "nobody"),
    () => Promise.reject(Error("Pretend: no window")),
  ]) {
    const nobody = await talking(there, 0, answer);
    for (let i = 0; i < 3; i++)
      assert.equal(await nobody.say("open mail"), "open mail");
    assert.deepEqual([nobody.calls.length, nobody.asked().length], [0, 1]);
    nobody.tomorrow();
    await nobody.say("open mail");
    assert.equal(nobody.asked().length, 2);
    // Later the user can still say yes: with a higher limit in Settings.
    nobody.settings.monthlyLimit = 20;
    assert.equal(await nobody.say("open mail"), "From the service");
    assert.equal(nobody.asked().length, 2);
  }
  assert.match(
    no.asked()[0].content,
    /raise the limit in Settings, under Costs/,
  );
});

test("CST-3 a question about speech that never appeared is asked again", async () => {
  // Another question was there, so this one had no turn.
  const busy = await talking(there, 0, () => given("no", undefined, "nobody"), {
    isShown: false,
  });
  await busy.say("open mail");
  await busy.say("open mail");
  assert.deepEqual([busy.calls.length, busy.asked().length], [0, 2]);
  // Or one took its place before the user could choose.
  const pushed = () => ({ ...given("no", undefined, "nobody"), aside: true });
  const moved = await talking(there, 0, pushed);
  await moved.say("open mail");
  await moved.say("open mail");
  assert.deepEqual([moved.calls.length, moved.asked().length], [0, 2]);
});

test("CST-3 “Allow today” for a task doesn’t send speech", async () => {
  const fast = { connection: "openai", model: "gpt-6-luna" };
  let answer = () => given("yes", "today");
  const it = await talking(there, 0, () => answer(), { models: { fast } });
  await it.brains.think("fast", input()).catch(() => {});
  assert.equal(it.asked().length, 1);
  answer = () => given("no");
  const sent = it.calls.length;
  assert.equal(await it.say("open mail"), "open mail");
  assert.equal(await it.say("open mail"), "open mail");
  assert.equal(it.calls.length, sent);
  assert.equal(it.asked().length, 2, "speech asks for itself");
});

test("a speech service that fails leaves the words from this computer", async () => {
  const broken = await talking(() => json({}, 500), null);
  assert.equal(await broken.say("open mail"), "open mail");
  assert.equal(broken.calls.filter((c) => c.method === "POST").length, 1);
  assert.equal(broken.e.all("MicState").at(-1).reason, "error");
});

test("SPD-2 a speech service is woken when somebody speaks, and not again right after", async () => {
  let time = 1_800_000_000_000;
  const { brains, calls } = await brainsWith(() => json({}), {
    keys: ["openrouter"],
    now: () => time,
  });
  const before = calls.length;
  await Promise.all([brains.wake("openrouter"), brains.wake("openrouter")]);
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1).method ?? "GET", "GET", "no sound, no words");
  time += 60_000;
  await brains.wake("openrouter");
  assert.equal(calls.length, before + 2);
  await brains.wake("elevenlabs");
  assert.equal(calls.length, before + 2, "not a service without a key");
});
