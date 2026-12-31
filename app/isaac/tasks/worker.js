// The loop of one task: look, ask a model, hand each step to the gate, check
// what came of it. After every wait it asks if it still counts. Once a task was
// halted, its old loop does nothing more, whatever still arrives.
const { inWords, isUnknown } = require("../parts");
const { bounded, quietly } = require("./time");
const { past } = require("./book");
const list = require("./checklist");
const { isSettled, isUnsureStep, labels } = require("./again");
const { createStepper } = require("./stepper");
const { createFixed } = require("./fixed");
const { nextTodo } = require("./shown");
const { seenAfter } = require("./trail");
const { isJob } = require("./size");
const { atLeast } = require("../recordings/effects");
const { holds } = require("../recordings/replay");
const { sameApp } = require("../hands/which-app");
const { plain } = require("./control");

// What one round tells the next
const DEAD = "dead"; // halted, finished or paused meanwhile
const AGAIN = "again"; // something new: look and think again

const SAME = 3; // times the same steps may be done on a screen that stays the same
const bare = (steps) => steps.map(({ expect: _, effect: __, ...step }) => step);
/** The same steps on a screen that looks the same. */
const sameness = (steps, view) =>
  JSON.stringify([
    bare(steps),
    view && [view.app?.name, view.window, view.page],
    view?.controls?.map((c) => [c.role, c.name, c.state, c.filled]),
  ]);

/** Is this part of the plan, by its number, a later one than the step? */
function isLater(plan, part, id) {
  const at = plan.findIndex((p) => p.id === id);
  return at >= 0 && Number(part) > at + 1 && Number(part) <= plan.length;
}

// The end of an answer comes as a step. The gate doesn't know these two.
const ends = ["done", "ask_user"];

// Where websites open: a setting in the words of the briefing (WEB-8).
const browsers = {
  ask: "ask",
  own: "their own, with open",
  isaac: "Isaac’s own in its window, with browse and window true",
  hidden: "Isaac’s own, hidden, with browse and window false",
};

/** The browser that their newest words name, such as “in my browser”, or undefined. */
function namedBrowser(words) {
  for (const text of [...words].reverse()) {
    const [, whose] =
      /\b(my|your) (?:own )?browser\b/i.exec(text) ??
      /^(?:use |in )?(mine|yours)\b/i.exec(text.trim()) ??
      [];
    if (!whose) continue;
    if (/^m/i.test(whose)) return "own";
    return /\b(?:hidden|headless|background)\b/i.test(text)
      ? "hidden"
      : "isaac";
  }
}

// These often work a moment later, so nobody is bothered with the first two.
const passes = ["slow", "offline", "busy", "failed", "unreadable"];
const presses = new Set(["button", "link", "menu item", "tab"]);
const MISTAKES = 2; // of Isaac itself in one task, before it pauses
const QUICK = 4; // rounds of the quick model. Then the job was larger than it looked

