// A made-up voice, a made-up microphone and a pretend Whisper. Every word is a
// sound of its own strength, and the pretend Whisper reads the words back from
// the sound it is given. So a word that lost its beginning or end shows as "open~".
const { createEar } = require("../../../app/isaac/ear");
const { part } = require("../../../app/isaac/parts");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");

const length = 10; // blocks of a word
const vocabulary = [];
const strength = (word) => {
  if (!vocabulary.includes(word)) vocabulary.push(word);
  return 3000 + 20 * vocabulary.indexOf(word);
};
function block(level) {
  const data = Buffer.alloc(640);
  for (let i = 0; i < 320; i++)
    data.writeInt16LE(i % 2 ? level : -level, i * 2);
  return new Uint8Array(data);
}
const silence = (ms) => Array(ms / 20).fill(0);
const noise = (ms, level) => Array(ms / 20).fill(level);
/** "press sign in" -> the strength of each block, with short gaps in between. */
const say = (text) =>
  text
    .split(" ")
    .flatMap((word, i) => [
      ...(i ? silence(40) : []),
      ...Array(length).fill(strength(word)),
    ]);

/** What the pretend Whisper understands. */
function wordsIn(wav) {
  const pcm = Buffer.from(wav).subarray(44);
  const heard = [];
  let level = 0;
  for (let at = 0; at < pcm.length; at += 640) {
    const now = Math.abs(pcm.readInt16LE(at));
    const word = vocabulary[(now - 3000) / 20];
    if (now !== level && word) heard.push({ word, blocks: 0 });
    level = now;
    if (word) heard.at(-1).blocks++;
  }
  return heard
    .map(({ word, blocks }) => word + (blocks < length ? "~" : ""))
    .join(" ");
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function settle(times = 12) {
  for (let i = 0; i < times; i++) await tick();
}

/**
 * ear({ settings, brains, start }): Ear with everything around it. The time goes
 * on by 20 ms with every block of sound that is fed.
 */
function ear({
  settings = {},
  brains,
  start,
  control,
  time = 1_800_000_000_000,
  noWhisper = false,
  ...more
} = {}) {
  const mac = computer(start);
  const saved = { ...settings };
  const personal = pretend("personal", {
    get: (key) => saved[key],
    set: (key, value) => {
      saved[key] = value;
      personal.tell("change", key, value);
      return { ok: true };
    },
  });
  const orders = {
    stop: "stop",
    wait: "pause",
    "we eat": "near_stop",
    "carry on": "resume",
    "stop listening": "mic_off",
  };
  const tasks =
    more.tasks ??
    pretend("tasks", {
      control: control ?? ((text) => orders[text.replace(/\.$/, "")] ?? null),
    });
  const whisper = {
    reads: [], // what it was given to read
    answers: [], // for the next readings: text, an Error or a promise of them
    missing: noWhisper,
    available: () => !whisper.missing,
    stop() {},
    start: async () => "http://127.0.0.1:1/secret",
  };
  const request = async (url, { body, signal }) => {
    const text = wordsIn(await body.get("file").arrayBuffer());
    whisper.reads.push(text);
    const next = whisper.answers.shift();
    const answer = await Promise.race([
      next ?? text,
      new Promise((_, no) =>
        signal.addEventListener("abort", () => no(signal.reason)),
      ),
    ]);
    if (answer instanceof Error) throw answer;
    return Response.json({ text: answer === "" ? "" : answer + "." });
  };
  // The microphone: opened { onBlock, onEnd }, and whether it is still open.
  const mics = [];
  const opening = []; // what happens at the next tries: an Error or a promise
  const open = async (options) => {
    const mic = { ...options, isOpen: true };
    mics.push(mic);
    await opening.shift();
    if (options.signal.aborted) mic.isOpen = false;
    options.signal.throwIfAborted();
    options.onBlock(block(0));
    return { close: () => (mic.isOpen = false) };
  };
  const typing = [];
  const made = createEar({
    computer: mac,
    tasks,
    personal,
    brains,
    whisper,
    request,
    folder: "/nowhere",
    open,
    onTyped: (listener) => typing.push(listener),
    now: () => time,
    ...more,
  });
  const isaac = part("ear", made);
  const told = []; // [event, message], in their order
  const events =
    "SpeechStarted Partial Final NoWords Call UserTookOver MicState";
  for (const event of events.split(" "))
    isaac.on(event, (message) => told.push([event, message]));
  const all = (event) => told.filter(([e]) => e === event).map(([, m]) => m);
  return {
    isaac,
    mac,
    tasks,
    personal,
    saved,
    whisper,
    mics,
    opening,
    told,
    all,
    texts: () => all("Final").map((f) => f.text),
    type: (text) => typing.forEach((listener) => listener(text)),
    now: () => time,
    pass: (ms) => (time += ms),
    /** Feeds blocks of sound, given as their strength. */
    async hear(...sounds) {
      for (const level of sounds.flat()) {
        time += 20;
        mics.at(-1).onBlock(block(level));
        await settle(3);
      }
      await settle();
    },
  };
}

module.exports = { ear, say, silence, noise, settle, block, wordsIn };
