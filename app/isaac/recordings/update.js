// After a run in which the AI did a step, because a button had another name or was
// gone: the recording as it would work the next time (REC-6). Only offered. The
// user sees old and new, and a click decides.
const { sameTitle, sameWords } = require("./compare");
const { gapped, withGapsIn } = require("./draft");
const { stricter } = require("./effects");
const { isFixed } = require("./replay");
const { sayStep, toSteps } = require("./steps");

const isSame = (a, b) =>
  a.action === b.action &&
  a.site === b.site &&
  `${a.path}` === `${b.path}` &&
  a.target?.role === b.target?.role &&
  sameWords(a.target?.name, b.target?.name) &&
  sameWords(a.target?.near, b.target?.near) &&
  sameWords(a.window, b.window);

/** updated(recording, trail, tr) -> { recording, lines: ["old → new"] }, or null. trail: of tasks.trail() */
function updated(recording, { entries, replay: { changed, values } }, tr) {
  const { inputs } = recording;
  const withGaps = gapped(Object.entries(values).map(([id, v]) => [v, id]));

  /**
   * What the AI did in the place of this step, if that is clear: its last step,
   * and the only one in this window. Before it, it may have closed others.
   */
  function madeFor(old) {
    const mine = entries.filter((e) => e.stepId === old.id);
    const { steps, inputs: asked } = toSteps(mine, tr);
    const made = steps
      .filter((s) => s.action !== "open_app")
      .map((s) => ({ now: s, step: withGapsIn(s, withGaps) }));
    const isHere = ({ step }) => sameTitle(step.window, old.window, "any");
    const last = made.at(-1);
    const isClear =
      made.length === 1 || (made.filter(isHere).length === 1 && isHere(last));
    return isClear && !asked.length && isFixed(last.now) ? last : null;
  }

  const lines = [];
  const steps = recording.steps.map((old) => {
    const made = changed.includes(old.id) && madeFor(old);
    if (!made) return old;
    const { id: _, label: __, text, effect: does, ...rest } = made.step;
    const isAsked = old.inputId && made.now.text === values[old.inputId];
    // An update never takes a question away (REC-7).
    const effect = stricter(old.effect, does);
    const next = {
      ...rest,
      ...(isAsked ? { inputId: old.inputId } : text != null && { text }),
      ...(effect && { effect }),
      ...(old.expect && { expect: old.expect }),
    };
    if (isSame(old, next)) return old;
    const label = sayStep(next, tr, inputs);
    const isMoved = old.site !== next.site;
    const say = (step) =>
      sayStep(step, tr, inputs) +
      (isMoved && step.site ? ` (${step.site})` : "");
    lines.push(
      tr("Step {n}: {before} → {after}", {
        n: recording.steps.indexOf(old) + 1,
        before: say(old),
        after: say(next),
      }),
    );
    return { id: old.id, label, ...next };
  });
  return lines.length ? { recording: { ...recording, steps }, lines } : null;
}

module.exports = { updated };
