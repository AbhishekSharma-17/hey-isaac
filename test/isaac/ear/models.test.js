// The speech models: the list, reading with each kind of service, and downloads.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createModels } = require("../../../app/isaac/ear/models");
const { createLocal } = require("../../../app/isaac/ear/local");
const { check } = require("../../../app/isaac/contracts");
const { ear, say, silence, settle } = require("./voice");
const hasEngine = process.platform === "darwin" && process.arch === "arm64";

const speaking = async (models, brains) => {
  const e = ear({ brains, settings: { models, language: "hi" } });
  await e.isaac.mic(true);
  await e.hear(silence(400));
  return e;
};
const eleven = { speech: { connection: "elevenlabs", model: "scribe_v2" } };
const own = { speech: { connection: "my-server", model: "whisper-large" } };

test("STT-1 Whisper base, Nemotron where its engine runs, and one that comes later", async () => {
  const e = ear();
  const [base, ...later] = await e.isaac.models();
  assert.equal(base.name, "Whisper base");
  assert.equal(base.state, "ready");
  assert.deepEqual(
    later.map((m) => m.name),
    ["Qwen3-ASR 0.6B", "Nemotron 3.5 ASR 0.6B"],
  );
  for (const { id, state, available } of later) {
    assert.equal(state, "none");
    if (id.startsWith("nemotron") && hasEngine) {
      assert.equal(available, undefined);
      continue;
    }
    assert.equal(available, false);
    await assert.rejects(e.isaac.download(id), { code: "not_available" });
    await assert.rejects(e.isaac.test(id), { code: "not_available" });
  }
});

test("PLT-2 the list says that Whisper is missing, also where that is known only later", async () => {
  for (const [isThere, state] of [
    [false, "none"],
    [true, "ready"],
  ]) {
    const readers = { "whisper-base": { available: async () => isThere } };
    const { models } = createModels({ readers, folder: "/nowhere" });
    assert.equal((await models())[0].state, state);
  }
});

test("STT-1 ElevenLabs gets what it expects, and its recorded answer is read", async () => {
  const sent = [];
  const answer = {
    language_code: "hin",
    language_probability: 0.98,
    text: "मेल खोलो",
    words: [{ text: "मेल", type: "word", start: 0.1, end: 0.4 }],
  };
  const sound = async (...args) => (sent.push(args), answer);
  const e = await speaking(eleven, { sound });
  await e.hear(say("mail kholo"), silence(1300));
  assert.deepEqual(e.texts(), ["मेल खोलो"]);
  const [[id, { path: at, form, model, audioSec }, { signal }]] = sent;
  assert.deepEqual(
    [id, at, model],
    ["elevenlabs", "/speech-to-text", "scribe_v2"],
  );
  assert.equal(form.get("model_id"), "scribe_v2");
  assert.equal(form.get("language_code"), "hi");
  assert.ok(audioSec > 0.4 && audioSec < 2);
  assert.ok(signal instanceof AbortSignal);
  assert.ok(![...form.keys()].some((k) => /key|token/i.test(k)));
});

test("STT-1 a service in OpenAI’s format gets what it expects", async () => {
  const sent = [];
  const sound = async (...args) => (sent.push(args), { text: " Open\nmail " });
  const e = await speaking(own, { sound });
  await e.hear(say("open mail"), silence(1300));
  assert.deepEqual(e.texts(), ["Open mail"]);
  const [[id, { path: at, form }]] = sent;
  assert.deepEqual([id, at], ["my-server", "/audio/transcriptions"]);
  assert.equal(form.get("model"), "whisper-large");
  assert.equal(form.get("language"), "hi");
  assert.equal(form.get("file").type, "audio/wav");
});

