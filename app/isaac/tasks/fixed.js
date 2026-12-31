// Repeats one step of a recording without any model (REC-5). It becomes an
// ordinary step, so the gate asks and checks as always (REC-7). If anything is
// not as it was, it does nothing and the model gets this one step (REC-6).
const { isPassword } = require("../eyes/private");
const { find, holds, isApp, isFixed } = require("../recordings/replay");
const { byHand, goalOf, signIn } = require("../recordings/steps");
const { signIn: signInFirst } = require("../sign-in");
const { doubtsOf, isUnsureStep } = require("./again");

const TRIES = 3; // when the screen changed right before the step
const doItFirst =
  "Isaac didn’t look at what you did here. Please do this part yourself, then say carry on.";
const onKeys = ["press_keys", "choose_menu"]; // they go to the window in front

/** createFixed(desk, { alive, look, act }): the last two are the worker's own. */
function createFixed(desk, { alive, look, act }) {
  const { book, limits } = desk;
  const HALTED = { halted: true };

  /** Looks until `is(view)` gives something, or for `limits.find` ms. */
  async function until(run, is) {
    const end = Date.now() + limits.find;
    for (;;) {
      const view = await look(run);
      if (!alive(run) || !view) return HALTED;
      const found = view.held ? null : is(view);
      if (found) return { found, view };
      if (Date.now() >= end) return { view };
      await desk.wait(limits.again);
      if (!alive(run)) return HALTED;
    }
  }

  /**
   * The gate fills in a login that fits, or it pauses and the user signs in. Isaac
   * only sees whether the page still asks for it.
   */
  async function waitForLogin(run, next, target) {
    // The next step first: a page can have a box beside “Pin to top”.
    const isIn = (view) => next && !find(view, next).why;
    const asks = (view) =>
      isIn(view) ? "in" : view.controls.some(isPassword) && "asks";
    const got = await until(run, asks);
    if (got.halted) return got;
    if (got.found !== "asks" && !got.view.held) return { ok: true };
    const login = { action: "use_login", effect: "none" };
    const { view } = got;
    const done = await act(run, [login], view, target);
    if (!alive(run)) return HALTED;
    if (done.end) return done;
    if (done.ok) {
      const isOver = await until(run, (now) => asks(now) !== "asks");
      if (isOver.halted) return isOver;
      if (isOver.found) return { ok: true };
    }
    // A login that didn't work isn't tried a second time.
    desk.pauseOne(run.id, "login", signInFirst);
    return HALTED;
  }

  /** What is true before the step can't show later that it worked. */
  function prove(memo, { id, expect }, view) {
    const isMoot = !!expect && !view.held && holds(view, expect);
    memo.replay = { ...memo.replay, moot: isMoot ? id : null };
  }

  async function perform(run, step, target) {
    const memo = book.memo(run.id);
    const { action, text, path, expect, effect = "unclear" } = step;
    const input = path ? { path } : step.input;
    const plain = { action, effect, ...(text != null && { text }) };
    const ordinary = { ...plain, ...(input && { input }) };
    const isAimed = !!step.target || onKeys.includes(action);
    for (let n = 1; ; n++) {
      let why;
      const { halted, found, view } = isAimed
        ? await until(run, (view) => {
            const seen = find(view, step, memo.replay.window);
            why = seen.why;
            return !why && seen;
          })
        : { found: {}, view: null };
      if (halted) return HALTED;
      if (!found) return { why: view.message ?? why };
      if (expect) {
        const now = view ?? (await look(run));
        if (!alive(run) || !now) return HALTED;
        prove(memo, step, now);
      }
      const got = await act(run, [{ ...ordinary, ...found }], view, target);
      if (!alive(run)) return HALTED;
      if (got.ok || got.end || got.touched || n === TRIES)
        return { ...got, why: got.note };
    }
  }

  /**
   * { ok: true }, { halted }, { end } of the stepper, or { note, touched }: the
   * model's turn. touched: it was done before a pause and is only checked.
   */
  async function repeat(run, target, touched) {
    const { id } = run;
    const memo = book.memo(id);
    const { fixed } = memo.replay;
    const step = fixed[target.id];
    const isMine = (s) => s?.stepId === target.id;
    const isDone = () => {
      memo.facts = memo.facts.filter((f) => !f.isUnsure || !isMine(f));
      return { ok: true };
    };
    // The answers to “This may already have happened”.
    if (isUnsureStep(memo, target.id)) {
      if (doubtsOf(memo, book.words(id)).declined.some(isMine)) return isDone();
      if (isMine(memo.permit)) touched = false;
    }
    const miss = (why, touched) => {
      const note = `Do only this step of a recording, the others follow by themselves. It was: ${goalOf(step)}. ${why ?? ""}`;
      return { note, touched };
    };
    if (memo.place === "browser" && !step.where) {
      desk.toScreen(id);
      return HALTED;
    }
    if (step.action === signIn) {
      const { steps } = book.get(id);
      const after = steps[steps.findIndex((s) => s.id === target.id) + 1];
      return waitForLogin(run, fixed[after?.id], target);
    }
    if (step.action === byHand) {
      // The user says “carry on” when it is done. Nobody else can know.
      if (memo.replay.handed === target.id) return { ok: true };
      memo.replay = { ...memo.replay, handed: target.id };
      desk.pauseOne(id, "login", doItFirst);
      return HALTED;
    }
    const isOpening = step.action === "open_app";
    const isThere = (view) => !view.held && isApp(view, step);
    if (isOpening && !touched) {
      const view = await look(run);
      if (!alive(run) || !view) return HALTED;
      if (isThere(view)) return { ok: true };
    }
    if (!touched) {
      if (!isFixed(step)) return miss("It had no name", false);
      const got = await perform(run, step, target);
      if (got.halted || got.end) return got;
      if (!got.ok && !(isOpening && got.touched))
        return miss(got.why, !!got.touched);
    }
    const expect = memo.replay.moot === target.id ? null : step.expect;
    if (!isOpening && !expect)
      return memo.trail.some(isMine)
        ? isDone()
        : miss("It may have happened", true);
    const seen = await until(run, (view) =>
      isOpening ? isThere(view) : holds(view, expect),
    );
    if (seen.halted) return seen;
    if (!seen.found) return miss("It didn’t lead to what it did before", true);
    return isDone();
  }

  return { repeat, prove };
}

module.exports = { createFixed };
