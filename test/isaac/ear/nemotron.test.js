// Nemotron beside Whisper: who reads what, and what happens if one of them fails.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createNemotron } = require("../../../app/isaac/ear/nemotron");
const { createReader } = require("../../../app/isaac/ear/reader");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { ear, say, silence, settle } = require("./voice");

/** A pretend worker. answer(message) -> what it sends back, or nothing. load() the same for loading. */
function engine(answer, load = () => ({ text: "" })) {
  const started = [];
  const start = (file) => {
    const worker = Object.assign(new EventEmitter(), { file, got: [] });
    worker.postMessage = (message) => {
      worker.got.push(message);
      const back = message.sound ? answer(message) : load();
      if (back)
        setImmediate(() => {
          if (!worker.isKilled)
            worker.emit("message", { ...back, id: message.id });
        });
    };
    worker.kill = () => {
      worker.isKilled = true;
      setImmediate(() => worker.emit("exit", 0));
    };
    started.push(worker);
    return worker;
  };
  const nemotron = createNemotron({ file: () => "/models/n", start });
  return { nemotron, started, start };
}
const pcm = Buffer.alloc(3200, 1); // 0.1 s

test("Nemotron gets the sound with silence around it", async () => {
  const { nemotron, started } = engine(() => ({ text: " Open\n mail. " }));
  assert.equal(await nemotron.read(pcm, { language: "hi" }), "Open mail.");
  const [first] = started[0].got.filter((m) => m.sound);
  assert.equal(started.length, 1);
  assert.equal(started[0].file, "/models/n");
  assert.equal(first.language, "hi");
  assert.equal(first.sound.length, 16 * (1000 + 100 + 300));
  assert.equal(first.sound[15_999], 0);
  assert.ok(first.sound[16_000] > 0);
  assert.equal(first.sound.at(-1), 0);
});

test("a worker that dies fails what is under way, and the next reading starts a new one", async () => {
  let isDead = true;
  const { nemotron, started } = engine(() =>
    isDead ? null : { text: "stop" },
  );
  const lost = nemotron.read(pcm);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  started[0].emit("exit", 1);
  await assert.rejects(lost, /stopped/);
  isDead = false;
  assert.equal(await nemotron.read(pcm), "stop");
  assert.equal(started.length, 2);
});

test("a reading that is given up ends at once, and there is no time until the engine is done", async () => {
  const { nemotron, started } = engine(() => null);
  const controller = new AbortController();
  const reading = nemotron.read(pcm, { signal: controller.signal });
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  controller.abort();
  await assert.rejects(reading, { name: "AbortError" });
  assert.equal(nemotron.hasTime(true), false);
  started[0].emit("message", { id: started[0].got.at(-1).id, text: "late" });
  assert.equal(nemotron.hasTime(true), true);
});

test("a load that goes wrong is told and tried again with a new worker", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  let isBroken = true;
  const { nemotron, started } = engine(
    () => ({ text: "stop" }),
    () => (isBroken ? { error: "bad file" } : { text: "" }),
  );
  await assert.rejects(nemotron.warm(), /bad file/);
  assert.equal(nemotron.isWarm(), false);
  assert.match(String(log.mock.calls[0].arguments), /bad file/);
  assert.ok(started[0].isKilled);
  isBroken = false;
  assert.equal(await nemotron.read(pcm), "stop");
  assert.equal(nemotron.isWarm(), true);
  assert.equal(started.length, 2);
});

test("a sentence that is still being read when Isaac quits starts nothing again", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { nemotron, started } = engine(() => null);
  const reading = nemotron.read(pcm);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  nemotron.quit();
  await assert.rejects(reading, /stopped/);
  await assert.rejects(nemotron.read(pcm), /closing/);
  await assert.rejects(nemotron.warm(), /closing/);
  assert.equal(started.length, 1);
  assert.ok(started[0].isKilled);
  assert.equal(log.mock.callCount(), 0);
});

test("closed for another model it starts again when it is needed, also in the middle of loading", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const { nemotron, started } = engine(() => ({ text: "stop" }));
  const loading = nemotron.warm();
  nemotron.close();
  const again = nemotron.warm();
  await assert.rejects(loading);
  await again;
  assert.equal(await nemotron.read(pcm), "stop");
  assert.equal(started.length, 2);
  assert.equal(log.mock.callCount(), 0);
});

const says = (text) => ({
  asked: 0,
  available: () => true,
  hasTime: () => true,
  isWarm: () => true,
  warm: async () => {},
  async read() {
    this.asked++;
    if (text instanceof Error) throw text;
    return text;
  },
});
const reader = (whisper, other, isOn = true) =>
  createReader({ whisper, other, isOn: () => isOn });