test("STT-1 a service that fails, or sends nonsense, costs no words", async () => {
  const answers = [
    () => Promise.reject(Error("offline")),
    () => ({}),
    () => null,
  ];
  const e = await speaking(own, { sound: async () => answers.shift()() });
  for (let i = 0; i < 3; i++) {
    await e.hear(say("open mail"), silence(1300));
    assert.deepEqual(e.all("MicState").at(-1), { on: true, reason: "error" });
  }
  assert.deepEqual(e.texts(), Array(3).fill("open mail"));
});

test("STT-2 English and Whisper base are the start, and the list says what is best for whom", async () => {
  const e = ear();
  await e.isaac.mic(true);
  await e.hear(silence(400), say("open mail"), silence(400));
  assert.equal(e.all("Final")[0].language, "en");
  const [, qwen, nemotron] = await e.isaac.models();
  assert.match(qwen.good, /Best for English/);
  assert.match(nemotron.good, /Best for Hindi/);
});

test("STT-3 all are shown with languages, strengths, size and memory before any download", async () => {
  const e = ear();
  for (const model of await e.isaac.models()) {
    check("SpeechModel", model);
    assert.ok(model.languages.length && model.good);
    assert.ok(model.sizeMb > 0 && model.memoryMb > 0);
  }
  const { seconds, verdict } = await e.isaac.test("whisper-base");
  assert.ok(seconds >= 0 && seconds < 1);
  assert.equal(verdict, "Runs well on this computer");
  e.whisper.missing = true;
  assert.equal((await e.isaac.models())[0].state, "none");
  await assert.rejects(e.isaac.test("whisper-base"), { code: "not_available" });
});

// ---- Downloads, from a pretend server

const content = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
const sha256 = createHash("sha256").update(content).digest("hex");
const url = "https://models.test/demo";
function shop(t, { file = { url, bytes: content.length, sha256 } } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-models-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const asked = [];
  const server = { serve: null };
  const list = [
    {
      id: "demo",
      name: "Demo",
      sizeMb: 1,
      memoryMb: 1,
      languages: ["en"],
      file,
    },
  ];
  const request = async (address, { headers, signal }) => {
    asked.push(headers.Range ?? "all");
    return server.serve(Number(/\d+/.exec(headers.Range)?.[0] ?? 0), signal);
  };
  const made = createModels({ readers: {}, request, folder, list });
  const state = async () => (await made.models())[0];
  return { ...made, asked, server, folder, state };
}
const range = (from, part = content.subarray(from)) =>
  new Response(part, {
    status: 206,
    headers: { "content-range": `bytes ${from}-4999/5000` },
  });
/** Sends some bytes and then nothing more, until the line is cut. */
const broken = (from, until, stop) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(content.subarray(from, until));
        stop.addEventListener("abort", () => c.error(Error("connection lost")));
      },
    }),
    from
      ? { status: 206, headers: { "content-range": `bytes ${from}-4999/5000` } }
      : {},
  );
/** Waits until that much is on the disk, which can take a while on a busy computer. */
async function reaches(s, percent) {
  const until = Date.now() + 10_000;
  for (;;) {
    const { percent: now } = await s.state();
    if (now === percent) return;
    if (Date.now() > until)
      assert.fail(`The download is at ${now} percent, not at ${percent}.`);
    await settle();
  }
}
/** A download that loses its line after 2000 of 5000 bytes. */
async function breaksOff(s) {
  const line = new AbortController();
  s.server.serve = (from) => broken(from, 2000, line.signal);
  const lost = assert.rejects(s.download("demo"), /connection lost/);
  await reaches(s, 40);
  line.abort();
  await lost;
}

test("STT-4 a broken download goes on where it was, and is checked at the end", async (t) => {
  const s = shop(t);
  await breaksOff(s);
  assert.deepEqual(
    [(await s.state()).state, (await s.state()).percent],
    ["none", 40],
  );
  s.server.serve = (from) => range(from);
  await s.download("demo");
  assert.deepEqual(s.asked, ["all", "bytes=2000-"]);
  assert.equal((await s.state()).state, "ready");
  const [name] = fs.readdirSync(s.folder);
  assert.ok(fs.readFileSync(path.join(s.folder, name)).equals(content));
  await s.download("demo"); // it's there already
  assert.equal(s.asked.length, 2);
});

