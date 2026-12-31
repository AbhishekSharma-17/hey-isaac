// A head start on a new request. Isaac looks at the screen as soon as someone speaks, and
// asks the model at their first pause, with the words that this computer read by itself.
// If those turn out to be the whole request, the answer is there sooner, with any model.
// Otherwise it is thrown away. Nothing is done, shown or remembered before the last word.
const { isWhole } = require("../ear/words");
const { control } = require("./control");
const { isJob } = require("./size");
const { quietly } = require("./time");

const OLD = 4000; // ms. The screen may have gone on since such a picture
const SHORT = 4; // words. “Open my notes” is done without a model
const MOST = 3; // thoughts for one sentence. With a key each of them costs

/** “Open WhatsApp.” and “open what’s app” are the same words. */
const letters = (text) =>
  text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/** inputOf({ id, epoch, text, view }): the first question of a task with these words. */
function createEarly(desk, inputOf) {
  const { book, brains, eyes } = desk;
  const sentences = new Map(); // utteranceId -> { picture, thought, count }
  const isFresh = (picture) => Date.now() - picture.at < OLD;
  const isIdle = () =>
    !desk.active().length && !desk.questions.any() && !desk.isRecording?.();

  /** “Close the two extra tabs” looks like “close Notes”, but only a model can do it. */
  function isLocal(text) {
    const phrase = desk.phraseIn(text);
    const isShort = text.trim().split(/\s+/).length <= SHORT;
    return !!phrase && (!!phrase.step || !!phrase.wish.goesOn || isShort);
  }

  function look() {
    // An app that nobody allowed yet is asked for only once there is a task.
    const place = desk.lookedAt();
    const where = place === "browser" && { where: "browser" };
    const seen = quietly(() => eyes.capture({ mayAsk: false, ...where }));
    const view = seen.then((v) => (v && !v.held ? v : null));
    return { at: Date.now(), place, view };
  }
  function drop(sentence) {
    sentence.thought?.stop.abort();
    sentence.thought = null;
  }

  /** Someone began to speak. */
  function start(utteranceId) {
    if (!isIdle()) return;
    quietly(() => brains.ready());
    sentences.set(utteranceId, { picture: look(), thought: null, count: 0 });
  }

  /** The words so far, at a pause. */
  function hear(utteranceId, text) {
    const sentence = sentences.get(utteranceId);
    if (!sentence || letters(text) === sentence.thought?.letters) return;
    drop(sentence);
    // What the decision model sorts, and what needs no model, isn't thought about.
    if (!isIdle() || desk.sorts() || !isWhole(text)) return;
    if (control(text) || isLocal(text) || sentence.count >= MOST) return;
    sentence.count++;
    if (!isFresh(sentence.picture)) sentence.picture = look();
    sentence.thought = think(text, sentence.picture);
  }

  function think(text, picture) {
    const id = book.newId();
    const stop = new AbortController();
    const { signal } = stop;
    const role = isJob(text) ? "deep" : "fast";
    const reply = quietly(async () => {
      const view = await picture.view;
      if (!view || signal.aborted) return null;
      const input = inputOf({ id, epoch: 0, text, view });
      return brains.think(role, input, { signal, ahead: true });
    });
    const { place } = picture;
    return { id, role, stop, reply, place, letters: letters(text) };
  }

  /** What is there for the task with these words: { picture?, thought? }. */
  function take(utteranceId, text) {
    const { picture, thought } = sentences.get(utteranceId) ?? {};
    const isSame = !!thought && thought.letters === letters(text);
    if (isSame) sentences.delete(utteranceId); // or `end` would stop it
    return {
      // The thought is about this very picture.
      ...(picture && (isSame || isFresh(picture)) && { picture }),
      ...(isSame && { thought }),
    };
  }

  /** The sentence is over, or it was only a sound. */
  function end(utteranceId) {
    const sentence = sentences.get(utteranceId);
    if (sentence) drop(sentence);
    sentences.delete(utteranceId);
  }

  return { start, hear, take, end };
}

module.exports = { createEarly };
