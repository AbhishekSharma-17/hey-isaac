// A recording as a checklist of Tasks. Each step goes through the gate like any
// other, so all questions are asked again (REC-7).
const { wordsIn } = require("./compare");
const { withValues } = require("./replay");
const { goalOf } = require("./steps");

/** What the model must check if it did the step (PlanStep.expect). */
const inWords = ({ there, gone } = {}) =>
  there != null
    ? `“${there}” is on the screen, as a name or as the title of the window`
    : gone != null
      ? `“${gone}” isn’t on the screen any more`
      : "";

/**
 * readyOf(recording, values, wants?) -> what tasks.start() takes: the steps, and
 * the memo with the plan for the model and `replay`:
 *   recording  its id, and name: what the user calls it
 *   fixed      checklist step -> the recorded step with the words of this run
 *   values     the words of this run, input -> text
 *   texts      all texts in it. They count as the user's, saved (“memory”)
 *   changed    checklist steps that the model did instead
 *   window     { recorded, window }: the window of the last step, then and now
 *   moot       the step whose sign was there before it, so that it proves nothing
 *   wants      { question, answer(text) -> the next readyOf() }, before it starts
 */
function readyOf(recording, values, wants = null) {
  const { id, name, playbookId, steps } = recording;
  const filled = steps.map((s) => withValues(s, values));
  const needs = (i) => (i ? [filled[i - 1].id] : []);
  const isLasting = (s) => !!s.effect && s.effect !== "none";
  return {
    playbookId,
    steps: filled.map((s, i) => ({
      id: s.id,
      label: s.label,
      needs: needs(i),
      status: "todo",
      irreversible: isLasting(s),
    })),
    memo: {
      plan: filled.map((s, i) => ({
        id: s.id,
        needs: needs(i),
        goal: goalOf(s),
        expect: inWords(s.expect),
        who: "decide",
        approval: isLasting(s),
      })),
      replay: {
        recording: id,
        name,
        fixed: Object.fromEntries(filled.map((s) => [s.id, s])),
        values,
        texts: steps
          .flatMap((s) => [s.text, ...wordsIn([s.path, s.input])])
          .filter(Boolean),
        changed: [],
        window: null,
        moot: null,
        wants,
      },
    },
  };
}

module.exports = { readyOf };
