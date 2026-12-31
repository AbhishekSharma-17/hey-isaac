// Whisper base on this computer. The program and its model come with Isaac, and
// nothing leaves the computer. whisper.js starts the program.
const { whisperLanguage } = require("./languages");
const { wavFile } = require("./sound");
const { rate } = require("./sentences");

const limit = 30_000;
const slowStart = 300; // ms for a second of silence. Then every bit counts

/**
 * Whisper normally looks at 30 seconds, also for a short command. On a slow
 * computer it gets the whole sentence and ten seconds of room, not less.
 */
function windowFor(bytes) {
  const places = Math.max(1024, Math.ceil(bytes / 640) + 512);
  return places < 1500 ? String(places) : null;
}

/** What Whisper writes for a clip without words, also on the internet. */
function isNothing(text, sure) {
  if (/^(?:\[.*\]|\(.*\)|\*.*\*|♪.*|you|thanks for watching)[.!]?$/i.test(text))
    return true;
  // It also writes these for a cough. People say them too, but not that shortly.
  return (
    !sure &&
    /^(?:thanks|thank you(?: (?:so|very) much)?|bye(?:[ -]bye)?)[.!]?$/i.test(
      text,
    )
  );
}

/** server: a WhisperServer. request: like the browser’s own function for requests. */
function createLocal({ server, request }) {
  let took = 0;
  let freeAt = 0;

  /** The words in it, or "". sure: there was sound for long enough to be words. */
  async function read(pcm, { signal, language = "en", sure = true } = {}) {
    const url = await server.start();
    signal?.throwIfAborted();
    const form = new FormData();
    const wav = new Blob([wavFile(pcm, rate)], { type: "audio/wav" });
    form.append("file", wav, "sentence.wav");
    const places = server.inferenceMs >= slowStart && windowFor(pcm.length);
    if (places) form.append("audio_ctx", places);
    form.append("response_format", "json");
    form.append("temperature", "0");
    form.append("language", whisperLanguage(language) ?? "auto");
    form.append("translate", "false");
    // No list of expected words: in our tests it made Whisper invent some.
    const started = performance.now();
    freeAt = started + took; // it goes on working on a sentence we gave up
    const signals = [AbortSignal.timeout(limit), ...(signal ? [signal] : [])];
    const res = await request(url + "/inference", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.any(signals),
    });
    if (!res.ok) throw Error("Whisper answered " + res.status);
    const { text } = (await res.json()) ?? {};
    if (typeof text !== "string") throw Error("Whisper sent no text");
    took = performance.now() - started;
    freeAt = 0;
    const line = text.replace(/\s+/g, " ").trim();
    return isNothing(line, sure) ? "" : line;
  }

  return {
    available: () => server.available(),
    warm: () => server.start(),
    read,
    /** Whether there is time to read a sentence that may still go on. */
    hasTime: (isShort) =>
      (isShort || took < 600) && performance.now() >= freeAt,
  };
}

module.exports = { createLocal, isNothing };