test("STT-4 a server that can’t go on starts again from the beginning", async (t) => {
  const s = shop(t);
  await breaksOff(s);
  s.server.serve = () => new Response(content);
  await s.download("demo");
  assert.equal((await s.state()).state, "ready");
});

test("STT-4 a file that isn’t genuine never counts, and nothing of it stays", async (t) => {
  const s = shop(t);
  const wrong = Buffer.from(content);
  wrong[4999] ^= 1;
  s.server.serve = () => new Response(wrong);
  await assert.rejects(s.download("demo"), { code: "damaged" });
  assert.deepEqual(fs.readdirSync(s.folder), []);
  s.server.serve = () => new Response(Buffer.alloc(9000));
  await assert.rejects(s.download("demo"), { code: "damaged" });
  s.server.serve = () => new Response("no", { status: 404 });
  await assert.rejects(s.download("demo"), { code: "offline" });
  assert.equal((await s.state()).state, "none");
});

test("STT-4 a download can be stopped and a model deleted, but not the last one", async (t) => {
  const s = shop(t);
  s.server.serve = (from, signal) => broken(from, 1000, signal);
  const loading = s.download("demo");
  const again = s.download("demo");
  loading.catch(() => {});
  again.catch(() => {});
  await reaches(s, 20);
  assert.equal((await s.state()).state, "loading");
  await s.cancel("demo");
  await assert.rejects(loading, { code: "stopped" });
  await assert.rejects(again, { code: "stopped" });
  assert.equal(s.asked.length, 1);
  s.server.serve = (from) => range(from);
  const early = assert.rejects(s.download("demo"), { code: "stopped" });
  await s.remove("demo"); // at once, before the first byte
  await early;
  assert.deepEqual(fs.readdirSync(s.folder), []);
  await s.download("demo");
  await s.remove("demo");
  assert.deepEqual(fs.readdirSync(s.folder), []);
  assert.equal((await s.state()).state, "none");
  const e = ear();
  await assert.rejects(e.isaac.remove("whisper-base"), { code: "built_in" });
});

test("STT-5 stop, pause and carry on are read here, whichever service is chosen", async () => {
  const sent = [];
  const sound = () => (sent.push(1), new Promise(() => {}));
  const e = await speaking(eleven, { sound });
  await e.hear(say("open mail"), silence(1300)); // the service never answers
  for (const words of ["stop", "wait"]) await e.hear(say(words), silence(300));
  assert.deepEqual(e.texts(), ["stop", "wait"]);
  assert.equal(sent.length, 1);
  const next = await speaking(eleven, { sound });
  await next.hear(say("carry on"), silence(300));
  assert.deepEqual(next.texts(), ["carry on"]);
  assert.equal(sent.length, 1);
});

test("Whisper gets the whole sentence, more room on a slow computer and no word list", async () => {
  const forms = [];
  const server = { inferenceMs: 100, start: async () => "http://x" };
  const answers = [
    "[BLANK_AUDIO]",
    "Thank you.",
    "Thank you.",
    " Open \n mail.",
  ];
  const request = async (_, { body }) => (
    forms.push(body),
    Response.json({ text: answers.shift() })
  );
  const local = createLocal({ server, request });
  const pcm = Buffer.alloc(32000);
  assert.equal(await local.read(pcm), "");
  assert.equal(await local.read(pcm, { sure: false }), "", "a cough");
  assert.equal(await local.read(pcm), "Thank you.");
  server.inferenceMs = 900;
  assert.equal(await local.read(pcm, { language: "auto" }), "Open mail.");
  assert.deepEqual(
    forms.map((f) => f.get("audio_ctx")),
    [null, null, null, "1024"],
  );
  assert.equal(forms[0].get("prompt"), null);
  assert.equal(forms[0].get("language"), "en");
  assert.equal(forms[3].get("language"), "auto");
});
