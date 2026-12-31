// What to do with the user's words. Isaac decides by itself and shows no buttons
// for it. They are never lost: what can't be sorted goes to the running task as an
// addition, and its model reads it (CTL-11).
const { forGate, named } = require("../brains/rules");
const { inWords } = require("../parts");
const { control, plain } = require("./control");
const { since } = require("./reply");
const { first, sizeOf, sort } = require("./sort");
const { bounded, quietly } = require("./time");

const when = {
  queue: "it comes after the others",
  first: "it comes first",
  replace: "it takes the place of another",
};

// Only in these words does an interrupted task go on by itself. In other languages, and
// if they didn't say it, “carry on” does the same.
const comesBack =
  /\b(?:before that|meanwhile|in between|(?:do|open|show|check) (?:this|that|it) first|then (?:go on|go back|continue|carry on|keep going|finish))\b/i;

function createSentences(desk) {
  const { book, limits, ear, brains, eyes, counts } = desk;
  const { create, continued } = desk.make;
  const questions = new Set(); // answers that are on their way
  let line = Promise.resolve(); // one sentence is understood after the other
  let asked = 0;

  // ---- Understanding

  /** "handled", or "pass" if the words aren't for Isaac's tasks. */
  async function offer(final) {
    const { utteranceId, text } = final;
    if (!desk.begin(final)) return "handled"; // the same words once more
    const said = control(text);
    const obeyed = said && obey(said, final);
    if (obeyed || desk.reply(text, since(final))) {
      desk.done(utteranceId);
      return obeyed || "handled";
    }
    if (desk.questions.isAnswer(text)) {
      desk.done(utteranceId);
      return "pass"; // the gate judges it
    }
    // Before everything that waits: a question of macOS holds up all the rest.
    const toMac = desk.macQuestion.answer(final);
    if (toMac && (await toMac)) {
      desk.done(utteranceId);
      return "handled";
    }
    const turn = line.then(() => understand(final));
    line = turn.catch(() => {});
    try {
      const how = await turn;
      if (how === "handled") desk.stayOpen(final);
      return how;
    } catch (error) {
      return lost(final); // a fault of ours
    } finally {
      desk.done(utteranceId);
    }
  }

  /** The words of the local rule. Null if they aren't an order right now. */
  function obey(said, final) {
    const at = since(final);
    if (said === "near_stop") {
      // “Top” from another conversation in the room is no order.
      if (!desk.isCalled(final) || !desk.active().some(desk.isRunning))
        return null;
      desk.maybeStop(at);
    }
    if (said === "stop") desk.stop("voice", undefined, at);
    if (said === "pause") desk.pause("voice", undefined, at);
    if (said === "mic_off") quietly(() => ear?.mic(false));
    // "Carry on" from before the last pause or stop doesn't undo it.
    if (said === "resume" && counts(at) && !desk.carryOn(at)) return "pass";
    return "handled";
  }

  async function understand(final) {
    const { text } = final;
    const at = since(final);
    const isIdle = () => !desk.active().length;
    const says = { says: text, talk: desk.talk.recent(desk.now().current) };
    let size;
    if (isIdle() && desk.sorts() && !desk.isCalled(final)) {
      const heard = await first(brains, says, limits.sort);
      if (!heard.isMeant) return "pass"; // MIC-5
      size = heard.size;
    }
    if (counts(at) && (await desk.obeyed?.(final))) return "handled";
    if (isIdle()) {
      if (!counts(at)) return lost(final);
      startNew(final, size);
      return "handled";
    }
    const { current, jobs, queue, quiet } = desk.now();
    const tasks = [current, ...jobs, ...queue].filter(Boolean);
    const memo = current && book.memo(current);
    if (
      memo?.run &&
      final.source === "spoken" &&
      counts(at, current) &&
      desk.goesOn(memo, final.startedAt)
    ) {
      memo.spokenAt = final.endedAt;
      desk.add(current, text, true);
      return "handled";
    }
    if (isSaidTwice(text)) return "handled";
    const asks = [current, ...(quiet ? [] : jobs)].find(
      (id) => id && book.get(id).reason === "answer",
    );
    const isAnswer = () =>
      asks && book.get(asks).reason === "answer" && counts(at, asks);
    if (isAnswer() && desk.isCalled(final)) {
      desk.correct(asks, text);
      return "handled";
    }
    const sorted = desk.sorts()
      ? await sort(
          brains,
          {
            ...says,
            tasks: tasks.map(book.get),
            asked: asks ? book.memo(asks).asked : null,
          },
          limits.sort,
        )
      : unsorted(text);
    // Said while Isaac asks: it is the answer, unless it was for someone else.
    if (isAnswer() && !["not_for_me", "pause"].includes(sorted.kind)) {
      desk.correct(asks, text);
      return "handled";
    }
    return apply(sorted, final);
  }

  /** The newest request once more, while Isaac is on it. “Scroll down” twice is meant. */
  function isSaidTwice(text) {
    const last = book.list().findLast((t) => t.from !== "tool");
    return (
      !!last &&
      ["queued", "running"].includes(last.state) &&
      !last.corrections.length &&
      plain(last.request) === plain(text) &&
      !phraseIn(text)?.step &&
      !/\b(?:again|more|next|another)\b/.test(plain(text))
    );
  }

  /** Nobody sorts: words go to the task that is running. Beside a paused one they are new. */
  const unsorted = (text) => ({
    kind: comesBack.test(text)
      ? "first"
      : desk.active().some(desk.isRunning)
        ? "add"
        : "first",
    drops: false,
    place: "screen",
  });

  const isPaused = (id) => book.get(id).state === "paused";

  /** size: how much work it is, if that is known by now. */
  function startNew(final, size) {
    const { text } = final;
    const says = { says: text, talk: desk.talk.recent() };
    desk.moveOn();
    const spokenAt = final.source === "spoken" ? final.endedAt : null;
    const phrase = phraseIn(text);
    // Asked while Isaac takes its first look, so nobody waits for the answer.
    if (!phrase || phrase.wish?.goesOn)
      size ??= sizeOf(brains, says, limits.sort);
    const early = desk.early.take(final.utteranceId, text);
    const { id } = early.thought ?? {}; // its costs are those of this task
    desk.start(
      create(
        { request: text, ...(id && { id }) },
        { spokenAt, phrase, size, early },
      ),
    );
  }
  /**
   * “Scroll down” needs no model (SPD-2). Only while nothing else runs: beside a
   * task the same words may be about that one, and the sorter decides.
   */
  function phraseIn(text) {
    const was = desk.phrases.match(
      text,
      desk.personal?.get("language") ?? "en",
    );
    const step = forGate(was, text);
    if (step) return { step, was };
    const wish = was ? null : named(text);
    return wish && { wish };
  }

  function apply(sorted, final) {
    const { text } = final;
    const now = desk.now();
    // A Stop or a Pause after the sentence began counts more than the sentence.
    const at = since(final);
    const isLate = !counts(at);
    // What nobody could sort is only for a job beside if that one asks "again?".
    const job = sorted.kind === "unsure" ? now.question?.id : now.jobs[0];
    const id = book.newest(sorted.task?.id) ?? now.current ?? job ?? null;
    if (sorted.kind === "not_for_me") return "pass";
    // The same orders as in control.js, in other words.
    if (sorted.kind === "stop") {
      desk.stop("voice", sorted.task && id, at);
      return "handled";
    }
    if (sorted.kind === "pause") {
      desk.pause("voice", undefined, at);
      return "handled";
    }
    if (sorted.kind === "resume") {
      if (!isLate && desk.carryOn(at)) return "handled";
      sorted = { ...sorted, kind: "unsure" };
    }
    // Nothing is being done that it could wait for or be answered beside.
    const isIdle = !desk.active().some(desk.isRunning);
    if (isIdle && ["question", "queue"].includes(sorted.kind))
      sorted = { ...sorted, kind: "first" };
    if (sorted.kind === "question") {
      desk.talk.person(now.current, text);
      answer(final);
      return "handled";
    }
    if (isLate && !id) return lost(final);
    // Nobody could sort it. The words may not even be for Isaac, so they press
    // nothing and end no pause, but the model reads them with its next step.
    const isLive = !!id && !book.isOver(id);
    if (sorted.kind === "unsure" && isLive && final.source === "spoken") {
      if (!desk.isRunning(id) || book.get(id).reason === "approval")
        return note(id, final);
      desk.add(id, text);
      return "handled";
    }
    if (["correct", "add", "unsure"].includes(sorted.kind) && id) {
      change(sorted, id, final);
      return "handled";
    }
    if (!["queue", "first", "replace"].includes(sorted.kind)) {
      startNew(final); // the task it belonged to is gone
      return "handled";
    }
    // Said before something paused or asked: it waits its turn.
    if (!counts(at, ...desk.active())) sorted = { ...sorted, kind: "queue" };
    if (sorted.kind === "first" && sorted.task && now.queue.includes(id)) {
      desk.correct(id, text); // "the mail first, and in English"
      desk.first(id, true);
      return "handled";
    }
    const memo = { place: sorted.place, size: sorted.size };
    desk.moveOn();
    const isBeside = !!now.current; // or the agent at work would do it as well
    const needs = sorted.uses ? [sorted.uses.id] : [];
    const next = create({ request: text, needs }, memo);
    if (isBeside)
      desk.talk.event(
        now.current,
        `The person also wants this, as a request of its own (${when[sorted.kind]}): ${text}. Yours doesn’t include it`,
      );
    if (isLate) {
      now.quiet = true;
      now.held ||= !now.current;
    }
    if (sorted.kind === "queue") desk.enqueue(next);
    if (sorted.kind === "first") desk.first(next, comesBack.test(text));
    if (sorted.kind === "replace") replace(sorted.task?.id ?? id, next);
    return "handled";
  }

  function replace(old, next) {
    const isCurrent = old === desk.now().current;
    if (!book.isOver(old)) {
      desk.leaveSeats(old);
      desk.cut(old, { state: "stopped" });
    }
    if (isCurrent || !desk.now().current) desk.start(next);
    else desk.enqueue(next, { front: true });
  }

  function change(sorted, id, final) {
    const { text } = final;
    const isQueued = desk.now().queue.includes(id);
    const corrections = [...book.get(id).corrections, text];
    if (isQueued && sorted.kind === "correct" && sorted.drops) {
      book.patch(id, { corrections }); // so the list shows why it ended
      return desk.stop("voice", id);
    }
    const memo = book.memo(id);
    if (sorted.size === "several") memo.size = "several";
    if (!counts(since(final), id) && !desk.isRunning(id)) {
      // Nobody would see it on a task that is done.
      if (book.isOver(id) && id !== desk.now().last) return void lost(final);
      return void note(id, final); // the task stays as it is
    }
    // It ended while we were thinking about the sentence.
    if (book.isOver(id)) return desk.first(continued(id, text));
    if (sorted.kind !== "correct" && (memo.run || isQueued)) desk.add(id, text);
    else desk.correct(id, text);
    if (isPaused(id) && !isQueued) goOn(id);
  }
  /** What the user paused beside it stays paused, unless this is the main task. */
  function goOn(id) {
    if (id === desk.now().current) desk.resume();
    else desk.goOn(id);
  }

  /** Its next plan knows these words, and nothing else happens now. */
  function note(id, { text }) {
    desk.talk.person(id, text);
    book.memo(id).replan = true;
    book.patch(id, { corrections: [...book.get(id).corrections, text] });
    return "handled";
  }
  /** Nothing is started from it, and the user sees that. */
  function lost({ text }) {
    desk.say(`I didn’t start this: “${text}”. Say it again if you want it.`);
    return "handled";
  }

  /** An answer beside the work. It can't act. */
  async function answer({ text }) {
    const stop = new AbortController();
    questions.add(stop);
    const { signal } = stop;
    const view = (await quietly(() => eyes.latest())) ?? null;
    const shown = desk.answers(() => !signal.aborted, view?.frameId);
    const input = {
      taskId: `question-${++asked}`,
      epoch: 0,
      request: text,
      view,
      talk: desk.talk.text(desk.now().current),
      last: `This is only a question while you work on: ${doing()}. Answer it in words or with marks`,
    };
    try {
      const reply = await bounded(
        brains.think("fast", input, { signal, ...shown.on }),
        limits.think,
      );
      shown.end(reply);
      if (reply.text) desk.talk.answered(desk.now().current, reply.text);
      if (!reply.text && !reply.marks) desk.say("I can’t answer that now.");
    } catch (error) {
      shown.end();
      if (!signal.aborted) desk.say(inWords(error));
    }
    questions.delete(stop);
  }
  const doing = () =>
    book
      .list()
      .filter((t) => !book.isOver(t.id))
      .map((t) => t.request.replace(/\s+/g, " "))
      .join("; ");
  function quietQuestions() {
    for (const stop of questions) stop.abort();
    questions.clear();
  }

  return {
    offer,
    phraseIn,
    quietQuestions,
  };
}

module.exports = { createSentences };
