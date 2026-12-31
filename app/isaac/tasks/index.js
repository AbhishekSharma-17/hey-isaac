// Tasks: pause, carry on, stop, corrections, and the one place that says if a
// step may happen now. Stop, Pause and Esc never wait for anything: they change
// the state first and tell the others afterwards.
const { LocalCommands } = require("../brains/rules");
const { signIn } = require("../sign-in");
const { control } = require("./control");
const { createAnswers } = require("./answers");
const { createEarly } = require("./early");
const { createBook } = require("./book");
const { listOf } = require("./shown");
const { createLock } = require("./lock");
const { createNotes } = require("./crash-note");
const { createStopControls } = require("./stop-controls");
const { createTalk } = require("./talk");
const { createWorker } = require("./worker");
const { createListening } = require("./listening");
const { createReply } = require("./reply");
const { createSentences } = require("./sentences");
const { without } = require("./checklist");
const { createEdit } = require("./edit");
const { createFace, noteOf } = require("./face");
const { createLine, newSeats } = require("./line");
const { createMacQuestion } = require("./mac-question");
const { createMaker, crashText } = require("./make");
const { createQuestions } = require("./questions");
const { bounded, quietly } = require("./time");

const LIMITS = {
  jobs: 3, // beside the task on the screen
  sort: 1500, // until a sentence is sorted
  join: 2000, // speech that goes on so soon belongs to the request before it
  called: 8000, // after "Hey Isaac" words are for Isaac
  opened: 30_000, // and after a click on the microphone
  hands: 1200, // after the user's last click or key the next step may come
  aside: 300_000, // so long a new request leaves alone what the user paused
  hold: 30_000, // a risky step waits so long for words that don't come
  look: 100_000, // Eyes may ask first if it may see an app
  check: 10_000,
  think: 300_000, // only if Brains itself hangs. A question about costs is included
  // Longer than a question to the user (60 s), 2 minutes for an administrator's
  // password and the 2 minutes a command gets
  step: 320_000,
  job: 3_600_000, // a step of a job beside, such as a long command
  settle: 35_000, // the step before a stop is over by then
  patience: 5000, // until Isaac says that it still waits for that step
  release: 5000,
  note: 2000,
  find: 8000, // a window or a button of a recording may take so long to come
  again: 250, // between two looks for it
  blind: 6, // looks in a row without a picture
  macAsks: 180_000, // so long it waits for an answer to a question of macOS
  watch: 1500, // between two looks for a question of macOS while a step runs
  retry: 1500, // before a look or a question to a model is tried once more
  rounds: 60, // looks per step of a plan
  tries: 5, // in a row that changed nothing
};

const DROPS = 3; // thoughts in a row that new words may end

/**
 * createTasks({ brains, gate, eyes, computer, show, store, ear?, personal?, commands?, browser? }).
 * `store` keeps the crash note: createStore() in crash-note.js.
 * `recorded(text)`: what these words start if they mean a recording, or null.
 * `isRecording()`: the user is being watched, so nothing works on the screen (REC-1).
 * `obeyed(final)`: true if these words were an order that needs no task and no model.
 */
