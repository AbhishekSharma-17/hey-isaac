// A connection that writes along while someone speaks, with a pretend service.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { brainsWith, json, later } = require("./services");

const models = {
  inworld: {
    connection: "openrouter",
    model: "inworld/inworld-stt-1.5-realtime",
    live: "inworld_stt",
  },
  scribe: {
    connection: "openrouter",
    model: "elevenlabs/scribe-v3-live",
    live: "elevenlabs_scribe",
  },
};
const second = Buffer.alloc(32_000, 1);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** What each family says for some words, and for the last ones. */
const words = {
  inworld: (transcript, isFinal = false) => ({
    result: { transcription: { transcript, isFinal } },
  }),
  scribe: (text, isLast) => ({
    message_type: isLast ? "committed_transcript" : "partial_transcript",
    text,
  }),
};

/** says(message, socket): what the service does with a message. */
async function service(kind, says = () => {}, { isSlow, ...more } = {}) {
  const sockets = [];
  const openSocket = (url, options) => {
    const ws = { url, options, readyState: isSlow ? 0 : 1, sent: [] };
    ws.send = (data) => {
      const message = JSON.parse(data);
      ws.sent.push(message);
      queueMicrotask(() => says(message, ws));
    };
    ws.tell = (event) => ws.onmessage({ data: JSON.stringify(event) });
    ws.close = () => {
      if (ws.readyState === 3) return;
      ws.readyState = 3;
      queueMicrotask(() => ws.onclose?.());
    };
    sockets.push(ws);
    return ws;
  };
  const { brains } = await brainsWith(() => json({ data: [] }), {
    keys: ["openrouter", "elevenlabs"],
    openSocket,
    ...more,
  });
  const texts = [];
  const listen = (language) =>
    brains.listen(models[kind], { language, onText: (t) => texts.push(t) });
  return { brains, sockets, texts, listen };
}
const soundOf = (m) => m.audioChunk?.content ?? m.audio_base_64;
const isAsk = (m) => !!m.endTurn || m.commit === true;

for (const kind of ["inworld", "scribe"]) {
  test(`STT-1 ${kind}: the key goes to its own address, and the words come back while someone speaks`, async () => {
    const s = await service(kind, (m, ws) => {
      if (isAsk(m)) ws.tell(words[kind](" Open  mail. ", true));
      else if (soundOf(m)) ws.tell(words[kind]("Open"));
    });
    const line = s.listen("en");
    assert.equal(await line.ready, true);
    line.send(second);
    assert.equal(await line.ask(), "Open mail.");
    assert.deepEqual(s.texts, ["Open"]);
    const [{ url, options, sent }] = s.sockets;
    const at = new URL(url);
    assert.equal(
      at.origin + at.pathname,
      "wss://openrouter.ai/api/alpha/realtime",
    );
    assert.equal(at.searchParams.get("model"), models[kind].model);
    assert.ok(!url.includes("openrouter-key"), "no key in the address");
    assert.match(JSON.stringify(options.headers), /openrouter-key/);
    assert.match(url + JSON.stringify(sent), /language(?:_code)?["=:]+en/);
    const sound = sent.map(soundOf).filter(Boolean);
    assert.deepEqual(Buffer.from(sound.join(""), "base64"), second);
  });

  test(`MIC-4 ${kind}: what is said while the connection opens is sent as soon as it is open`, async () => {
    const s = await service(kind, undefined, { isSlow: true });
    const line = s.listen();
    await later();
    line.send(second);
    const [ws] = s.sockets;
    assert.deepEqual(ws.sent, []);
    ws.onopen();
    assert.equal(await line.ready, true);
    assert.equal(ws.sent.filter((m) => soundOf(m)).length, 1);
    line.leave();
  });

  test(`STT-1 ${kind}: each question gets its own answer, and a refusal gives none`, async () => {
    let n = 0;
    const s = await service(kind, (m, ws) => {
      if (isAsk(m)) ws.tell(words[kind](`part ${++n}`, true));
    });
    const line = s.listen();
    await line.ready;
    line.send(second);
    const both = [line.ask(), line.ask()];
    assert.deepEqual(await Promise.all(both), ["part 1", "part 2"]);
    s.sockets[0].tell({ error: { message: "no" }, message_type: "error" });
    assert.equal(line.isOver(), true);
    assert.equal(await line.ask(), null);
  });
}

test("STT-1 a service that says nothing for 2.5 seconds is given up, and one that doesn’t open too", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = await service("inworld");
  const line = s.listen();
  await line.ready;
  line.send(second);
  const answer = line.ask();
  t.mock.timers.tick(2500);
  assert.equal(await answer, null);
  assert.equal(line.isOver(), true, "a late answer would count for the next");
  const slow = await service("inworld", undefined, { isSlow: true });
  const other = slow.listen();
  // Nobody waits for it at the end of a sentence.
  assert.equal(await other.ask(), null);
  t.mock.timers.tick(10_000);
  assert.equal(await other.ready, false);
});

test("CST-1 the sound is booked, or what the service says it cost, once", async () => {
  const s = await service("inworld", (m, ws) => {
    if (isAsk(m)) ws.tell(words.inworld("yes", true));
  });
  const line = s.listen();
  await line.ready;
  for (let i = 0; i < 36; i++) line.send(second);
  await line.ask();
  line.leave();
  await later();
  near((await s.brains.cost({})).usd, (0.1 * 36) / 3600);
  const told = await service("scribe", (m, ws) => {
    if (!isAsk(m)) return;
    ws.tell({ type: "openrouter.session.cost", cost_dollars: 0.002 });
    ws.tell({ type: "openrouter.session.cost", cost_dollars: 0.005 });
    ws.tell(words.scribe("yes", true));
  });
  const other = told.listen();
  await other.ready;
  other.send(second);
  await other.ask();
  other.leave();
  await later();
  near((await told.brains.cost({})).usd, 0.005);
});

test("CST-3 at the monthly limit no live connection is opened", async () => {
  const s = await service("inworld", undefined, {
    settings: { monthlyLimit: 0 },
  });
  assert.throws(() => s.listen(), { code: "limit" });
  assert.deepEqual(s.sockets, []);
});

test("STT-1 only a model of a known family at a service of its own is listened to", async () => {
  const s = await service("inworld");
  for (const use of [
    { ...models.inworld, live: "unknown" },
    { ...models.inworld, live: "constructor" },
    { ...models.inworld, connection: "elevenlabs" },
    { ...models.inworld, live: undefined },
  ])
    assert.throws(() => s.brains.listen(use, { onText() {} }), {
      code: "not_connected",
    });
  assert.deepEqual(s.sockets, []);
});
