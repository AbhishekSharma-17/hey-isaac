// Nothing that counts only once happens twice (CTL-16). What is surely the same
// step is refused, and the model hears of it. In doubt Isaac pauses and asks.
// "Do it again" as the reply is a permit: for that one step, once (reply.js).
const { plain } = require("./control");
const { describe, once, isSame, effectOf, isLasting } = require("./steps");

const MOST = 3; // questions in a row without any new words of the user

/** `at` is the length of memo.done, `said` that of the user's words by then. */
const factOf = (label, more) => ({
  label,
  effect: effectOf(label),
  isUnsure: false,
  goal: null, // the step of the checklist, in words, and its id
  stepId: null,
  goals: [], // all steps of that plan. Older ones may be the same by another name
  run: null,
  plans: 0,
  at: 0,
  said: 0,
  ...more,
});

const labels = (facts) => facts.filter((f) => f.isUnsure).map((f) => f.label);

/** A recorded step in the same words as when it is done. */
const wordsOf = ({ target, path, input, ...step }) =>
  describe({ ...step, words: target?.name, input: path ? { path } : input })
    .words;

/** True if this step of the checklist may have happened. */
const isUnsureStep = ({ facts }, id) =>
  facts.some((f) => f.isUnsure && f.stepId === id);

/**
 * Null, or why this step may not happen now: { why } or, in doubt, { why, asks }
 * with the facts it is about. `words` is what the user said about the task so
 * far, and `goal` the step of the checklist it is for.
 */
function isAgain({ task, memo, words, goal, stepId }, { effect, text }, what) {
  // Other words than those the user saw need a question of their own.
  if (memo.permit && isSame(memo.permit, what)) return null;
  const isHere = (f) => isSame(f, what);
  const isAnywhere = (f) => isHere(f) || f.words === what.words;
  const isNews = (f) => words.length > f.said;
  const isLast = (f) => f.at === memo.done.length;
  const isTicked = (f) =>
    task.steps.some((s) => s.label === f.goal && s.status === "done");
  const isCostly = ["pay", "accept"].includes(effect);
  // The same text twice is rarely meant, the same command or "OK" often is.
  const isTelling = isCostly || (!!text && effect !== "run");
  // Two steps of one plan with their own names are two things.
  const isTwo = (f) =>
    !!goal &&
    goal !== f.goal &&
    f.goals.includes(goal) &&
    (f.isUnsure || isTicked(f)) &&
    !(isHere(f) && (f.isUnsure || isTelling));

  // A recording can press “Next” twice in a row, and each has its own turn. What
  // the AI does in the place of a step is not that step (REC-6).
  const own = memo.replay?.fixed?.[stepId];
  const isOwn = !!own && what.words === wordsOf(own);
  const isNextFixed = (f) =>
    isOwn && !f.isUnsure && !!f.stepId && f.stepId !== stepId;

  const isLike = (f) => {
    if (isNextFixed(f)) return false;
    const isStep = !!stepId && f.stepId === stepId;
    if (isHere(f) && (isLast(f) || isStep)) return true;
    // Sending may close a window or change its title.
    if (isAnywhere(f) && isStep && isTelling) return true;
    if (isTwo(f)) return false;
    // Sending in another way is still sending.
    const isAlike = f.effect === effect;
    if (f.isUnsure) return isAnywhere(f) || (isAlike && isLasting({ effect }));
    if (!once.has(f.effect)) return false;
    const isNewer = f.run !== memo.run || f.plans !== memo.plans || isNews(f);
    // Another command is another thing.
    if (!isAnywhere(f)) return isAlike && isNewer && effect !== "run";
    return isNewer || isCostly || (isHere(f) && isTelling);
  };
  const isOther = (f) => !!goal && !!f.goal && goal !== f.goal;
  const isSure = (f) =>
    !isNews(f) &&
    (f.isUnsure ||
      (isHere(f) &&
        !isOther(f) &&
        (isLast(f) || f.run !== memo.run || !!text)));

  const facts = memo.facts.filter(isLike);
  if (!facts.length) return null;
  const sure = facts.find(isSure);
  const fact = sure ?? facts.findLast(isHere) ?? facts.at(-1);
  const why = fact.isUnsure
    ? "This may already have happened"
    : isHere(fact)
      ? "This was already done"
      : "I already did something like this";
  const { asked, declined } = doubtsOf(memo, words);
  const isEnough = asked >= MOST || declined.some(isHere);
  return { why, facts, asks: !sure && !isEnough };
}

/** The questions since the last words of the user, and those left unanswered. */
const doubtsOf = ({ doubts }, words) =>
  doubts?.said === words.length
    ? doubts
    : { said: words.length, asked: 0, declined: [] };

/**
 * True if a new plan can't have this step of the list once more: it is done, or
 * may be. Then the new plan's step of that name is dropped. Not if the user's
 * "do it again" is about it, and not if they said more and Isaac would ask.
 */
function isSettled(memo, words, step) {
  const isDone = step.status === "done";
  const isOf = (f) => f.stepId === step.id || f.goal === step.label;
  const fact = memo.facts.findLast(isOf);
  if (memo.permit)
    return !memo.permit.facts.some(isOf) && (!!fact?.isUnsure || isDone);
  const later = words.slice(fact?.said ?? words.length);
  if (fact?.isUnsure) return !later.length;
  const wanted = /\b(?:again|once more)\b/;
  const asks =
    once.has(fact?.effect) && later.some((w) => wanted.test(plain(w)));
  return isDone && !asks;
}

module.exports = { factOf, labels, isUnsureStep, isAgain, doubtsOf, isSettled };
