// The speech models that run on this computer, and getting the ones that don’t
// come with Isaac. A model without a file can’t be used yet: it wasn’t tried with
// the user’s voice, or its engine isn’t there for this computer.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { pipeline } = require("node:stream/promises");
const path = require("node:path");

const builtIn = "whisper-base";
const nemotron = "nemotron-3.5-asr-0.6b";
const hasEngine = process.platform === "darwin" && process.arch === "arm64";
const known = [
  {
    id: builtIn,
    name: "Whisper base",
    sizeMb: 60,
    memoryMb: 230, // measured on the user's Mac
    languages: ["en"],
    good: "Built in. English, and simple requests in many other languages.",
  },
  {
    id: "qwen3-asr-0.6b",
    name: "Qwen3-ASR 0.6B",
    sizeMb: 850,
    memoryMb: 1000,
    languages: ["en"],
    good: "Best for English.",
  },
  {
    id: nemotron,
    name: "Nemotron 3.5 ASR 0.6B",
    sizeMb: 751,
    memoryMb: 320, // measured on the user's Mac
    languages: ["en", "hi"],
    good: "Best for Hindi, and for Hindi and English mixed. In English it hears short requests better than Whisper base.",
    ...(hasEngine && {
      file: {
        url: "https://huggingface.co/handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf/resolve/53ce288f69326b415aeef030cfcb02a08a8096dd/nemotron-3.5-asr-streaming-0.6b-Q8_0.gguf",
        bytes: 751_094_240,
        sha256:
          "b94545b313b3223fda7b2857a52681da813935c2127643d1e9ff0c23d988089c",
      },
    }),
  },
];

const fault = (code, message) => Object.assign(Error(message), { code });

async function digestOf(file) {
  const hash = createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
}
const sizeOf = (file) =>
  fs.promises.stat(file).then(
    ({ size }) => size,
    () => 0,
  );

/**
 * createModels({ readers, request, folder, list }): folder is where models are kept.
 * readers: model id -> what reads with it, see local.js.
 * A model that can be fetched has file: { url, bytes, sha256 }.
 */
function createModels({ readers, request, folder, list = known }) {
  const loading = new Map(); // id -> { controller, done, part }
  const pathOf = (id) => path.join(folder, id + ".model");
  const partOf = (id) => pathOf(id) + ".part";

  function find(id) {
    const model = list.find((m) => m.id === id);
    if (!model)
      throw fault("not_found", "Isaac doesn’t know this speech model.");
    return model;
  }
  function fetchable(id) {
    const model = find(id);
    if (!model.file)
      throw id === builtIn
        ? fault("built_in", "Whisper base belongs to Isaac.")
        : fault("not_available", `${model.name} isn’t available yet.`);
    return model;
  }

  async function describe({ file, ...model }) {
    const { id } = model;
    if (id === builtIn) {
      const isThere = await readers[id].available(); // on Linux it answers later
      return { ...model, state: isThere ? "ready" : "none" };
    }
    if (!file) return { ...model, state: "none", available: false };
    const busy = loading.has(id);
    const there = await sizeOf(busy ? partOf(id) : pathOf(id));
    if (!busy && there === file.bytes) return { ...model, state: "ready" };
    const part = busy ? there : await sizeOf(partOf(id));
    return {
      ...model,
      state: busy ? "loading" : "none",
      ...(part && { percent: Math.floor((part / file.bytes) * 100) }),
    };
  }

  /** Goes on where an earlier try ended, if the server can do that. */
  async function get({ id, name, file }, signal) {
    if ((await sizeOf(pathOf(id))) === file.bytes) return;
    await fs.promises.mkdir(folder, { recursive: true });
    const part = partOf(id);
    signal.throwIfAborted();
    let from = await sizeOf(part);
    if (from > file.bytes) from = 0;
    if (from < file.bytes) {
      const res = await request(file.url, {
        signal,
        headers: from ? { Range: `bytes=${from}-` } : {},
      });
      if (!res.ok || !res.body)
        throw fault(
          "offline",
          `${name} couldn’t be downloaded (${res.status}).`,
        );
      const goesOn =
        res.status === 206 &&
        res.headers.get("content-range")?.startsWith(`bytes ${from}-`);
      if (res.status === 206 && !goesOn)
        throw fault("damaged", "The server sent another part than asked for.");
      let size = goesOn ? from : 0;
      async function* counted(chunks) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > file.bytes)
            throw fault("damaged", "The file is too long.");
          yield chunk;
        }
      }
      const out = fs.createWriteStream(part, { flags: goesOn ? "a" : "w" });
      await pipeline(res.body, counted, out, { signal });
    }
    if ((await sizeOf(part)) < file.bytes)
      throw fault("offline", `The download of ${name} broke off. Try again.`);
    if ((await digestOf(part)) !== file.sha256)
      throw fault("damaged", `The file of ${name} isn’t genuine.`);
    signal.throwIfAborted();
    await fs.promises.rename(part, pathOf(id));
  }

  async function download(id) {
    const model = fetchable(id);
    if (loading.has(id)) return loading.get(id).done;
    const controller = new AbortController();
    const done = get(model, controller.signal)
      .catch(async (error) => {
        // Going on with a wrong file would never make it right.
        if (error.code === "damaged")
          await fs.promises.rm(partOf(id), { force: true });
        throw controller.signal.aborted
          ? fault("stopped", "The download was stopped.")
          : error;
      })
      .finally(() => loading.delete(id));
    loading.set(id, { controller, done });
    return done;
  }

  /** What is there already stays, so that it can go on later. */
  async function cancel(id) {
    find(id);
    const under = loading.get(id);
    under?.controller.abort();
    await under?.done.catch(() => {});
  }

  async function remove(id) {
    fetchable(id);
    await cancel(id);
    for (const file of [pathOf(id), partOf(id)])
      await fs.promises.rm(file, { force: true });
  }

  /** How long five seconds of sound take here (STT-3). */
  async function test(id) {
    if (find(id).id !== builtIn) fetchable(id);
    const local = readers[id];
    if ((await describe(find(id))).state !== "ready" || !local)
      throw fault("not_available", "This model isn’t on this computer.");
    await local.warm();
    const started = performance.now();
    await local.read(hum(5));
    const seconds = (performance.now() - started) / 1000;
    const verdict =
      seconds <= 1
        ? "Runs well on this computer"
        : seconds <= 2.5
          ? "Works, but slowly"
          : "Too slow on this computer";
    return { seconds: Math.round(seconds * 100) / 100, verdict };
  }

  return {
    /** Its file, once all of it is there and was checked. */
    fileOf: (id) => (fs.existsSync(pathOf(id)) ? pathOf(id) : null),
    models: () => Promise.all(list.map(describe)),
    download,
    cancel,
    remove,
    test,
  };
}

/** A made-up voice that says nothing. Only the time counts. */
function hum(seconds, rate = 16000) {
  const pcm = Buffer.alloc(seconds * rate * 2);
  for (let i = 0; i < seconds * rate; i++) {
    const t = i / rate;
    const syllable = Math.max(0, Math.sin(2 * Math.PI * 3 * t));
    const tone =
      Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 720 * t);
    pcm.writeInt16LE(Math.round(5000 * syllable * tone), i * 2);
  }
  return pcm;
}

module.exports = { createModels, hum, builtIn, nemotron };
