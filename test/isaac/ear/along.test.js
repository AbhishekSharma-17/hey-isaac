// A service that writes along while someone speaks (MIC-4). The service is pretended:
// it understands the sound that it is sent, like the pretend Whisper of voice.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ear, noise, say, settle, silence, wordsIn } = require("./voice");

const live = {
  speech: { connection: "openrouter", model: "maker/live", live: "scribe" },
};
/** Brains with a service that writes along. refuses: every question gets no answer. */
function writer({
  opens = true,
  refuses = false,
  upload = "from the upload",
} = {}) {
  const w = { lines: [], uploads: 0, refuses, woken: [] };
  w.brains = {
    wake: async (id) => void w.woken.push(id),
    sound: async () => {
      w.uploads++;
      if (upload instanceof Error) throw upload;
      return { text: upload };
    },
    listen(use, { onText }) {
      let isOver = false;
      let part = [];
      const text = () => wordsIn(Buffer.concat([Buffer.alloc(44), ...part]));
      const line = {
        use,
        sent: [],
        rest: 60_000,
        ready: Promise.resolve(opens),
        isOpen: () => opens && !isOver,
        isOver: () => isOver || !opens,
        send(pcm) {
          line.sent.push(pcm);
          part.push(pcm);
          if (opens) queueMicrotask(() => onText(text()));
        },
        async ask() {
          if (!opens || w.refuses) return null;
          const all = text();
          part = [];
          return all;
        },
        leave: () => (isOver = true),
      };
      w.lines.push(line);
      return line;
    },
  };
  return w;
}
async function on(w, settings = { models: live }) {
  const e = ear({ brains: w.brains, settings });
  await e.isaac.mic(true);
  await e.hear(silence(400));
  return e;
}
const blocks = (w) =>
  w.lines.flatMap((l) => l.sent).reduce((sum, b) => sum + b.length / 640, 0);

test("MIC-4 a live service hears nothing in silence or a cough, and gets the sentence while it is said", async () => {
  const w = writer();
  const e = await on(w);
  assert.equal(w.lines.length, 1, "open before the first word");
  await e.hear(silence(3000));
  await e.hear(noise(100, 9000), silence(1300));
  assert.equal(blocks(w), 0);
  await e.hear(say("open the red book"));
  assert.ok(blocks(w) > 30, "sent before the sentence is over");
  const partial = e.all("Partial").at(-1);
  assert.match(partial.text, /^open the red/);
  assert.equal(partial.open, true, "nobody acts on half a sentence");
  await e.hear(silence(1300));
  assert.deepEqual(e.texts(), ["open the red book"]);
  assert.equal(w.uploads, 0);
});

test("MIC-4 no other model gets sound before the sentence is over", async () => {
  const w = writer();
  const e = await on(w, {
    models: { speech: { connection: "openrouter", model: "maker/other" } },
  });
  await e.hear(say("open the red book"), silence(1300));
  assert.equal(w.lines.length, 0);
  assert.deepEqual([e.texts(), w.uploads], [["from the upload"], 1]);
});

test("STT-1 a pause in the sentence loses and doubles no word", async () => {
  const w = writer();
  const e = await on(w);
  await e.hear(say("open the red"), silence(700), say("book of anna"));
  await e.hear(silence(1300), say("and close it"), silence(1300));
  assert.equal(
    e.texts().join(" ").replaceAll("~", ""),
    "open the red book of anna and close it",
  );
  assert.equal(w.lines.length, 1, "one connection for all of them");
});

for (const [name, options, expected] of [
  ["doesn’t open", { opens: false }, "from the upload"],
  ["gives no answer", { refuses: true }, "from the upload"],
  [
    "and the upload both fail",
    { opens: false, upload: Error("offline") },
    "open the red book",
  ],
])
  test(`STT-1 when the live connection ${name}, the sentence is still there`, async () => {
    const w = writer(options);
    const e = await on(w);
    await e.hear(say("open the red book"), silence(1300));
    assert.deepEqual([e.texts(), w.uploads], [[expected], 1]);
  });

test("STT-1 after one that didn’t open it isn’t tried for 30 seconds", async () => {
  const w = writer({ opens: false });
  const e = await on(w);
  await e.hear(say("open the red book"), silence(1300));
  await e.hear(say("find anna"), silence(1300));
  const tries = w.lines.length;
  e.pass(31_000);
  await e.hear(say("close it"), silence(1300));
  assert.ok(w.lines.length > tries);
  assert.ok(tries <= 2, `${tries} tries`);
});

test("SPD-2 the words of a live service don’t wait for a slow reading on this computer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = writer();
  const e = await on(w);
  e.whisper.answers.push(...Array(9).fill(new Promise(() => {})));
  await e.hear(say("open the red book"), silence(1300));
  assert.deepEqual(e.texts(), []);
  t.mock.timers.tick(300);
  await settle();
  assert.deepEqual(e.texts(), ["open the red book"]);
});

test("CTL-9 “stop” waits for no service and isn’t part of the next sentence", async () => {
  const w = writer();
  const e = await on(w);
  await e.hear(say("stop"), silence(1300), say("open the red book"));
  await e.hear(silence(1300));
  assert.deepEqual(e.texts(), ["stop", "open the red book"]);
});

test("CST-3 at the monthly limit the words are read here", async () => {
  const w = writer({
    upload: Object.assign(Error("limit"), { code: "limit" }),
  });
  w.brains.listen = () => {
    throw Object.assign(Error("limit"), { code: "limit" });
  };
  const e = await on(w);
  await e.hear(say("open the red book"), silence(1300));
  assert.deepEqual(e.texts(), ["open the red book"]);
});

test("MIC-1 the connection ends with the microphone, and with another choice", async () => {
  const w = writer();
  const e = await on(w);
  await e.isaac.mic(false);
  await settle();
  assert.equal(w.lines[0].isOver(), true);
  await e.isaac.mic(true);
  e.personal.set("models", { speech: { connection: "local" } });
  assert.equal(w.lines.at(-1).isOver(), true);
});
