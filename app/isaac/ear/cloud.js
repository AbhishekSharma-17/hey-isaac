// Speech services on the internet: how they want a sentence and how they answer.
// Addresses, keys, the limit and the bill belong to Brains. Only a finished
// sentence gets here, and only if the user chose such a service (MIC-4). For models
// that write along see along.js.
const { whisperLanguage } = require("./languages");
const { wavFile } = require("./sound");
const { rate } = require("./sentences");
const { hum } = require("./models");

const limit = 15_000;
// What reads a finished sentence when a model that writes along isn’t ready.
const instead = { openrouter: "microsoft/mai-transcribe-2.5" };

function letter(connection, model, wav, language) {
  const form = new FormData();
  form.append("file", new Blob([wav], { type: "audio/wav" }), "sentence.wav");
  const code = whisperLanguage(language);
  const known = code && code !== "auto";
  if (connection === "elevenlabs") {
    form.append("model_id", model);
    form.append("tag_audio_events", "false"); // no "(laughter)"
    if (known) form.append("language_code", code);
    return { path: "/speech-to-text", form };
  }
  form.append("model", model);
  form.append("response_format", "json");
  if (known) form.append("language", code);
  return { path: "/audio/transcriptions", form };
}

function createCloud({ brains, personal }) {
  const chosen = () => {
    const speech = personal.get("models")?.speech;
    return speech?.connection && speech.connection !== "local" ? speech : null;
  };
  /** Some time with a model that writes along, from the last sound to the words. */
  async function testLive(use) {
    const line = brains.listen(use, { onText: () => {} });
    try {
      if (await line.ready) {
        line.send(hum(1));
        const started = performance.now();
        if ((await line.ask()) != null) return performance.now() - started;
      }
    } finally {
      line.leave();
    }
    throw Error("The live connection couldn’t be opened. Try again.");
  }
  return {
    isChosen: () => !!chosen(),
    /** The chosen model, if it writes along. */
    live: () => (chosen()?.live ? chosen() : null),
    /** A sentence will come soon. */
    wake() {
      const { connection } = chosen() ?? {};
      if (connection)
        Promise.resolve()
          .then(() => brains.wake(connection))
          .catch(() => {}); // the sentence itself will tell
    },
    async read(pcm, { signal, language, use = chosen() }) {
      const { connection } = use;
      const model = use.live ? instead[connection] : use.model;
      const answer = await brains.sound(
        connection,
        {
          ...letter(connection, model, wavFile(pcm, rate), language),
          model,
          audioSec: pcm.length / 2 / rate,
        },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(limit)]) },
      );
      if (typeof answer?.text !== "string")
        throw Error("The speech service sent no text");
      return answer.text.replace(/\s+/g, " ").trim();
    },
    /** One second of a made-up voice, sent when the user presses Test (SET-3). */
    async test(use) {
      const seconds = (ms) => ({ seconds: Math.round(ms) / 1000 });
      if (use.live) return seconds(await testLive(use));
      const { signal } = new AbortController();
      const started = performance.now();
      await this.read(hum(1), { signal, language: "auto", use });
      return seconds(performance.now() - started);
    },
    limit,
  };
}

module.exports = { createCloud };
