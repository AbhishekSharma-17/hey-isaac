// Whose turn it is: one task on the screen, up to three jobs beside it that
// need no screen, and the others in a line (CTL-12, CTL-18).
const { quietly } = require("./time");

const newSeats = () => ({
  current: null, // the task that has the screen, also while it is paused
  queue: [], // waiting tasks, in order
  jobs: [], // tasks beside it
  held: false, // after Stop the queue asks before it goes on
  quiet: false, // after Pause or Stop nothing starts by itself
  last: null, // the task "carry on" goes back to after Stop or a failure
  haltedAt: 0, // the last Pause or Stop, when the user meant it
  question: null, // { id, step }: "again?" on the screen now, about that task
});

function createLine(desk) {
  const { book, gate, limits, seats } = desk;
  const state = (id) => book.get(id)?.state;
  const isInBrowser = (id) => book.memo(id).place === "browser";
  /** Another task uses the only browser there is. */
  const waitsForBrowser = (id) =>
    isInBrowser(id) &&
    [seats.current, ...seats.jobs].some((j) => j && j !== id && isInBrowser(j));
  let round = 0;
  let asking = false; // if the next task may start

  function leaveSeats(id) {
    if (seats.current === id) seats.current = null;
    seats.queue = seats.queue.filter((q) => q !== id);
    seats.jobs = seats.jobs.filter((j) => j !== id);
  }

  /** It goes first as soon as the other task is done with the browser. */
  function waitForBrowser(id) {
    leaveSeats(id);
    desk.say(
      "Another task is using Isaac’s browser. This one goes on after it.",
    );
    enqueue(id, { front: true });
  }

  /** The task gets the screen, or Isaac's browser once that is free. */
  function begin(id) {
    if (waitsForBrowser(id)) return waitForBrowser(id);
    endQuestion();
    leaveSeats(id);
    seats.current = id;
    seats.last = null;
    desk.notice();
    const missing = desk.make.missing(id);
    if (missing) return askUser(id, missing);
    desk.run(id);
  }
  /** The task waits for words of the user. */
  function askUser(id, text, isShown) {
    Object.assign(book.memo(id), { asked: text, haltedAt: Date.now() });
    if (book.get(id).from !== "tool") desk.talk.asked(id, text);
    desk.notice(text);
    if (!isShown) desk.say(text);
    book.patch(id, { state: "waiting", reason: "answer" });
  }

  /** The next in line whose needs are over. */
  const next = () =>
    seats.queue.find(
      (id) => book.get(id).needs.every(book.isOver) && !waitsForBrowser(id),
    );

  /** The next task, if there is one and nothing speaks against it. */
  function advance(mayAsk) {
    desk.changed();
    startJobs();
    const id = next();
    if (seats.current || !id) return;
    // The user's own old requests wait for “carry on”, or end with their next one.
    if (seats.held || seats.quiet) {
      const isTheirs = book.get(id).from !== "tool";
      return void (mayAsk && !isTheirs && askToStart(id));
    }
    if (state(id) !== "paused") return begin(id);
    // It was paused before something else was done first. It stays paused.
    leaveSeats(id);
    seats.current = id;
  }
  async function askToStart(id) {
    if (asking) return;
    asking = true;
    const mine = ++round;
    const { request } = book.get(id);
    const question = {
      taskId: id,
      kind: "start_waiting",
      app: "Isaac",
      target: request,
      content: request,
      receipt: [],
    };
    const answer = await quietly(() => gate.ask(question));
    if (mine !== round) return; // something has started or stopped since
    asking = false;
    if (answer?.answer === "yes") return startWaiting(id);
    if (answer?.answer === "no") desk.stop("button", id); // or it would ask for ever
  }
  function endQuestion() {
    round++;
    asking = false;
    for (const id of seats.queue) desk.questions.close(id);
  }
  /** The user said that the queue may go on. */
  function startWaiting(id = next()) {
    seats.held = seats.quiet = false;
    if (!seats.current && seats.queue.includes(id)) begin(id);
    startJobs();
    desk.changed();
  }

  function startJobs() {
    if (seats.held || seats.quiet) return;
    for (const id of [...seats.queue]) {
      if (book.memo(id).place === "screen" || state(id) !== "queued") continue;
      if (seats.jobs.length >= limits.jobs) return;
      if (waitsForBrowser(id)) continue;
      if (!book.get(id).needs.every(book.isOver)) continue;
      if (!desk.make.missing(id)) startJob(id);
    }
  }
  function startJob(id) {
    leaveSeats(id);
    seats.jobs = [...seats.jobs, id];
    desk.run(id);
  }
  /** A job found out that it needs the screen: it waits for its turn. */
  function toScreen(id) {
    book.memo(id).place = "screen";
    leaveSeats(id);
    desk.halt(id, { state: "waiting", reason: "screen", lock: "screen" });
    seats.queue = [id, ...seats.queue];
    advance();
  }

  /** It goes on without the screen, so another task may have that. */
  function leaveScreen(run, place) {
    book.memo(run.id).place = place; // before others take their turn
    run.free?.();
    run.free = null;
    toJobs(run.id);
  }
  /** The run goes on in Isaac's own browser. False: that is busy, so it waits. */
  function toBrowser(run) {
    const { id } = run;
    book.memo(id).place = "browser";
    if (!waitsForBrowser(id)) {
      leaveScreen(run, "browser");
      return true;
    }
    desk.halt(id, { state: "queued" });
    waitForBrowser(id);
    return false;
  }
  function toJobs(id) {
    if (seats.current !== id) return;
    leaveSeats(id);
    seats.jobs = [...seats.jobs, id];
    advance(true);
  }

  function finish(id, end, message) {
    const isCurrent = id === seats.current;
    desk.leave(id);
    leaveSeats(id);
    const { said } = book.memo(id);
    book.patch(id, { state: end, ...(said && { answer: said }) });
    desk.list(id);
    if (book.get(id).from !== "tool") {
      if (said) desk.talk.answered(id, said);
      desk.talk.event(
        id,
        end === "done" ? "This was finished" : `This ended: ${message || end}`,
      );
    }
    desk.questions.close(id);
    if (message) desk.say(message);
    if (isCurrent && end !== "done") seats.last = id;
    advance(isCurrent);
  }

  function enqueue(id, { front = false, mayAsk = false } = {}) {
    seats.queue = front ? [id, ...seats.queue] : [...seats.queue, id];
    advance(mayAsk);
  }
  /**
   * Before all others. What had the screen ends here, or old requests would come back
   * in the middle of new ones. “Carry on” still brings it back. back: they said that it
   * goes on afterwards.
   */
  function first(id, back = false) {
    if (waitsForBrowser(id)) return waitForBrowser(id);
    const canBeside =
      book.memo(id).place === "none" && seats.jobs.length < limits.jobs;
    if (canBeside && !desk.make.missing(id)) return startJob(id);
    const old = seats.current;
    const isPaused = !!old && state(old) === "paused";
    // What they paused themselves a moment ago, or what another program asked for.
    const stays = back || isPaused || (!!old && book.get(old).from === "tool");
    if (old) {
      if (stays)
        desk.cut(old, isPaused ? {} : { state: "waiting", reason: "screen" });
      else putAside(old);
      leaveSeats(old);
    }
    leaveSeats(id);
    if (old && stays) {
      book.memo(old).isAside = true; // only until their next request
      seats.queue = [old, ...seats.queue];
    }
    begin(id);
    if (old && !stays) seats.last = old;
    desk.changed();
  }
  /** They went on to something else. */
  function putAside(id) {
    desk.talk.event(
      id,
      "Put aside unfinished, because the person went on to something else",
    );
    desk.cut(id, { state: "stopped" });
  }
  /** The user asked for it, and nothing else has the screen. */
  function start(id) {
    seats.quiet = false;
    begin(id);
    desk.changed();
  }

  return {
    leaveSeats,
    askUser,
    advance,
    endQuestion,
    startWaiting,
    startJobs,
    toScreen,
    leaveScreen,
    toBrowser,
    finish,
    enqueue,
    first,
    putAside,
    start,
  };
}

module.exports = { createLine, newSeats };
