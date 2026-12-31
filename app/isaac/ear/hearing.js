// Turns sentences into messages. A sentence is read on this computer in its first
// quiet moment. If it sounds finished it goes out, otherwise there is time to go on.
const { isNothing } = require("./local");
const { byName, isWhole, withoutStop } = require("./words");
const { loudness, shortest } = require("./sentences");
const { within } = require("./wait");

const tooLong = 15 * 50; // blocks. Longer ones are read only at their end
const short = 100; // blocks. So long is "stop". It's read early on slow computers too
const words = 15; // blocks of sound that can hold words
// While a room stays loud, nothing gets quiet when the speaker is done. So the end of the
// sentence is read by itself: 1.2 s without a word are as good as silence.
const still = 60; // blocks
const next = 25; // blocks from one such reading to the next. In mere noise soon more
const rarest = 100;
// Read by itself, one piece in six of real speech seems empty. So an empty one only counts
// if it is also this much softer than the voice, or the third in a row.
const faint = 2.5 ** 2;
// What goes on right behind a request and is this much softer is somebody else in the room.
const softer = 4 ** 2;
const after = 3000; // ms
const patience = 300; // ms for the words from here once a live service has its own

/**
 * createHearing({ local, cloud, along, control, isClear, playedBetween, language, onName,
 * onMicOff, onTrouble, tell })
 * isClear(text): these words need no better reading.
 * onName(): a sentence begins with "Hey Isaac", so it is surely for Isaac (MIC-5).
 */
function createHearing({
  local,
  cloud,
  along,
  control,
  isClear = () => false,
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
  let noises = 0; // sentences in a row that were only the noise of the room
  let front = null; // { level, until }: the last voice that spoke to Isaac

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
    const job = { sentence, controller, reading: null };
    job.turn = along.turn(sentence, {
      enough: words,
      onWords: (text, isOpen) => job.over || early(job, text, isOpen),
    });
    jobs.set(sentence.id, job);
    cloud.wake();
    tell("SpeechStarted", { utteranceId: sentence.id, at: sentence.startedAt });
  }
  function giveUp(job) {
    job.reading?.controller.abort();
    job.reading = null;
  }
  async function readable({ sentence, controller }, signal) {
    const options = {
      signal: AbortSignal.any([signal, controller.signal]),
      language: language(),
      sure: sentence.sound >= words,
    };
    const voice = sentence.voicePcm();
    const text = await local.read(sentence.pcm(), options);
    // Music can hide short words. The voice alone is heard a little worse, so only then.
    return text || !voice ? text : local.read(voice, options);
  }
  function read(job) {
    giveUp(job);
    const { sentence } = job;
    const controller = new AbortController();
    const reading = { controller, upTo: sentence.blocks.length };
    job.reading = reading;
    reading.text = readable(job, controller.signal).then((text) => {
      reading.found = text;
      if (job.reading === reading && !job.over && !job.turn.isOn())
        early(job, text);
      return text;
    });
    reading.text.catch(() => (reading.failed = true));
  }
  /** Is it the room behind the voice that spoke just now? Then no request. */
  function isBehind({ startedAt, endedAt, voice }, here) {
    const isRoom =
      !!front && startedAt < front.until && voice() * softer < front.level;
    if (isRoom) front.until = endedAt + after;
    else if (here) front = { level: voice(), until: endedAt + after };
    return isRoom;
  }
  /** So many blocks at its end hold no word, or 0 if nobody knows. */
  function wordless(job) {
    const { sentence, tail } = job;
    const long = sentence.blocks.length;
    if (tail?.isOver) return still + long - tail.upTo;
    if (tail && !tail.isRead) return 0;
    const since = long - (tail?.upTo ?? still);
    if (sentence.quiet || since < next) return 0;
    const blocks = sentence.blocks.slice(-still);
    const isFaint = loudness(blocks) * faint < sentence.voice();
    if (!isFaint && since < Math.min(rarest, next * 2 ** noises)) return 0;
    if (job.failed || !local.hasTime(true)) return 0;
    const mine = { upTo: long, isRead: false, isOver: false, empty: 0 };
    job.tail = mine;
    const end = blocks.map((b) => b.data);
    local
      .read(Buffer.concat(end), {
        signal: job.controller.signal,
        language: language(),
        sure: true,
      })
      .then(
        (text) => {
          if (/[\p{L}\p{N}]/u.test(text)) return;
          mine.empty = (tail?.empty ?? 0) + 1;
          mine.isOver = isFaint || mine.empty >= 3;
        },
        () => {}, // then only silence ends it, as before
      )
      .finally(() => (mine.isRead = true));
    return 0;
  }
  /** Without the name in front. Before "stop" it may be further on. */
  function wordsOf(text) {
    const { named, rest, first } = byName(text);
    return named && !first && !halts(rest) ? text : rest;
  }
  /** Words that may not be all yet. isOpen: somebody is still speaking. */
  function early(job, text, isOpen) {
    const rest = wordsOf(text);
    if (rest && !job.ended)
      tell("Partial", {
        utteranceId: job.sentence.id,
        text: rest,
        at: job.sentence.startedAt,
        ...(isOpen && { open: true }),
      });
  }
  const isCurrent = ({ reading, sentence }) =>
    !!reading && !reading.failed && reading.upTo >= sentence.last;

  /** Asked again with every quiet block, so nothing here waits. */
  function quiet(sentence) {
    const job = jobs.get(sentence.id);
    if (!job) return false;
    if (sentence.quiet >= shortest) job.turn.pause();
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
  /** Hindi takes this computer seconds. A live service that has the words is enough then. */
  const hereInTime = (job) =>
    Promise.race([
      heardHere(job),
      job.live.then(
        (text) =>
          new Promise((resolve) => {
            if (text) setTimeout(resolve, patience, null);
          }),
      ),
    ]);
  async function heardThere(job, here) {
    // A cough isn’t worth sending.
    if (!(here || job.sentence.sound >= words)) return null;
    const rest = wordsOf(here ?? "");
    if (!cloud.isChosen() || order(rest) || isClear(rest)) return null;
    const live = await job.live;
    if (live != null || job.over) return live;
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
    const here = await hereInTime(job);
    if (job.over) return;
    if (job.broken && !halts(byName(here ?? "").rest)) return nothing(job);
    // "Stop" waits for nothing: not for a service, not for a sentence before it.
    // "Carry on" does wait, because that sentence may be a correction.
    const wanted = here && order(wordsOf(here));
    // Somebody else in the room, or its noise. A soft “stop” and the name still count.
    const isRoom =
      isBehind(job.sentence, here) ||
      (here === "" && (!!job.tail?.isOver || noises > 0));
    noises = isRoom ? noises + 1 : 0;
    if (isRoom && !wanted && !byName(here ?? "").named) return nothing(job);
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
      if (there && isNothing(there, here !== "")) there = null;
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
    job.live = job.turn.end();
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
    grow(sentence) {
      const job = jobs.get(sentence.id);
      if (!job) return 0;
      job.turn.grow();
      return wordless(job);
    },
    more: (sentence) => {
      const job = jobs.get(sentence.id);
      if (!job) return;
      giveUp(job);
      job.turn.more();
    },
    quiet,
    end,
    /** The Mac is locked or sleeps: nothing that was said before counts later. */
    dropAll: () => [...jobs.values()].forEach(nothing),
  };
}

module.exports = { createHearing };
