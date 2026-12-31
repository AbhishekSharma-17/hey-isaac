// When the user's words count, and the one question on the screen that "do it
// again" can answer.
const { doubtsOf } = require("./again");
const { agree, bare } = require("../yes-and-no");

// Nothing else may be in the sentence: "did you send it again?" allows nothing.
const wish = RegExp(
  `^(?:(?:${agree.join("|")}|please) )*(?:do|send|pay|share|run|accept|try) (?:it|this|that) again(?: (?:please|now))*$`,
);
const isWish = (text) => wish.test(bare(text));

/** When the user meant it: for speech when they began, for typing Enter. */
const since = (final) =>
  final.source === "typed" ? final.endedAt : final.startedAt;

function createReply(desk) {
  const { book, seats } = desk;

  /**
   * The one rule for all words that start or change something: they began after
   * the last Pause or Stop, and after these tasks paused or asked. All others
   * are only noted, or shown on a card.
   */
  const counts = (at = Infinity, ...ids) =>
    at >
    Math.max(
      seats.haltedAt,
      ...ids.map((id) => (id && book.memo(id)?.haltedAt) || 0),
    );

  /**
   * "Do it again": the step of the open question may happen once more, and only
   * its task goes on. False if there is no such question, or not for these words.
   */
  function reply(text, at) {
    const { question } = seats;
    if (!question || !isWish(text)) return false;
    const { id, step } = question;
    if (book.get(id)?.state !== "paused" || !counts(at, id)) return false;
    // A recording does its own step once more. All others need a new plan.
    if (!book.memo(id).replay?.fixed?.[step.stepId]) desk.correct(id, text);
    book.memo(id).permit = step;
    desk.goOn(id);
    return true;
  }

  /**
   * "Carry on" and nothing else: the user goes on without an answer, so that
   * isn't asked once more. False if there is nothing to go on with.
   */
  function carryOn(at) {
    const { question } = seats;
    const memo = question && counts(at, question.id) && book.memo(question.id);
    if (memo) {
      const doubts = doubtsOf(memo, book.words(question.id));
      const declined = [...doubts.declined, question.step];
      memo.doubts = { ...doubts, declined };
    }
    return desk.resume(undefined, at);
  }

  return { counts, reply, carryOn };
}

module.exports = { createReply, isWish, since };
