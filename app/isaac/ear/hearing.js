// Turns sentences into messages. A sentence is read on this computer in its first
// quiet moment. If it sounds finished it goes out, otherwise there is time to go on.
const { isNothing } = require("./local");
const { byName, isWhole, withoutStop } = require("./words");
const { shortest } = require("./sentences");
const { within } = require("./wait");

const tooLong = 15 * 50; // blocks. Longer ones are read only at their end
const short = 100; // blocks. So long is "stop". It's read early on slow computers too
const words = 15; // blocks of sound that can hold words

/**
 * createHearing({ local, cloud, control, playedBetween, language, onName, onMicOff,
 * onTrouble, tell })
 * onName(): a sentence begins with "Hey Isaac", so it is surely for Isaac (MIC-5).
 */
function createHearing({
  local,
  cloud,
  control,
  playedBetween,
  language,
  onName,
  onMicOff,
  onTrouble,
  tell,
}) {
  const halts = (text) => ["stop", "pause"].includes(order(text));
  const jobs = new Map(); // sentence id -> what became of it so far
  let line = Promise.resolve(); // finished sentences go out in their order

  function close(job) {
    job.over = true;
    job.controller.abort();
    jobs.delete(job.sentence.id);
  }
  /** Every sentence that was announced ends with words or with this. */
  function nothing(job) {
    if (job.over) return;
    close(job);
    const { id, beganAt, endedAt } = job.sentence;
    tell("NoWords", {
      utteranceId: id,
      ms: Math.max(0, Math.round((endedAt || beganAt) - beganAt)),
    });
  }

  // ---- While someone speaks

  function start(sentence) {
    const controller = new AbortController();
    jobs.set(sentence.id, { sentence, controller, reading: null });
    tell("SpeechStarted", { utteranceId: sentence.id, at: sentence.startedAt });
  }
  function giveUp(job) {
    job.reading?.controller.abort();
    job.reading = null;
  }
  const readable = (job, signal) =>
    local.read(job.sentence.pcm(), {
      signal: AbortSignal.any([signal, job.controller.signal]),
      language: language(),
      sure: job.sentence.sound >= words,
    });
  function read(job) {
    giveUp(job);
    const { sentence } = job;
    const controller = new AbortController();
    const reading = { controller, upTo: sentence.blocks.length };
    job.reading = reading;
    reading.text = readable(job, controller.signal).then((text) => {
      reading.found = text;
      if (job.reading === reading && !job.over) early(job, text);
      return text;
    });
    reading.text.catch(() => (reading.failed = true));
  }
  /** Without the name in front. Before "stop" it may be further on. */
  function wordsOf(text) {
    const { named, rest, first } = byName(text);
    return named && !first && !halts(rest) ? text : rest;
  }
  /** Words that may not be all yet. They stay on this computer. */
  function early(job, text) {
    const rest = wordsOf(text);
    if (rest && !job.ended)
      tell("Partial", {
        utteranceId: job.sentence.id,
        text: rest,
        at: job.sentence.startedAt,
      });
  }
  const isCurrent = ({ reading, sentence }) =>
    !!reading && !reading.failed && reading.upTo >= sentence.last;

  /** Asked again with every quiet block, so nothing here waits. */
  function quiet(sentence) {
    const job = jobs.get(sentence.id);
    if (!job) return false;
    if (isCurrent(job)) {
      const { found } = job.reading;
      return found != null && sounds(wordsOf(found));
    }
    job.failed ||= !!job.reading?.failed;
    const long = sentence.blocks.length;
    if (long <= tooLong && local.hasTime(long <= short) && !job.failed)
      read(job);
    return false;
  }
  const sounds = (text) => isWhole(text) || !!order(text);
  const order = (text) => (text ? control(text) : null);

  // ---- After the last word

  /** The words as read on this computer, or null if it couldn’t. */
  async function heardHere(job) {
    if (isCurrent(job)) {
      const text = await job.reading.text.catch(() => null);
      if (text != null) return text;
    } else giveUp(job);
    for (let tries = 0; tries < 2 && !job.over; tries++)
      try {
        return await readable(job, job.controller.signal);
      } catch (error) {
        if (error?.name === "TimeoutError") break;
      }
    return null;
  }
  async function heardThere(job, here) {
    // A cough isn’t worth sending.
    if (!(here || job.sentence.sound >= words)) return null;
    if (!cloud.isChosen() || order(wordsOf(here ?? ""))) return null;
    return within(
      cloud.limit,
      cloud.read(job.sentence.pcm(), {
        signal: job.controller.signal,
        language: language(),
      }),
    );
  }

  function send(job, text, playing) {
    const rest = wordsOf(text);
    // The microphone went off before the sentence was over. Half of it could
    // mean something else.
    if (job.cut && !sounds(rest)) return nothing(job);
    const { id, startedAt, endedAt } = job.sentence;
    // Before the words, so that Tasks knows they are meant for Isaac.
    const { named } = byName(text);
    if (named) onName();
    const said = withoutStop(rest);
    if (!/[\p{L}\p{N}]/u.test(said)) return nothing(job);
    close(job);
    tell("Final", {
      utteranceId: id,
      text: said,
      startedAt,
      endedAt,
      source: "spoken",
      ...(language() !== "auto" && { language: language() }),
      playing,
      ...(named && { named }),
    });
    if (control(said) === "mic_off") onMicOff();
  }

  async function finish(job, before) {
    const { startedAt, endedAt } = job.sentence;
    let playing = null; // nobody knows
    const known = playedBetween(startedAt, endedAt).then((p) => (playing = p));
    const here = await heardHere(job);
    if (job.over) return;
    if (job.broken && !halts(byName(here ?? "").rest)) return nothing(job);
    // "Stop" waits for nothing: not for a service, not for a sentence before it.
    // "Carry on" does wait, because that sentence may be a correction.
    const wanted = here && order(wordsOf(here));
    if (wanted && wanted !== "resume") {
      onTrouble(false);
      return send(job, here, playing);
    }
    let there = null;
    let failed = here == null;
    try {
      there = await heardThere(job, here);
      if (there != null) failed = false;
      // A service hears a thank-you in a silent room. The words here tell.
      if (there && isNothing(there, !!here)) there = null;
    } catch (error) {
      // The words from here are better than none. At the monthly limit they are
      // what is wanted (CST-3), and the microphone is fine.
      failed ||= error?.code !== "limit";
    }
    await Promise.all([before, known]);
    if (job.over) return;
    onTrouble(failed);
    send(job, there || here || "", playing);
  }

  function end(sentence, cut) {
    const job = jobs.get(sentence.id);
    if (!job) return;
    // Off in the middle of it. Only a "stop" still counts then.
    job.broken = cut && sentence.quiet < shortest;
    job.ended = true;
    job.cut = cut;
    const before = line;
    const done = finish(job, before).catch((error) => {
      console.error("A sentence was lost:", error);
      nothing(job);
    });
    // "Stop" can be done before the one before it.
    line = Promise.all([before, done]).then(() => {});
  }

  return {
    start,
    more: (sentence) => {
      const job = jobs.get(sentence.id);
      if (job) giveUp(job);
    },
    quiet,
    end,
    /** The Mac is locked or sleeps: nothing that was said before counts later. */
    dropAll: () => [...jobs.values()].forEach(nothing),
  };
}

module.exports = { createHearing };