function createTasks(parts) {
  const { browser, gate, computer, commands, ear, store } = parts;
  const listeners = { change: new Set(), stop: new Set() };
  const seats = newSeats();
  let released = Promise.resolve(true);
  let isReleased = true;

  // Everything the files of this part need from each other.
  const desk = {
    ...parts,
    limits: { ...LIMITS, ...parts.limits },
    listeners,
    seats,
    lock: createLock(),
    phrases: new LocalCommands(),
    talk: createTalk({ isOver: (id) => desk.book.isOver(id) }),
    book: createBook(() => desk.changed()),
    now: () => seats,
    active: () => [seats.current, ...seats.jobs].filter(Boolean),
    isRunning,
    halt,
    cut,
    leave,
    moveOn,
    run,
    pauseOne,
    pause,
    goOn,
    resume,
    stop,
    correct,
    add,
    handsOn,
    released: () => released,
  };
  /** Without a decision model nobody sorts the words: the one that works reads them. */
  desk.sorts = () => parts.personal?.get("decisions") ?? true;
  /** Isaac's own browser has the keyboard, or their apps do. */
  desk.lookedAt = () => (browser?.shown()?.isFront ? "browser" : "screen");
  const { active, book, limits, lock } = desk;
  /** The card's list of a task, as it is now. */
  desk.list = (id) => {
    const task = book.get(id);
    const list = listOf(book.memo(id), task.state);
    if (JSON.stringify(list) !== JSON.stringify(task.list ?? []))
      book.patch(id, { list });
  };
  const unfinished = () => book.list().filter((t) => !book.isOver(t.id));
  desk.notes = createNotes(store, () =>
    unfinished().map((t) => noteOf(t, book.memo(t.id), book.words(t.id))),
  );
  Object.assign(desk, createFace(desk));
  desk.answers = createAnswers(desk);
  desk.controls = createStopControls(computer, {
    onPause: (by) => pause(by),
    onTrouble: desk.notice,
  });
  desk.questions = createQuestions(desk);
  desk.make = createMaker(desk);
  desk.macQuestion = createMacQuestion(desk);
  Object.assign(desk, createLine(desk));
  Object.assign(desk, createReply(desk));
  const listening = createListening(desk);
  desk.early = createEarly(desk, (words) => worker.first(words));
  Object.assign(desk, listening, createSentences({ ...desk, ...listening }));
  const worker = createWorker(desk);
  const edit = createEdit(desk, worker.end);

  function isRunning(id) {
    const { state, reason } = book.get(id) ?? {};
    return (
      state === "running" || (state === "waiting" && reason === "approval")
    );
  }

  // ---- Halting and running

  /** Nothing of the present run counts any more, whatever still arrives. */
  function halt(id, fields) {
    const memo = book.memo(id);
    memo.run?.stop.abort();
    memo.permit = null;
    leave(id);
    if (memo.doing) memo.doing.halted = true;
    book.patch(id, { epoch: book.get(id).epoch + 1, ...fields });
    desk.questions.close(id);
    desk.wake();
  }
  /** The same, and a press that is under way ends as well. */
  function cut(id, fields) {
    const isDoing = !!book.memo(id).doing;
    halt(id, fields);
    if (isDoing && usesKeys(id)) releaseKeys();
  }
  /** The browser holds no key, and the task on the screen may be pressing one. */
  const usesKeys = (id) => book.memo(id).place !== "browser";
  /** The user is clicking or typing in the same app right now. */
  function handsOn({ handsAt }) {
    return Date.now() - handsAt < limits.hands;
  }
  /** Ends the run. The screen is free once its last step is over. */
  function leave(id) {
    const memo = book.memo(id);
    const free = memo.run?.free;
    memo.run = null;
    if (!free) return;
    if (!memo.doing?.changes) return free();
    const over = () =>
      bounded(memo.inFlight ?? Promise.resolve(), limits.settle);
    quietly(over).then(free);
  }
  /** Lets go of every key and button. All presses under way end, so of jobs too. */
  function releaseKeys() {
    for (const { id } of book.list()) {
      const { doing } = book.memo(id);
      if (doing) doing.halted = true;
    }
    letGo();
  }
  function letGo() {
    const release = () => bounded(computer.releaseAll(), limits.release);
    released = quietly(release).then(
      (ok) => !!ok || quietly(release).then((second) => !!second),
    );
    const mine = released;
    mine.then((ok) => {
      if (mine === released) isReleased = ok;
    });
  }
  function run(id) {
    const memo = book.memo(id);
    memo.haltedAt = 0;
    if (seats.question?.id === id) seats.question = null;
    memo.resumedAt = Date.now();
    const { epoch } = book.get(id);
    memo.run = { id, epoch, stop: new AbortController(), free: null };
    book.patch(id, { state: "running" });
    worker.work(memo.run);
  }

  // ---- Pause, carry on, stop

  function toPaused(id, by, at = Date.now()) {
    Object.assign(book.memo(id), { pausedBy: by, haltedAt: at });
    halt(id, { state: "paused" });
  }
  /** Pause and Stop count from `at`: "wait" was meant when it began. */
  const haltAt = (at) => (seats.haltedAt = Math.max(seats.haltedAt, at));
  function pause(by = "user", message, at = Date.now()) {
    haltAt(at); // also if nothing runs: words may still be on their way
    const running = active().filter(isRunning);
    for (const id of active())
      if (book.get(id).state === "paused") {
        book.memo(id).pausedBy = by;
      }
    if (!running.length) return;
    for (const id of running) desk.talk.event(id, "The person paused you");
    seats.quiet = true;
    for (const id of running) toPaused(id, by, at);
    releaseKeys();
    desk.notice(message);
    desk.tell();
  }
  /** One task pauses by itself. The others go on. */
  function pauseOne(id, by, why, step) {
    const isDoing = !!book.memo(id).doing;
    toPaused(id, by);
    if (usesKeys(id) && isDoing) releaseKeys();
    desk.notice(`Paused. ${why}`, step && { id, step }, id);
    desk.tell();
  }

  /** Only this paused task goes on. */
  function goOn(id) {
    if (!isReleased) releaseKeys();
    desk.notice();
    run(id);
  }
  /**
   * Answers with false if there is nothing to go on with. `at` is when the user
   * meant it. A task that paused or asked after that waits for new words.
   */
  function resume(words, at = Infinity) {
    const change = words?.trim();
    if (!isReleased) releaseKeys();
    const { current, last, queue, question } = seats;
    const paused = active().filter(
      (id) => book.get(id).state === "paused" && desk.counts(at, id),
    );
    const isAsked =
      !!current &&
      book.get(current).reason === "answer" &&
      desk.counts(at, current);
    const isBusy = !!current || active().some(isRunning);
    if (!change && !paused.length && !isAsked && isBusy) return true;
    seats.quiet = false;
    if (!question || desk.counts(at, question.id)) desk.notice();
    const target = current ?? (last ? null : paused[0]);
    if (target && (change || isAsked)) {
      const { ours } = book.memo(target);
      if (!change) book.memo(target).ours = [...ours, "Carry on"];
      correct(target, change || "Carry on");
    }
    for (const id of paused) if (book.get(id).state === "paused") run(id);
    const isNew = !target && !last && change;
    if (isNew) desk.start(desk.make.create({ request: change }));
    else if (!current && last) {
      // After Stop: a new task that knows what was already done (CTL-8).
      seats.held = false;
      desk.start(desk.make.continued(last, change));
    } else if (!current && queue.length) desk.startWaiting();
    else if (!target && !paused.length) return false;
    desk.startJobs();
    desk.changed();
    return true;
  }

  function stop(by = "user", taskId, at = Date.now()) {
    if (!taskId) for (const tell of [...listeners.stop]) quietly(tell);
    // A program ends only what it started, and the × only its own line. The user's
    // Stop holds the others too.
    if (taskId && (taskId !== seats.current || ["tool", "button"].includes(by)))
      return stopOther(taskId, by);
    const { current, jobs } = seats;
    // A second Stop doesn't change what "carry on" brings back.
    const isStopped = !current && seats.last && !jobs.some(isRunning);
    const id = isStopped ? null : (current ?? jobs.at(-1));
    haltAt(at);
    seats.quiet = true;
    desk.endQuestion();
    desk.quietQuestions();
    desk.questions.closeOthers();
    if (id) {
      desk.talk.event(id, "The person stopped this");
      seats.last = id;
      seats.held = seats.queue.length > 0;
      // Jobs beside a task only pause: "carry on" brings back all of it.
      for (const job of jobs)
        if (current && isRunning(job)) toPaused(job, by, at);
        else if (!current) halt(job, { state: "stopped" });
      if (current) halt(current, { state: "stopped" });
      else seats.jobs = [];
      seats.current = null;
    }
    releaseKeys();
    desk.notice();
    desk.tell();
    if (id) desk.advance(true);
    return true;
  }
  /**
   * The user went on to something else: what stands still ends here, and never comes
   * back by itself. Only what they paused a moment ago stays, for “carry on”.
   */
  function moveOn() {
    const isOld = (id) => {
      const { state, reason, from } = book.get(id);
      const { pausedBy, haltedAt, isAside } = book.memo(id);
      if (from === "tool") return false;
      if (state === "queued") return seats.held;
      if (state === "waiting") return reason === "answer" || !!isAside;
      const isTheirs = ["voice", "button", "key", "esc", "user"];
      const isNew = Date.now() - haltedAt < limits.aside;
      return state === "paused" && !(isTheirs.includes(pausedBy) && isNew);
    };
    const { current, jobs, queue } = seats;
    for (const id of [current, ...jobs, ...queue].filter(Boolean)) {
      if (!isOld(id)) continue;
      desk.leaveSeats(id);
      desk.putAside(id);
    }
    if (!seats.queue.length) seats.held = false;
  }
  /** Isaac ends: no task is left, and no note of one. Only a crash leaves that. */
  async function quit() {
    for (const tell of [...listeners.stop]) quietly(tell);
    desk.endQuestion();
    desk.quietQuestions();
    desk.questions.closeOthers();
    Object.assign(seats, newSeats(), { quiet: true });
    for (const { id } of unfinished()) halt(id, { state: "stopped" });
    releaseKeys();
    desk.tell();
    await desk.notes.save();
    return true;
  }
  function stopOther(id, by) {
    if (book.isOver(id)) return false;
    if (by !== "tool") desk.talk.event(id, "The person stopped this");
    // The bar may still ask or say why this one paused.
    if (seats.current === id || seats.question?.id === id) desk.notice();
    if (seats.queue[0] === id) desk.endQuestion();
    desk.leaveSeats(id);
    cut(id, { state: "stopped" });
    desk.tell();
    desk.advance(true);
    return true;
  }

  // ---- Changes to a task

  /** For the conversation: the person's words, and not what Isaac wrote for them. */
  function heard(id, text) {
    if (book.memo(id).ours.includes(text)) return;
    desk.talk.person(id, text);
    book.patch(id, { newest: text });
  }
  /** The newest words win: a new look and a new plan. Finished steps stay. */
  function correct(id, text) {
    const memo = book.memo(id);
    const corrections = [...book.get(id).corrections, text];
    if (memo.replay?.wants) return void answered(id, text);
    heard(id, text);
    memo.replan = true;
    if (!active().includes(id)) return void book.patch(id, { corrections });
    cut(id, { corrections });
    if (book.get(id).state !== "paused") run(id);
  }
  /** What a recording asked for before its first step (REC-9). */
  async function answered(id, text) {
    const memo = book.memo(id);
    const { wants } = memo.replay;
    const isMine = !memo.ours.includes(text);
    const ready = isMine && (await quietly(() => wants.answer(text)));
    if (book.isOver(id) || memo.replay.wants !== wants) return;
    // Words that may be a key are kept nowhere, or a model would read them later.
    if (ready?.refused) return desk.finish(id, "failed", ready.refused);
    const { corrections } = book.get(id);
    if (isMine) book.patch(id, { corrections: [...corrections, text] });
    if (!active().includes(id)) return; // it asks once it is its turn
    if (ready) equip(id, ready);
    const open = memo.replay.wants;
    if (open) desk.askUser(id, open.question);
    else run(id);
  }
  /** ready: { steps, memo } of a recording (recordings/ready.js) */
  function equip(id, { playbookId, steps, memo }) {
    const gone = book.memo(id).gone.map((g) => g.id);
    const plan = without(memo.plan, ...gone);
    Object.assign(book.memo(id), { ...memo, plan });
    book.patch(id, {
      steps: without(steps, ...gone),
      ...(playbookId && { playbookId }),
    });
  }
  /**
   * One thing more. A step that changes something goes on, unless it can't be taken
   * back. A thought that doesn't know these words, and a step that only looks or
   * waits, end at once. Not for ever: in a loud room some thought must come to its end.
   * goesOn: they are still saying the request, and its beginning can be done already.
   */
  function add(id, text, goesOn = false) {
    const memo = book.memo(id);
    if (memo.doing?.risky) return correct(id, text);
    const isOld = !!memo.run && !memo.doing?.changes;
    if (isOld && !goesOn && memo.dropped < DROPS) {
      memo.dropped++;
      return correct(id, text);
    }
    heard(id, text);
    memo.permit = null;
    memo.replan = true;
    book.patch(id, { corrections: [...book.get(id).corrections, text] });
  }
  // ---- The one question before every step

  function mayAct({ taskId, epoch, frameId }) {
    const memo = book.memo(taskId);
    const doing = memo?.doing;
    if (!doing || !memo.run || doing.run !== memo.run) return false;
    if (epoch !== memo.run.epoch || !isRunning(taskId)) return false;
    if (frameId != null && frameId !== doing.frameId) return false;
    if (doing.lock && lock.holder() !== taskId) return false;
    if (handsOn(memo) || desk.mustWait(doing.risky, doing.allowedAt)) {
      doing.held = true;
      return false;
    }
    memo.acted = true;
    return true;
  }

  // ---- What the others tell

  listening.listen();
  commands?.on("ended", worker.late);
  ear?.on("MicState", desk.mic);
  ear?.on("Call", ({ action, phase }) => {
    if (phase === "up") return;
    if (action === "pause") pause("key");
    if (action === "stop") stop("key");
  });
  // The user's own click or key in the app Isaac works in (CTL-14): nothing is
  // paused. The next step waits until they have let go for a moment, and what is
  // being typed or dragged right now ends, or it would land in another place.
  function giveWay(id) {
    const memo = book.memo(id);
    memo.handsAt = Date.now();
    if (memo.doing?.lock) letGo();
  }
  // A click from before it went on is old news, and so is the one on “Allow once”.
  ear?.on("UserTookOver", ({ app, at }) => {
    const { current } = seats;
    if (!current || !isRunning(current)) return;
    const { resumedAt, answeredAt, app: mine } = book.memo(current);
    const since = Math.max(resumedAt, answeredAt);
    if (at > since && mine && [mine.name, mine.id].includes(app))
      giveWay(current);
  });

  // WEB-7. Only the task that uses the browser waits for it.
  browser?.on("UserTookOver", () => {
    for (const id of active())
      if (book.memo(id).place === "browser" && isRunning(id)) giveWay(id);
  });

  // After a crash nothing starts alone (CTL-15).
  const unread = "I couldn’t read what I was doing before I closed.";
  desk.notes.old.then(
    ({ notes, isPart }) => {
      if (!notes.length) return isPart && desk.say(unread);
      // A recording would be no recording any more, so it isn't offered again.
      const work = notes.filter((note) => !note.recording);
      seats.held ||= work.length > 0;
      seats.queue = [...work.map(desk.make.restored), ...seats.queue];
      desk.say(crashText(notes, isPart));
      desk.changed();
    },
    () => desk.say(unread),
  );

  return {
    offer(final) {
      book.said(final);
      return desk.offer(final);
    },
    async start(text, playbookId, ready) {
      const id = desk.make.create({ request: text, playbookId });
      if (ready) equip(id, ready);
      if (active().length) desk.enqueue(id, { mayAsk: true });
      else desk.start(id);
      return book.get(id);
    },
    async submit({ text, caller }) {
      const ready = await quietly(() => parts.recorded?.(text));
      if (ready?.refused) {
        const request = `run “${ready.name}”`;
        const id = desk.make.create({ request, from: "tool", caller });
        desk.finish(id, "failed", ready.refused);
        return book.get(id);
      }
      const id = desk.make.create({ request: text, from: "tool", caller });
      if (ready) equip(id, ready);
      const task = book.get(id);
      desk.enqueue(id, { mayAsk: true });
      return task;
    },
    control,
    async pause(by, taskId, why = by === "login" ? signIn : "") {
      if (!taskId) return pause(by);
      if (isRunning(taskId)) pauseOne(taskId, by, why);
    },
    // Typed in the window, below the question. An old card isn't an answer.
    resume: async (change) => {
      if (!change?.trim()) return desk.carryOn();
      return desk.reply(change, Infinity) || resume(change);
    },
    stop: async (by, taskId) => (by === "quit" ? quit() : stop(by, taskId)),
    edit: async (taskId, change) => edit(taskId, change),
    list: () => book.list(),
    trail(id) {
      const memo = book.memo(id);
      if (!memo) return null;
      const { trail, isPart, plans, replay } = memo;
      const entries = trail.map(({ view, ...entry }) => entry);
      const isUnsure = memo.facts.some((f) => f.isUnsure);
      return { entries, isPart, isUnsure, plans, replay };
    },
    on(event, listener) {
      listeners[event].add(listener);
      return () => listeners[event].delete(listener);
    },
    /** Only in the name of a task that lives. One app counts as the screen. */
    async take(taskId) {
      const free = await lock.take(taskId);
      if (!book.isOver(taskId)) return free;
      free();
      throw Object.assign(Error("This task is over."), { code: "stopped" });
    },
    mayAct,
  };
}

module.exports = { createTasks, LIMITS };
