// Sends a sentence to a speech service while it is still being said, if the user chose a
// model that writes along (MIC-4). The words are then there right after the last one.
// Whatever goes wrong here gives null, and the finished sentence goes the usual way.
const { whisperLanguage } = require("./languages");
const { lead } = require("./sentences");

const packet = 5; // blocks, 0.1 s
const again = 30_000; // ms until the next try after one that couldn’t be opened

/**
 * createAlong({ brains, use, language, now }): use() is the chosen model that writes
 * along, or null. At a pause and at the end the service is asked for its text.
 */
function createAlong({ brains, use, language, now }) {
  let line = null;
  let hears = null; // the turn that is being said
  let restsUntil = 0;
  let timer;

  function leave() {
    clearTimeout(timer);
    const old = line;
    line = null;
    old?.leave();
  }
  /** Opens the connection, because it takes longer than a short sentence. */
  function open() {
    const chosen = use();
    if (!chosen || now() < restsUntil) return null;
    clearTimeout(timer);
    if (line && !line.isOver()) return line;
    leave();
    const code = whisperLanguage(language());
    try {
      const made = brains.listen(chosen, {
        language: code && code !== "auto" ? code : undefined,
        onText: (text) => hears?.(text),
      });
      line = made;
      made.ready.then((isThere) => {
        if (!isThere && line === made) restsUntil = now() + again;
      });
    } catch {
      line = null; // for example at the monthly limit
    }
    return line;
  }
  function restLater() {
    clearTimeout(timer);
    if (!line) return;
    timer = setTimeout(leave, line.rest);
    timer.unref?.();
  }

  /**
   * One sentence. enough: blocks of sound before anything is sent, so a cough isn’t.
   * onWords(text, isOpen): the words so far. isOpen: they can still change.
   */
  function turn(sentence, { enough, onWords }) {
    const mine = open();
    let from = 0; // the number of the last block that was sent
    let isAsked = false;
    let isOver = false;
    const answers = [];
    const texts = [];
    const joined = (more) => [...texts, more].filter(Boolean).join(" ");

    function send(least) {
      const fresh = sentence.blocks.filter((b) => b.n > from);
      if (fresh.length < least) return;
      from = fresh.at(-1).n;
      mine.send(Buffer.concat(fresh.map((b) => b.data)));
    }
    function ask() {
      send(1);
      isAsked = true;
      const answer = mine.ask();
      answers.push(answer);
      answer.then((text) => {
        if (text) texts.push(text);
        if (text && isAsked && !isOver) onWords(joined(), false);
      });
    }
    hears = (text) => {
      // The first guess at half a word is often another language.
      const words = joined(text);
      if (!isOver && words.includes(" ")) onWords(words, true);
    };

    return {
      /** Does the service hear this sentence? Then its words count, not those from here. */
      isOn: () => !!from && mine.isOpen(),
      grow() {
        if (mine && !isAsked && sentence.sound >= enough) send(packet);
      },
      pause() {
        if (from && !isAsked && mine.isOpen()) ask();
      },
      more() {
        if (!isAsked) return;
        isAsked = false;
        from = Math.max(from, sentence.blocks.at(-1).n - lead);
      },
      /** -> the whole text, or null. */
      end() {
        isOver = true;
        restLater();
        if (!from) return Promise.resolve(null);
        // It was cut in two after two minutes, and the service has more than this half.
        if (sentence.blocks.at(-1).n < from) {
          leave();
          return Promise.resolve(null);
        }
        if (!isAsked) ask();
        return Promise.all(answers).then((all) =>
          all.includes(null) ? null : all.filter(Boolean).join(" "),
        );
      },
    };
  }

  return { open, turn, leave, isOpen: () => !!line?.isOpen() };
}

module.exports = { createAlong };