function createWorker(desk) {
  const { book, brains, eyes, limits } = desk;
  const alive = (run) => book.memo(run.id)?.run === run;
  const stepper = createStepper({ ...desk, alive });
  const { repeat, prove } = createFixed(desk, {
    alive,
    look,
    act: stepper.act,
  });
  const pause = (run, why) => {
    if (alive(run)) desk.pauseOne(run.id, "trouble", why);
    return null;
  };

  async function work(run) {
    try {
      await loop(run);
    } catch (error) {
      const why = inWords(error);
      if (!alive(run)) return;
      const memo = book.memo(run.id);
      memo.broken = (memo.broken ?? 0) + 1;
      if (!isUnknown(error) || memo.broken > MISTAKES) return pause(run, why);
      // The person can do nothing about it. The same as “carry on”.
      desk.halt(run.id, {});
      desk.run(run.id);
    }
  }

  async function loop(run) {
    const { id } = run;
    const memo = book.memo(id);
    Object.assign(memo, {
      tried: new Map(),
      idle: 0,
      kept: null,
      lost: 0,
      blind: 0,
    });
    // The step before Pause or Stop may still be on its way.
    await stepper.settled(run, memo.before ?? memo);
    if (!alive(run)) return;
    if (memo.before) {
      const { trail, touched } = memo.before;
      Object.assign(memo, past(memo.before), { before: null });
      // Or the step that was on its way is done once more.
      if (memo.replay?.fixed) Object.assign(memo, { trail, touched });
    }
    // They look at Isaac's own browser, so that is where they mean.
    if (memo.place === "screen" && (await beginsAtBrowser(run, memo))) {
      if (!alive(run)) return;
      memo.wasAtBrowser = true; // only once, or it would never get to an app
      if (!desk.toBrowser(run)) return;
    }
    if (memo.place === "screen") {
      if (desk.isRecording?.())
        return pause(run, "Finish the recording first, then say carry on.");
      const free = await desk.lock.take(id);
      if (!alive(run)) return free();
      run.free = free;
    }
    // Without an open step the model says what is left, also after a pause.
    let isOpen = !list.nextStep(book.get(id).steps);
    while (alive(run)) {
      const { steps: todo } = book.get(id);
      const target = memo.replan ? null : list.nextStep(todo);
      if (!target && !memo.replan && todo.length && !isOpen) {
        isOpen = await hasNews(run);
        if (!alive(run)) return;
        if (!isOpen) return end(run);
      }
      isOpen = false;
      if (target) mark(id, target.id, "doing");
      const got = await pursue(run, target);
      if (got === DEAD || !alive(run)) return;
      if (got === AGAIN) continue;
      const fixed = memo.replay?.fixed;
      if (!target) {
        if (fixed && got.why) return pause(run, got.why);
        isOpen = await hasNews(run);
        if (!alive(run)) return;
        if (!isOpen) return end(run, got);
        continue;
      }
      if (got.ok) {
        mark(id, target.id, "done");
        // A title can change with the document, and the next steps are there too.
        const last = memo.trail.findLast((t) => t.stepId === target.id);
        if (fixed && last) {
          const recorded = fixed[target.id].window;
          const window = { recorded, window: last.window };
          memo.replay = { ...memo.replay, window };
        }
      }
      // A recording isn't given up. The user looks, and says how it goes on.
      else if (fixed && !got.isNo) return pause(run, got.why);
      else fail(id, target.id, got.why);
      memo.touched = null;
      quietly(desk.notes.save);
    }
  }

  /**
   * A long command may still run beside the task. The task stays until it is
   * over, so that Pause and Stop reach it, but others may have the screen.
   * True if the model doesn't know yet how it ended.
   */
  async function hasNews(run) {
    const memo = book.memo(run.id);
    // One in the browser has no screen to give, and goes on there.
    if (memo.beside && !memo.news.length && memo.place !== "browser") {
      desk.leaveScreen(run, "none");
    }
    while (alive(run) && memo.beside && !memo.news.length)
      await desk.wait(60_000);
    return memo.news.length > 0;
  }

  const mark = (id, step, status) =>
    book.patch(id, { steps: list.set(book.get(id).steps, step, { status }) });
  function fail(id, step, why) {
    book.memo(id).why[step] = why;
    const failed = list.set(book.get(id).steps, step, { status: "failed" });
    book.patch(id, { steps: list.skip(failed) });
  }

  /** The task is over. What wasn't done is listed (ASK-5). */
  function end(run, got = { ok: true }) {
    const memo = book.memo(run.id);
    const left = list.undone(book.get(run.id).steps, memo.why);
    if (got.ok && !left.length) return desk.finish(run.id, "done");
    const text = [
      got.why,
      left.length && `Not done:\n${left.join("\n")}`,
    ].filter(Boolean);
    desk.finish(run.id, "failed", text.join("\n"));
  }

  /**
   * Works on one step of the checklist, or on the whole request without one.
   * Answers with DEAD, AGAIN, { ok: true } or { why: "it wasn't done", isNo? }.
   * isNo: because the user said no.
   */
  async function pursue(run, target) {
    const { id } = run;
    const memo = book.memo(id);
    const goal = memo.plan.find((s) => s.id === target?.id);
    const { replan } = memo;
    // A step that may have happened is only checked, never tried again.
    let touched =
      !!target && (memo.touched === target.id || isUnsureStep(memo, target.id));
    let worked = false; // the gate checked every step of the last reply
    let before = null; // the steps of the last reply
    let tries = 0;
    let note = null; // what came of the last step
    let failed = null; // the role whose answer changed nothing
    let ahead = null; // a picture that was already taken for the next round
    const again = ({ usage }, why) => {
      tries++;
      failed = usage.role;
      note = why ?? note;
    };
    const fixed = memo.replay?.fixed?.[target?.id];
    if (fixed) {
      const got = await repeat(run, target, touched);
      if (got.halted) return DEAD;
      if (got.end) return got.end;
      if (got.ok) return got;
      ({ note, touched } = got);
      const changed = new Set([...memo.replay.changed, target.id]);
      memo.replay = { ...memo.replay, changed: [...changed] };
    }

    // Until something has happened, or a pause would do it twice.
    if (memo.phrase && !target && !replan && !memo.acted) {
      const { was, wish } = memo.phrase;
      const { step, view } = wish ? await meant(run, wish) : memo.phrase;
      if (!alive(run)) return DEAD;
      if (step) await early(run, null); // the screen is another one after it
      const got = step && (await stepper.act(run, [step], view, null));
      if (!alive(run)) return DEAD;
      if (got?.end) return got.end;
      if (got?.ok) {
        if (was) desk.phrases.completed(was);
        if (!memo.replan && !wish?.goesOn) return { ok: true };
      }
      note = got?.note; // the model's turn. Or they went on speaking
      if (!step) ahead = view;
    }

    for (let round = 0; round < limits.rounds; round++) {
      const kept = !memo.replan && memo.kept;
      memo.kept = null;
      const view = kept ? kept.view : (ahead ?? (await look(run)));
      ahead = null;
      if (!alive(run)) return DEAD;
      if (fixed && !touched && view) prove(memo, fixed, view);
      const isMoot = !!fixed && memo.replay.moot === target.id;
      const expect = isMoot ? "" : goal?.expect;
      const isUnsure = !!target && isUnsureStep(memo, target.id);
      // The model sees the next picture itself and ticks its parts off. Only what
      // it can't be trusted with is looked at first: a recording, and doing something twice.
      if (target && touched && (fixed || isUnsure || (worked && !expect))) {
        const isTrue =
          !!fixed?.expect &&
          !isMoot &&
          !!view &&
          !view.held &&
          holds(view, fixed.expect);
        // What the model just did may only have closed a window in the way.
        const isMidway = !!fixed && worked && !isUnsure;
        const seen = isTrue
          ? "yes"
          : expect && !isMidway
            ? await check(run, expect, view)
            : worked && !isUnsure && !fixed
              ? "yes"
              : "no";
        if (!alive(run)) return DEAD;
        if (seen === "yes") return { ok: true };
        if (isUnsure && fixed) {
          const isIt = (f) => f.isUnsure && f.stepId === target.id;
          stepper.askAgain(run, memo.facts.findLast(isIt));
          return DEAD;
        }
        if (isUnsure)
          return { why: "I can’t tell if it happened, so I didn’t try again" };
        if (seen === "unknown" && fixed) {
          pause(run, `I can’t check if this worked: ${target.label}`);
          return DEAD;
        }
        // The model looks at the next picture itself.
        if (seen === "unknown" && worked) return { ok: true };
      }
      if (memo.replan) Object.assign(memo, { tried: new Map(), idle: 0 });
      if (memo.replan && (target || !replan)) return AGAIN;
      if (tries >= limits.tries)
        return {
          why: memo.trouble ?? note ?? "I couldn’t confirm that it worked",
        };
      const known = book.get(id).corrections.length;
      const reply = kept
        ? kept.reply
        : await think(run, {
            target: goal,
            view,
            note,
            replan: memo.replan,
            failed,
          });
      if (!reply) return DEAD;
      if (reply.isOld) {
        again(reply); // the next look and a new question
        continue;
      }
      // Words that came while the model was thinking. It doesn't know them.
      const isNews = book.get(id).corrections.length > known;
      if (reply.plan?.length && fixed) {
        again(reply, "The other steps are fixed. Do only this one");
        continue;
      }
      if (reply.plan?.length && !memo.replan && memo.idle >= SAME) {
        again(reply, "I made several plans and did none of them");
        continue;
      }
      if (reply.plan?.length) {
        if (install(id, reply.plan)) {
          memo.replan = isNews;
          // Its first step was made for this picture, so nobody is asked twice. The
          // deep model hands the rest over to the fast one: that is no “I can’t”.
          const { plan, handOver, ...first } = reply;
          if (!isNews && view && first.steps?.length)
            memo.kept = { view, reply: first };
          return AGAIN;
        }
        again(reply, "The plan has steps that can never start");
        continue;
      }
      const mine = (reply.steps ?? []).filter((s) => !ends.includes(s.action));
      // Or a fixed step that it did by the way would be done once more.
      if (mine.length && !target && memo.replay?.fixed) {
        again(reply, "Give a plan of all that is left, or only an answer");
        continue;
      }
      if (reply.handOver) return { why: "I couldn’t find a way to do this" };
      // It saw this part done and is on a later one already.
      if (target && !fixed && isLater(memo.plan, reply.part, target.id)) {
        memo.kept = { view, reply };
        return { ok: true };
      }
      if (!target) memo.replan = isNews;
      const steps = mine.map((s) => atLeast(s, fixed?.effect));
      const question = reply.steps?.find((s) => s.action === "ask_user");
      if (!steps.length) {
        if (isNews) return AGAIN;
        if (question) return ask(run, question.text ?? reply.text);
        // The plan may go on. Else that was the answer.
        if (!target)
          return list.nextStep(book.get(id).steps) ? AGAIN : { ok: true };
        // Nothing left to do, says the model, and it saw the newest picture. Only a
        // recording has its own check.
        if (!expect || !fixed) return { ok: true };
        touched = true;
        worked = false;
        again(reply);
        continue;
      }
      // The same once more: maybe it doesn't see that it worked.
      const same = JSON.stringify(bare(steps));
      if (target && touched && !fixed && expect && same === before) {
        const seen = await check(run, expect, view);
        if (!alive(run)) return DEAD;
        if (seen === "yes" || (seen === "unknown" && worked))
          return { ok: true };
      }
      before = same;
      const key = sameness(steps, view);
      const times = (memo.tried.get(key) ?? 0) + 1;
      if (times > SAME) {
        again(reply, `I did this ${SAME} times and nothing changed`);
        continue;
      }
      memo.tried.set(key, times);
      const got = await stepper.act(run, steps, view, target);
      if (!alive(run)) return DEAD;
      if (got.end) return got.end;
      if (got.ok) memo.idle = 0;
      touched ||= got.touched;
      worked = !!got.whole;
      note = got.note;
      if (got.unsure && !target) {
        const now = await look(run);
        if (!alive(run)) return DEAD;
        const { expect, shown } = got.unsure;
        const seen = expect ? await check(run, expect, now) : "no";
        if (!alive(run)) return DEAD;
        if (seen !== "yes")
          return {
            why: `I can’t tell if this happened. Please check: ${shown}`,
          };
      }
      if (got.whole && question && !memo.replan)
        return ask(run, question.text ?? reply.text);
      // “And then it is done.” The quick model looks if that is so. Only if it isn't
      // sure, the slow one gets another round.
      const ending = reply.steps.at(-1);
      if (got.whole && ending.action === "done" && !memo.replan && !fixed) {
        // Without a decision model that is one more round, for what the gate saw already.
        if (!desk.sorts()) return { ok: true };
        const wanted = ending.expect ?? steps.at(-1).expect;
        ahead = await look(run);
        if (!alive(run)) return DEAD;
        const seen = wanted ? await check(run, wanted, ahead) : "no";
        if (!alive(run)) return DEAD;
        if (seen === "yes") return { ok: true };
      }
      if (got.ok) {
        if (times === 1) tries = 0; // or two steps in turn would go on for ever
        // Many rounds for one step: the other model should have a look.
        failed = target && round > 1 ? reply.usage.role : null;
      } else if (!got.waited) again(reply);
    }
    return { why: memo.trouble ?? note ?? "It took too many steps" };
  }

  /** “Click OK”: the step, if exactly one thing has that name. Else only the view. */
  async function meant(run, { press, open, quit, save }) {
    if (save) return { step: { action: "save_login", effect: "none" } };
    if (!press) {
      const all = await quietly(() => desk.computer.apps.list());
      const app = sameApp(open ?? quit, all ?? []);
      const action = open ? "open_app" : "quit_app";
      if (!app || (quit && !app.pid)) return {};
      return { step: { action, input: { app: app.name }, effect: "none" } };
    }
    const view = await look(run);
    const named = (view?.controls ?? []).filter(
      (c) => plain(c.name) === plain(press) && !c.state?.disabled,
    );
    const buttons = named.filter((c) => presses.has(c.role));
    const [one, ...more] = buttons.length ? buttons : named;
    if (!one || more.length || view.held) return { view };
    const { ref, name } = one;
    return {
      step: { action: "press", ref, words: name, effect: "none" },
      view,
    };
  }

  /** The task waits for the person's answer, and others may have the screen. */
  function ask(run, text) {
    desk.leave(run.id);
    desk.askUser(run.id, text || "What should I do?", true);
    return DEAD;
  }

  function install(id, plan) {
    const memo = book.memo(id);
    memo.plans++;
    memo.idle++;
    // A failed step stays too: the report at the end must name it.
    const { steps } = book.get(id);
    const words = book.words(id);
    const isFinal = (step) => isSettled(memo, words, step);
    const merged = list.merge(steps, isFinal, plan, memo.plans);
    if (!merged) return false;
    memo.plan = merged.plan;
    // From now on the model plans, also what a recording began.
    if (memo.replay) memo.replay = { ...memo.replay, fixed: null };
    book.patch(id, { steps: merged.steps });
    return true;
  }

  async function beginsAtBrowser(run, memo) {
    const { wasAtBrowser, acted, replay, phrase, early } = memo;
    if (wasAtBrowser || acted || replay) return false;
    if ((early?.picture?.place ?? desk.lookedAt()) !== "browser") return false;
    const { step, wish } = phrase ?? {};
    // “Open Notes” needs no page. But “scroll down” does, and so does “close this pop-up”,
    // which is no app.
    if (step) return step.action === "scroll";
    if (!wish || wish.press) return true;
    return !(await meant(run, wish)).step;
  }

  async function look(run) {
    const { place } = book.memo(run.id);
    if (place === "none") return null;
    const where = place === "browser" ? { where: "browser" } : {};
    const memo = book.memo(run.id);
    // Eyes may ask first, and that question may wait behind another one.
    const taken = memo.early?.picture?.place === place && memo.early.picture;
    if (taken) memo.early = { ...memo.early, picture: null };
    const seen =
      (taken && (await taken.view)) ||
      (await quietly(() =>
        bounded(eyes.capture(where), limits.look, desk.questions.any),
      ));
    if (!alive(run)) return null;
    // One reply for one picture, so an old picture is none.
    const isOld = seen?.frameId != null && seen.frameId === memo.frameId;
    if (!seen || isOld) {
      memo.blind = (memo.blind ?? 0) + 1;
      if (memo.blind > limits.blind)
        return pause(run, "I can’t see the screen right now.");
      await desk.wait(limits.retry);
      return alive(run) ? look(run) : null;
    }
    if (seen.held && place === "browser") {
      memo.noBrowser = true; // its own browser can't do this
      memo.news = [...memo.news, seen.message];
      desk.toScreen(run.id);
      return null;
    }
    // “Isaac would like to access files …”: Isaac never approves that by itself. It
    // goes on as soon as the user has answered, by click or by voice (mac-question.js).
    if (seen.held === "mac_asks") {
      memo.macAsks ??= Date.now();
      if (Date.now() - memo.macAsks > limits.macAsks)
        return pause(run, seen.message);
      desk.notice(seen.message);
      await desk.wait(limits.retry);
      return alive(run) ? look(run) : null;
    }
    if (memo.macAsks) desk.notice();
    memo.macAsks = null;
    // Only the user can tell when the password is gone from the page (PWD-8).
    if (seen.held === "password") return pause(run, seen.message);
    if (seen.held) {
      memo.blind = (memo.blind ?? 0) + 1;
      // Told why, the model can open something else or find another way.
      return memo.blind > limits.blind ? pause(run, seen.message) : seen;
    }
    memo.blind = 0;
    memo.frameId = seen.frameId;
    memo.app = seen.app;
    memo.trail = seenAfter(memo.trail, seen);
    const texts = seen.controls.flatMap((c) => [c.name, c.near]);
    remember(memo, "screen", [seen.window, seen.page, ...texts]);
    return seen;
  }
  const SEEN = 3000; // texts
  function remember(memo, from, texts) {
    const all = new Set([...memo.read[from], ...texts.filter(Boolean)]);
    memo.read = { ...memo.read, [from]: [...all].slice(-SEEN) };
  }

  /** "yes", "no", or "unknown" if no model could say. */
  async function check(run, expect, view) {
    if (view?.held) return "unknown";
    const ask = `Is this true now? ${expect}`;
    const questions = [{ name: "worked", kind: "yesno", ask }];
    const memo = book.memo(run.id);
    const { app, window, page, controls = [], picture } = view ?? {};
    const evidence = {
      text: [
        `Just done: ${memo.done.slice(-3).join("; ")}`,
        ...(view ? [`On screen: ${app.name}, ${window}, ${page ?? ""}`] : []),
        ...controls.map((c) => `- ${c.role} ${JSON.stringify(c.name)}`),
      ].join("\n"),
      ...(picture && { picture }),
    };
    const options = {
      signal: run.stop.signal,
      timeoutMs: limits.check,
      taskId: run.id,
      playbookId: book.get(run.id).playbookId,
    };
    for (let i = 0; i < 2 && alive(run); i++) {
      const got = await quietly(() =>
        bounded(brains.decide(questions, evidence, options), limits.check),
      );
      const a = got?.answers?.find?.((a) => a?.name === "worked");
      if (!a) continue;
      const sure = a.confidence == null || a.confidence >= 0.8;
      return sure && (a.value === true || a.value === "yes") ? "yes" : "no";
    }
    return "unknown";
  }

  /** The reply for one picture, or null if the task was halted or paused. */
  async function think(run, { target, view, note, replan, failed }) {
    const { id, epoch } = run;
    const memo = book.memo(id);
    const size = await memo.size; // sort.js gives up after a moment
    if (!alive(run)) return null;
    const task = book.get(id);
    const seen = view?.held ? null : view;
    const last = told(task, memo, note, replan);
    memo.news = [];
    const input = {
      taskId: id,
      epoch,
      request: task.request,
      corrections: [...memo.gone.map((g) => g.text), ...task.corrections],
      words: book.words(id),
      view: seen,
      ...(view?.held && { held: view.message }),
      ...(task.playbookId && { playbookId: task.playbookId }),
      ...(target && { plan: memo.plan, stepId: target.id }),
      ...(last && { last }),
      browser: browserFor(book.words(id)),
      ...(task.from !== "tool" && { talk: desk.talk.text(id) }),
      results: task.results,
      ...(memo.outputs.length && { read: memo.outputs }),
      ...(failed && { failed }),
    };
    const { signal } = run.stop;
    memo.rounds++;
    // What the decision model said about the request counts more than the list of words.
    const unsized = book.words(id).slice(size === "one" ? 1 : 0);
    memo.deep ||=
      memo.rounds > QUICK || size === "several" || unsized.some(isJob);
    const answer = desk.answers(() => !signal.aborted, seen?.frameId, id);
    const role = memo.deep ? "deep" : "fast";
    const ask = async () => {
      const ready = await early(run, role, input);
      ready?.marks?.forEach(answer.on.onMark);
      // It finds a better model by itself, so a failure is final.
      // Its words are shown only once they are checked.
      const { onMark } = answer.on;
      return ready ?? brains.think(role, input, { signal, onMark });
    };
    try {
      const reply = await bounded(ask(), limits.think);
      if (!alive(run)) return null;
      memo.deep ||= reply.usage.role === "deep";
      if (reply.note && task.from !== "tool") desk.talk.note(id, reply.note);
      if (!fits(reply, run, seen)) return { usage: reply.usage, isOld: true };
      memo.lost = 0;
      memo.todo = nextTodo(memo.todo, reply);
      desk.list(id);
      const ending = reply.steps?.find((s) => ends.includes(s.action));
      // Words beside steps are the model's own notes and no answer (SHW-2).
      const isAside = !!reply.steps?.some((s) => !ends.includes(s.action));
      const text = isAside ? "" : reply.text || ending?.text;
      if (text) memo.said = text;
      answer.end({ ...reply, text });
      return reply;
    } catch (error) {
      memo.lost = (memo.lost ?? 0) + 1;
      const why = inWords(error);
      const mayPass = passes.includes(error?.code) || isUnknown(error);
      if (!mayPass || memo.lost > 2 || !alive(run)) return pause(run, why);
      await desk.wait(limits.retry);
      return alive(run) ? { usage: { role: "fast" }, isOld: true } : null;
    } finally {
      answer.end();
    }
  }
  /**
   * The answer that was asked for while they still spoke, if it is for just this
   * question. Without a role it only ends, with its picture.
   */
  async function early({ id, epoch, stop }, role, input) {
    const memo = book.memo(id);
    const { thought } = memo.early ?? {};
    memo.early = null;
    if (!thought) return null;
    const end = () => thought.stop.abort();
    if (epoch !== 0 || thought.role !== role || thought.place !== memo.place)
      return void end();
    const { view, failed, last, stepId, corrections } = input;
    if (failed || last || stepId || corrections.length) return void end();
    stop.signal.addEventListener("abort", end, { once: true });
    const reply = await thought.reply;
    return reply?.frameId === view?.frameId ? reply : null;
  }
  /** The first question about a new request, before there is a task for it. */
  function first({ id, epoch, text, view }) {
    const playbookId = desk.personal?.active()?.id;
    return {
      taskId: id,
      epoch,
      request: text,
      corrections: [],
      words: [text],
      view,
      ...(playbookId && { playbookId }),
      browser: browserFor([text]),
      talk: desk.talk.text(id),
      results: [],
    };
  }

  const fits = (reply, { id, epoch }, view) =>
    reply.taskId === id &&
    reply.epoch === epoch &&
    (reply.frameId == null || reply.frameId === view?.frameId);

  const browserFor = (words) =>
    browsers[namedBrowser(words) ?? chosenBrowser()];
  function chosenBrowser() {
    const chosen = desk.personal?.get("browser") ?? "own";
    // Hands-free, nobody is asked which one.
    return chosen === "ask" && desk.personal.get("asks") === "never"
      ? "own"
      : chosen;
  }

  /** What just happened, in one line. Every question to a model stands alone. */
  function told({ steps }, { done, facts, news, permit, plan }, note, replan) {
    const unsure = labels(facts).filter((label) => label !== permit?.label);
    const open = steps.filter((s) => ["todo", "doing"].includes(s.status));
    // Not the labels: those of a recording may be worded by another model.
    const goalOf = (s) => plan.find((p) => p.id === s.id)?.goal ?? s.label;
    const say = (what, list) => list.length && `${what}: ${list.join("; ")}`;
    return [
      note,
      ...news,
      say("Already done", done.slice(-20)),
      say("May already have happened, so never do it again", unsure),
      permit && `The person wants exactly this once more: ${permit.label}`,
      replan && "The person changed something, so plan again what is left",
      replan && say("Open on their list", open.map(goalOf)),
    ]
      .filter(Boolean)
      .join(". ")
      .replace(/\s+/g, " "); // a name on the screen can't start a new part
  }

  return { work, end, first, late: stepper.late };
}

module.exports = { createWorker };
