// Hands steps to the gate and keeps what came of them. The only place in Tasks
// from which something can happen on the computer.
const { bounded, quietly, timer } = require("./time");
const { doubtsOf, factOf, isAgain } = require("./again");
const {
  describe,
  isSame,
  isRisky,
  isLasting,
  originOf,
  strings,
} = require("./steps");
const { entryOf } = require("./trail");

const known = ["done", "running", "refused", "failed", "unsure"];
const MOST = 12_000; // letters of one output for the model

function createStepper(desk) {
  const { book, eyes, gate, limits, controls, personal, alive } = desk;

  const longest = (memo, limit) =>
    memo.place === "screen" ? limit : limits.job;
  /** Waits until the step before is over. `memo` is that of its task. */
  async function settled(run, memo) {
    const { doing } = memo;
    if (!memo.inFlight) return;
    // New words come first. What only looks or waits may go on beside them.
    if (memo.replan && !doing?.changes) return;
    const mine = book.memo(run.id);
    const hint = timer(limits.patience, () => {
      if (!alive(run)) return;
      mine.waits = run; // nothing to pause, so Esc is the user's again
      desk.say(`I go on once this is over: ${doing.shown}`);
      desk.changed();
    });
    try {
      await bounded(memo.inFlight, longest(memo, limits.settle));
    } catch {
      record(doing, silent());
    }
    clearTimeout(hint);
    if (mine.waits !== run) return;
    mine.waits = null;
    desk.changed();
  }
  const silent = () => ({
    status: "unsure",
    message: "No answer came back",
    ms: 0,
  });

  /**
   * Steps, one after the other. Stops at the first that
   * doesn't end well. Answers with { ok, whole?, note, touched, waited?, unsure?, end? }.
   * unsure: the step { expect?, shown } that must not happen twice, and may have happened.
   */
  async function act(run, steps, view, target) {
    const memo = book.memo(run.id);
    let touched = false;
    let note = null;
    const { place } = memo;
    for (const [i, step] of steps.entries()) {
      const got = await one(run, step, view?.held ? null : view, target);
      if (!alive(run) || got.end) return { ok: false, ...got };
      touched ||= got.status !== "refused";
      note = got.note ?? note;
      // It goes on beside. The steps after it may need what it gives.
      if (got.status === "running") return { ok: true, note, touched };
      if (got.status !== "done")
        return {
          ok: false,
          note,
          touched,
          waited: got.waited,
          unsure: got.isDoubt ? { ...step, shown: got.shown } : null,
        };
      // It works somewhere else now, and the other steps were for the old place.
      if (memo.place !== place) return { ok: true, note, touched };
      const isLast = i === steps.length - 1;
      if (memo.replan && !isLast) return { ok: true, note, touched };
    }
    return { ok: true, note, touched, whole: true };
  }

  async function one(run, step, view, target) {
    const { id, epoch } = run;
    const task = book.get(id);
    const memo = book.memo(id);
    const what = describe(step, view);
    const { label } = what;
    const inBrowser = memo.place === "browser";
    const spec = gate
      .actions(inBrowser ? "browser" : undefined)
      .find((a) => a.name === step.action);
    const risky = isRisky(step, spec, view);
    // Isaac's own browser is an app of its own, but it isn't the whole screen.
    // What doesn't work there is refused by the gate, and the task stays.
    const lock = spec?.lock ?? (inBrowser ? "none" : "screen");
    const free = inBrowser ? ["none", "app"] : ["none"];
    const needsScreen = !free.includes(lock);
    if (["browse", "look_at_browser"].includes(step.action) && !inBrowser) {
      if (memo.noBrowser)
        return { status: "refused", note: "Use the user’s own browser" };
      // This step still happens, and the next look is at the page.
      if (!desk.toBrowser(run)) return { end: "dead" };
    }
    if (memo.place !== "screen" && needsScreen) {
      desk.toScreen(id);
      return { end: "dead" };
    }
    const before = again(id, step, what, target);
    if (before) return notAgain(run, before, what);

    const may = await mayStart(run, memo, risky, label);
    if (!may || !alive(run)) {
      // The crash note must not claim it. A newer run has its own.
      if (!memo.doing && (alive(run) || !memo.run)) memo.about = null;
      desk.changed();
      return { end: "dead" };
    }
    if (risky && memo.replan) {
      // The user added something that this step doesn't know yet.
      memo.about = null;
      return { status: "refused", waited: true };
    }

    const doing = {
      run,
      ...what,
      effect: step.effect,
      goal: goalOf(task, target?.id),
      risky,
      lasting: isLasting(step) || spec?.risk === "ask",
      lock: needsScreen,
      frameId: view?.frameId,
      stepId: target?.id ?? null,
      said: book.words(id).length,
      at: Date.now(),
      halted: false, // Pause or Stop came while it ran
      held: false, // refused because the user was speaking
      step,
      view,
      changes: spec?.risk !== 0, // it does more than look
      again: (effect) => again(id, { ...step, effect }, what, target),
      isRepeat: null, // what that said once the gate named the effect
    };
    memo.doing = doing;
    memo.dropped = 0;
    desk.list(id);
    desk.changed();
    const facts = quietFacts();
    const perform = {
      taskId: id,
      epoch,
      ...(view && { frameId: view.frameId }),
      ...(memo.place === "browser" && { where: "browser" }),
      step,
      origin: originOf(step, {
        tool: task.from === "tool",
        said: book.words(id),
        // The words of a recording are the user's own, saved by them (REC-7).
        facts: [...facts, ...(memo.replay?.texts ?? [])],
        screen: memo.read.screen,
        output: memo.read.output,
        ids: task.results.map((r) => r.id),
      }),
    };
    // No await between mayStart and here.
    const sent = quietly(() => gate.perform(perform)).then((result) =>
      record(doing, known.includes(result?.status) ? result : silent()),
    );
    memo.inFlight = sent;
    const unwatch = watchMac(run);
    let result;
    try {
      result = await bounded(sent, longest(memo, limits.step));
    } catch {
      result = record(doing, silent());
      // If it still comes, it has an old number and may not act.
      if (alive(run)) book.patch(id, { epoch: ++run.epoch });
    }
    unwatch();
    if (!alive(run)) return { end: "dead" };
    return outcome(run, doing, result, target);
  }

  /** A step can make macOS ask something and then wait for it. The user hears of it at once. */
  function watchMac(run) {
    let said = null;
    let isOver = false;
    const each = setInterval(async () => {
      const asks = (await quietly(() => eyes.macAsks())) ?? null;
      if (isOver || !alive(run) || asks === said) return;
      said = asks;
      desk.notice(asks ?? "");
    }, limits.watch);
    each.unref?.();
    return () => {
      isOver = true;
      clearInterval(each);
      if (said && alive(run)) desk.notice();
    };
  }

  const goalOf = (task, stepId) =>
    task.steps.find((s) => s.id === stepId)?.label ?? null;

  const again = (id, step, what, target) =>
    isAgain(
      {
        task: book.get(id),
        memo: book.memo(id),
        words: book.words(id),
        goal: goalOf(book.get(id), target?.id),
        stepId: target?.id,
      },
      step,
      what,
    );
  function notAgain(run, { why, facts, asks }, what) {
    const { label } = what;
    if (!asks) return { status: "refused", note: `${why}: ${label}` };
    const how =
      "Say “do it again” if I should, or “carry on” to go on without it";
    const memo = book.memo(run.id);
    const doubts = doubtsOf(memo, book.words(run.id));
    memo.doubts = { ...doubts, asked: doubts.asked + 1 };
    desk.pauseOne(
      run.id,
      "trouble",
      `${why}: ${what.shown ?? label}. ${how}.`,
      {
        ...what,
        facts,
      },
    );
    return { end: "dead" };
  }

  /** Everything that must be true before a step. False: this run is over. */
  async function mayStart(run, memo, risky, label) {
    const halt = (why) => {
      if (alive(run)) desk.pauseOne(run.id, "trouble", why);
      return false;
    };
    for (;;) {
      await controls.ready();
      if (!alive(run)) return false;
      const released = desk.released();
      if (!(await released))
        return halt("The computer doesn’t answer. Please try again.");
      if (risky && alive(run)) {
        memo.about = label;
        const saved = await quietly(async () => {
          await bounded(desk.notes.save(), limits.note);
          return true;
        });
        if (!saved)
          return halt("I couldn’t save my crash note, so I didn’t do this.");
      }
      if (!alive(run)) return false;
      if (released !== desk.released()) continue; // keys were let go once more
      if (desk.handsOn(memo)) {
        await desk.wait(limits.hands);
        continue;
      }
      if (!desk.mustWait(risky)) return true;
      const left = desk.lastSign() + limits.hold - Date.now();
      // It was no speech after all. What needs a yes is still asked for.
      if (left <= 0) desk.forgetSpeech();
      else await desk.wait(left);
      if (!alive(run)) return false;
    }
  }

  function trailOf({ run, step, view, stepId, effect }) {
    const { results } = book.get(run.id);
    const { place } = book.memo(run.id);
    return entryOf(step, view, { stepId, effect, place, results });
  }

  /**
   * It may have happened and must not happen twice. Of a harmless step the next look
   * shows what became of it. Without `via` nobody knows whether it still comes.
   */
  const isDoubt = ({ risky }, { status, via }) =>
    status === "unsure" && (risky || !via);

  /** Writes down what happened, also if nobody waits for it any more. */
  function record(doing, result) {
    if (doing.result) return doing.result; // it was given up before
    doing.result = result;
    const { id } = doing.run;
    const memo = book.memo(id);
    if (!memo) return result;
    if (memo.doing === doing) {
      memo.doing = null;
      memo.inFlight = null;
    }
    memo.about = null;
    const { status } = result;
    const happened = ["done", "running"].includes(status);
    const { run, label, effect, stepId, risky } = doing;
    // The user's "do it again" is used up.
    if (status !== "refused" && memo.permit && isSame(memo.permit, doing))
      memo.permit = null;
    const fact = (more) =>
      factOf(label, {
        shown: doing.shown,
        words: doing.words,
        place: doing.place,
        run,
        effect,
        stepId,
        goal: doing.goal,
        // Without a step of the list it may have been any of them.
        goals: stepId ? memo.plan.map((s) => s.goal) : [],
        plans: memo.plans,
        at: memo.done.length,
        // Words that didn't halt it are news to the next step.
        said: doing.halted ? book.words(id).length : doing.said,
        ...more,
      });
    const isOurs = book.get(id).from !== "tool"; // only then it is our conversation
    if (isOurs) desk.talk.did(id, label, `${status} ${result.message ?? ""}`);
    keep(id, memo, label, result);
    if (status === "running") memo.beside++;
    if (happened) {
      memo.acted = true;
      memo.done = [...memo.done, label];
      if (doing.changes) memo.trail = [...memo.trail, trailOf(doing)];
      if (doing.changes) memo.was = [...memo.was, doing.shown];
      if (risky) memo.facts = [...memo.facts, fact()];
      if (doing.halted && doing.lasting)
        desk.say(`This was already done before I stopped: ${doing.shown}`);
    }
    if (status === "unsure") memo.acted = true;
    if (isDoubt(doing, result)) {
      memo.facts = [...memo.facts, fact({ isUnsure: true })];
      if (doing.halted)
        desk.say(`I can’t tell if this still happened: ${doing.shown}`);
    }
    desk.list(id);
    // What the AI does for a correction says nothing about the fixed step before.
    if (status !== "refused" && doing.stepId) memo.touched = doing.stepId;
    if (doing.stepId && doing.lasting && happened) {
      const { steps } = book.get(id);
      book.patch(id, {
        steps: steps.map((s) =>
          s.id === doing.stepId ? { ...s, irreversible: true } : s,
        ),
      });
    }
    desk.changed();
    return result;
  }

  /**
   * What a step read, for the model, and people and files that it found, for
   * "send it to them" (CTL-13).
   */
  function keep(id, memo, what, { data, from = "screen" }) {
    if (!data) return;
    const text = data.text ?? data.output;
    const part = text && String(text).slice(-MOST);
    if (part && book.get(id).from !== "tool") desk.talk.read(id, what, part);
    else if (part)
      memo.outputs = [...memo.outputs.slice(-2), { what, text: part }];
    const texts = strings(data).slice(0, 500);
    memo.read = {
      ...memo.read,
      [from]: [...memo.read[from], ...texts].slice(-3000),
    };
    const found = data.results;
    if (!found?.length) return;
    const old = book
      .get(id)
      .results.filter((o) => !found.some((r) => r.id === o.id));
    book.patch(id, { results: [...old, ...found] });
  }

  function outcome(run, doing, result, target) {
    const { status, message } = result;
    const note = `${doing.label}: ${status}${message && `, ${message}`}`;
    if (status === "refused" && doing.isRepeat)
      return notAgain(run, doing.isRepeat, doing);
    if (status === "refused" && doing.held)
      return { status, note: null, waited: true };
    if (status === "refused" && doing.asked) {
      // After a question the gate's refusal is final, so nobody is asked twice.
      if (!doing.late) {
        const memo = book.memo(run.id);
        // A step of a plan ends with that, and the others go on by themselves.
        if (target || memo.no)
          return { end: { why: message || "You said no", isNo: true } };
        memo.no = true;
        return {
          status,
          note: `The person said no to this: ${doing.shown}. Leave it out, and don’t try it another way. Do only what is left without it. If that is nothing, use done without text`,
          waited: true,
        };
      }
      desk.pauseOne(
        run.id,
        "trouble",
        `No answer, so I didn’t do it: ${doing.shown}`,
      );
      return { end: "dead" };
    }
    const memo = book.memo(run.id);
    if (status !== "done") memo.trouble = message;
    return {
      status,
      note,
      // The user's own hands were in the way, and that is no failure.
      waited: status !== "done" && memo.handsAt >= doing.at,
      isDoubt: isDoubt(doing, result),
      shown: doing.shown,
    };
  }

  const quietFacts = () => {
    try {
      return personal?.active().facts.map((f) => f.text) ?? [];
    } catch {
      return [];
    }
  };

  /** A command that went on beside the task is over. */
  function late(id, result) {
    const memo = book.memo(id);
    if (!memo) return;
    memo.beside = Math.max(0, memo.beside - 1);
    memo.news = [...memo.news, result.message];
    keep(id, memo, result.message, result);
    desk.wake();
  }

  /** Asks about a step that may have happened, with the same two answers. */
  const askAgain = (run, fact) =>
    notAgain(
      run,
      { why: "This may already have happened", facts: [fact], asks: true },
      fact,
    );

  return { act, askAgain, settled, late };
}

module.exports = { createStepper };
