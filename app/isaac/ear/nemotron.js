// Nemotron on this computer. Nothing leaves the computer. It is downloaded only
// if the user picks it, see models.js. The engine runs in nemotron-worker.js.
const { join } = require("node:path");
const { rate } = require("./sentences");

const limit = 30_000;
const loads = 60_000; // the very first start prepares the graphics chip
// It loses the first word of a short clip that begins at once. Measured with the
// user's 40 recordings: these heard all 8 short commands, without them 6.
const before = 1000; // ms of silence
const after = 300;

/** What the engine takes: numbers from -1 to 1, with silence around them. */
function soundOf(pcm) {
  const from = (before * rate) / 1000;
  const count = pcm.length >> 1;
  const sound = new Float32Array(from + count + (after * rate) / 1000);
  for (let i = 0; i < count; i++)
    sound[from + i] = pcm.readInt16LE(i * 2) / 32768;
  return sound;
}

const fork = (file) =>
  require("electron").utilityProcess.fork(
    join(__dirname, "nemotron-worker.js"),
    [file],
    { serviceName: "Isaac Speech" },
  );

/** The promise, or the reason of the signal if that comes first. */
function unless(signal, promise) {
  if (!signal) return promise;
  const { promise: stopped, reject } = Promise.withResolvers();
  const stop = () => reject(signal.reason);
  if (signal.aborted) stop();
  signal.addEventListener("abort", stop, { once: true });
  return Promise.race([stopped, promise]).finally(() =>
    signal.removeEventListener("abort", stop),
  );
}

/** createNemotron({ file, start }): file() of the model. start(file) -> the worker's process. */
function createNemotron({ file, start = fork }) {
  // { process, waiting: id -> { resolve, reject }, loaded, isWarm, isUnwanted }
  let worker = null;
  let isOver = false; // Isaac quits
  let count = 0;
  let took = 0;

  function running() {
    if (isOver) throw Error("Isaac is closing.");
    if (worker) return worker;
    const mine = { process: start(file()), waiting: new Map() };
    mine.process.on("message", ({ id, text, error }) => {
      const asked = mine.waiting.get(id);
      mine.waiting.delete(id);
      if (typeof text === "string") asked?.resolve(text);
      else asked?.reject(Error("Nemotron failed: " + error));
    });
    mine.process.on("exit", () => {
      if (worker === mine) worker = null;
      for (const { reject } of mine.waiting.values())
        reject(Error("Nemotron stopped."));
    });
    return (worker = mine);
  }
  function end(mine) {
    if (worker === mine) worker = null;
    mine.process.kill();
  }
  /** Until it is needed again. */
  function close() {
    if (!worker) return;
    worker.isUnwanted = true;
    end(worker);
  }

  async function ask(mine, message, ms, signal) {
    const id = ++count;
    const { promise, resolve, reject } = Promise.withResolvers();
    mine.waiting.set(id, { resolve, reject });
    const timer = setTimeout(() => {
      reject(new DOMException("Nemotron took too long.", "TimeoutError"));
      if (worker === mine) end(mine);
    }, ms);
    mine.process.postMessage({ id, ...message });
    try {
      return await unless(signal, promise);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Loads it. The next reading then starts at once. */
  async function warm() {
    const mine = running();
    mine.loaded ??= ask(mine, {}, loads).then(
      () => (mine.isWarm = true),
      (error) => {
        if (!mine.isUnwanted) console.error("Nemotron didn’t start:", error);
        end(mine); // the next try gets a new one
        throw error;
      },
    );
    await mine.loaded;
    return mine;
  }

  /** The words in it, or "". */
  async function read(pcm, { signal, language = "en" } = {}) {
    signal?.throwIfAborted();
    const mine = await unless(signal, warm());
    const started = performance.now();
    const text = await ask(
      mine,
      { sound: soundOf(pcm), language },
      limit,
      signal,
    );
    took = performance.now() - started;
    return text.replace(/\s+/g, " ").trim();
  }

  return {
    async warm() {
      await warm();
    },
    /** Whether it is loaded, so that a reading starts at once. */
    isWarm: () => !!worker?.isWarm,
    read,
    close,
    /** For good. A sentence that is still being read must not start it again. */
    quit() {
      isOver = true;
      close();
    },
    /** Whether there is time to read a sentence that may still go on. */
    hasTime: (isShort) => (isShort || took < 600) && !worker?.waiting.size,
  };
}

module.exports = { createNemotron };