test("requests go to the chosen model alone, and to Whisper if that one fails", async () => {
  const [whisper, other] = [says("poz"), says("Pause.")];
  assert.equal(await reader(whisper, other).read(pcm), "Pause.");
  assert.equal(whisper.asked, 0);
  assert.equal(await reader(whisper, other, false).read(pcm), "poz");
  assert.equal(await reader(whisper, says(Error("gone"))).read(pcm), "poz");
  await assert.rejects(reader(says(Error("a")), says(Error("b"))).read(pcm));
});

test("a Nemotron that hangs doesn’t hold back the words, Whisper reads them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hangs = { ...says(""), read: () => new Promise(() => {}) };
  const reading = reader(says("Stop."), hangs).read(pcm);
  await new Promise(setImmediate);
  t.mock.timers.tick(2200);
  assert.equal(await reading, "Stop.");
});

test("Whisper reads until Nemotron is loaded, and a failed load is not tried with every sentence", async () => {
  let warm = false;
  let tries = 0;
  const other = {
    ...says("from Nemotron"),
    isWarm: () => warm,
    hasTime: () => false, // it is busy with loading
    async warm() {
      tries++;
      throw Error("gone");
    },
  };
  const both = reader(says("from Whisper"), other);
  for (let i = 0; i < 3; i++)
    assert.equal(await both.read(pcm), "from Whisper");
  assert.equal(tries, 1);
  assert.equal(both.hasTime(true), true);
  warm = true;
  assert.equal(await both.read(pcm), "from Nemotron");
  assert.equal(both.hasTime(true), false);
  // Without Whisper there is nobody else to wait with.
  warm = false;
  const alone = { ...says(""), available: async () => false };
  assert.equal(await reader(alone, other).read(pcm), "from Nemotron");
});

test("STT-1 Isaac hears with Nemotron once it is chosen and there, and with Whisper after it is deleted", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "isaac-speech-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const id = "nemotron-3.5-asr-0.6b";
  const { start, started } = engine(() => ({ text: "Open the mail." }));
  const e = ear({ folder, startNemotron: start });
  await e.isaac.mic(true);
  const speak = async () => {
    await e.hear(silence(400), say("open mail"), silence(400));
    await settle(60);
  };
  await e.personal.set("speechModel", id);
  await speak();
  assert.equal(started.length, 0, "it isn't on the disk");
  writeFileSync(join(folder, id + ".model"), "");
  await speak(); // Whisper still, while the other one loads
  await speak();
  assert.equal(started[0].file, join(folder, id + ".model"));
  assert.deepEqual(e.texts(), ["open mail", "open mail", "Open the mail"]);
  const freed = new Promise((resolve) => started[0].on("exit", resolve));
  await e.personal.set("size", "light");
  await freed;
  await e.personal.set("speechModel", id);
  await settle();
  assert.equal(started.length, 2);
  const ends = new Promise((resolve) => started[1].on("exit", resolve));
  e.isaac.close();
  await ends;
  if (process.platform !== "darwin") return; // only there it can be deleted
  await e.isaac.remove(id);
  await speak();
  assert.equal(e.texts().at(-1), "open mail");
});

test("STT-4 Whisper base can be deleted while the other model can hear, and comes back", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "isaac-speech-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const id = "nemotron-3.5-asr-0.6b";
  const { start } = engine(() => ({ text: "Open the mail." }));
  const e = ear({ folder, startNemotron: start });
  t.after(() => e.isaac.close());
  const whisper = async () => (await e.isaac.models())[0];
  await assert.rejects(e.isaac.remove("whisper-base"), /one speech model/);
  await e.personal.set("speechModel", id);
  writeFileSync(join(folder, id + ".model"), "");
  await e.isaac.remove("whisper-base");
  assert.equal((await whisper()).state, "none");
  assert.match((await whisper()).good, /^Deleted/);
  await e.isaac.mic(true);
  await e.hear(silence(400), say("open mail"), silence(400));
  await settle(60);
  assert.deepEqual(e.texts(), ["Open the mail"], "also the first sentence");
  await e.isaac.download("whisper-base");
  assert.equal((await whisper()).state, "ready");
  if (process.platform !== "darwin") return; // only there the other one can be deleted
  await e.isaac.remove("whisper-base");
  await e.isaac.remove(id);
  assert.equal((await whisper()).state, "ready", "somebody has to hear");
});
