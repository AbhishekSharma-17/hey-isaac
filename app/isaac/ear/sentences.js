// Cuts the sound of the microphone into sentences. It knows only loud and quiet.
// What was said, and whether it sounds finished, is up to hearing.js.
const { randomUUID } = require("node:crypto");
const { Room, audible, power } = require("./sound");

const rate = 16000;
const ms = 20; // one block
const onset = 4; // blocks of sound that begin a sentence
const lead = 18; // blocks kept from before it, so that a soft first sound isn’t lost. The voice comes 4 late
const breath = 6; // a pause long enough to read what was said so far
const shortest = 13; // the pause after a sentence that sounds finished
const longest = 60; // the pause after any other: 1.2 s (MIC-6)
const talks = 500; // blocks. Whoever talks for 10 s gets half of that, or others in the room keep it open
const most = 6000; // two minutes without a pause
const voiced = 15; // blocks. So long is a voice, a knock is shorter
// Another voice in the room, a television or music is much softer than whoever speaks
// into the microphone: less than a sixth. It doesn't keep their sentence open.
const behind = 6 ** 2;
const lag = 50; // ms from the mouth to us. A sentence never began later than we say

/** How loud the voice in these blocks is, or 0 if there is too little of one. */
const loudness = (blocks) =>
  blocks.map((b) => b.level).toSorted((a, b) => b - a)[voiced - 1] ?? 0;

/**
 * When a block was recorded. Blocks can come late and in a bunch, but never
 * early, so the quickest of the last two seconds shows the right time.
 */
function blockClock(now) {
  let n = 0;
  let delays = [];
  return {
    next() {
      n++;
      delays = [...delays.slice(-99), now() - n * ms];
      return n;
    },
    delay: () => Math.min(...delays),
  };
}

/**
 * onStart(sentence), onMore(sentence): it goes on after a pause.
 * onGrow(sentence) -> how many blocks at its end hold no word, once that is known: then
 * it is over, however loud the room is. Asked with every block.
 * onQuiet(sentence) -> true if it sounds finished. Asked in every quiet moment.
 * onEnd(sentence, cut): cut means that the microphone was switched off.
 * A sentence: { id, startedAt, endedAt, beganAt, blocks, sound, quiet, last, pcm(), voicePcm(), voice() }.
 * voicePcm(): without the noise of the room, or null. voice(): how loud the voice in it is, or 0.
 */
function createSentences({ now, onStart, onGrow, onMore, onQuiet, onEnd }) {
  let room, clock, recent, run, current, hurrying;
  function reset() {
    room = new Room();
    clock = blockClock(now);
    recent = []; // the last blocks before a sentence
    run = 0; // loud blocks in a row
    current = null;
  }
  reset();

  const isSoft = (level) => level > Math.max(audible / 4, room.floor * 4);
  function hearVoice(u, level) {
    if (level <= u.voice()) return;
    u.loudest = [...u.loudest, level].sort((a, b) => a - b).slice(-voiced);
  }

  function begin(blocks, first) {
    const delay = clock.delay();
    const u = {
      id: randomUUID(),
      blocks,
      first: blocks[first].n,
      delay,
      startedAt: (blocks[first].n - 1) * ms + delay - lag,
      endedAt: 0,
      sound: blocks.slice(first).filter((b) => b.loud).length,
      quiet: 0,
      last: blocks.length, // so many blocks up to the last sound
      loudest: [],
      voice: () => (u.loudest.length < voiced ? 0 : u.loudest[0]),
      limit: room.limit,
      pcm: () => Buffer.concat(u.blocks.map((b) => b.data)),
      voicePcm: () =>
        u.blocks.at(-1).voice
          ? Buffer.concat(u.blocks.map((b) => b.voice ?? b.data))
          : null,
    };
    u.beganAt = u.startedAt;
    for (const { level } of blocks) hearVoice(u, level);
    current = u;
    onStart(u);
  }

  /** The exact times are known only now, when no block is under way any more. */
  function date(u) {
    const delay = clock.delay();
    u.startedAt = (u.first - 1) * ms + Math.min(u.delay, delay) - lag;
    u.endedAt = Math.max(
      u.startedAt,
      (u.blocks[u.last - 1]?.n ?? u.first) * ms + delay,
    );
  }

  function end(u, cut = false) {
    // One block less than the pause, so that no word is in two sentences.
    recent = u.quiet ? u.blocks.slice(-Math.min(u.quiet, lead - 1)) : [];
    run = 0;
    current = null;
    if (hurrying) hurrying.idle = shortest;
    date(u);
    onEnd(u, cut);
  }

  /** Nobody can wait for this one to end. The quietest moment lately divides it. */
  function split(u) {
    const levels = u.blocks.map((b) => b.level);
    let at = 0;
    let least = Infinity;
    for (let i = levels.length - 250; i < levels.length - 5; i++) {
      const moment = levels.slice(i, i + 5);
      const sum = moment.reduce((a, b) => a + b);
      if (sum < least)
        [least, at] = [sum, i + moment.indexOf(Math.min(...moment))];
    }
    const rest = u.blocks.splice(at);
    u.last = Math.min(u.last, at);
    u.quiet = 0;
    end(u);
    begin(rest, 0);
  }

  /**
   * The noise of a room starts a sentence before anyone knows that it’s the
   * room. Then only what stands out from it is kept, and a moment before that.
   */
  function settle(u) {
    u.limit = room.limit;
    const clear = u.blocks.map((b) => b.level > room.floor * 4);
    const first = clear.findIndex((c, i) => c && clear[i + 1]);
    const from = Math.max(0, (first < 0 ? clear.length : first) - lead);
    if (first >= 0) u.first = u.blocks[first].n;
    u.blocks = u.blocks.slice(from);
    u.last = first < 0 ? 0 : clear.lastIndexOf(true) + 1 - from;
    u.sound = first < 0 ? 0 : clear.filter(Boolean).length;
    onMore(u);
  }

  function go(u, block) {
    u.blocks.push(block);
    hearVoice(u, block.level);
    const near = u.voice() / behind;
    const isLoud = block.loud && block.level > near;
    if (room.limit > 2 * u.limit) settle(u);
    run = isLoud ? run + 1 : 0;
    if (isLoud) u.sound++;
    if (isLoud || (isSoft(block.level) && block.level > near / 5))
      u.last = u.blocks.length;
    // A short noise in a pause isn’t the next word.
    if (isLoud && (u.quiet < breath || run >= onset)) {
      if (u.quiet >= breath) onMore(u);
      u.quiet = 0;
    } else u.quiet++;
    const wordless = onGrow(u);
    if (wordless) {
      u.last = Math.max(0, u.blocks.length - wordless);
      u.quiet = Math.max(shortest, wordless);
      return end(u);
    }
    if (u.blocks.length >= most) return split(u);
    // A loud block may be the beginning of the next word. Then wait for it.
    if (run || u.quiet < breath) return;
    const isQuiet = u.blocks.length - u.last >= breath; // no soft sound either
    const finished = (isQuiet && onQuiet(u)) || hurrying;
    if (current !== u) return;
    const whole = u.blocks.length > talks ? longest / 2 : longest;
    if (u.quiet >= (finished ? shortest : whole)) end(u);
  }

  function hurry() {
    const over =
      (!current && ++hurrying.idle >= shortest) || --hurrying.left <= 0;
    if (!over) return;
    const { resolve } = hurrying;
    hurrying = null;
    if (current) end(current);
    resolve();
  }

  return {
    /** voice: the same moment without the noise of the room, if this computer can do that. */
    push(bytes, voice) {
      const data = Buffer.from(bytes);
      if (data.length !== (rate / 1000) * ms * 2) return;
      const n = clock.next();
      const heard = voice ?? data;
      const loud = room.loud(heard, !current);
      const block = { n, data, voice, loud, level: power(heard) };
      if (current) go(current, block);
      else {
        recent = [...recent.slice(1 - lead), block];
        run = loud ? run + 1 : 0;
        if (run >= onset) {
          let first = recent.length - onset;
          while (first > 0 && isSoft(recent[first - 1].level)) first--;
          begin(recent, first);
        }
      }
      if (hurrying) hurry();
    },
    /** The talk key was let go: the sentence ends with the next pause. */
    hurry: () =>
      new Promise((resolve) => {
        hurrying?.resolve();
        hurrying = { resolve, idle: 0, left: 2000 / ms };
      }),
    /** The talk key is down again. */
    calm() {
      hurrying?.resolve();
      hurrying = null;
    },
    /** The microphone is off. */
    close() {
      const u = current;
      if (u) end(u, true);
      hurrying?.resolve();
      hurrying = null;
      reset();
    },
  };
}

module.exports = { createSentences, lead, loudness, rate, shortest };
