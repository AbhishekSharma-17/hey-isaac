// All tasks and what Isaac remembers about each. A Task goes to the others and
// is replaced with every change. A memo stays in here.
const { randomUUID } = require("node:crypto");
const { check } = require("../contracts");

const ended = ["done", "failed", "stopped"];
const KEEP = 20; // ended tasks in the list. "Them" can only mean one of these

/** What a task that goes on with this one must know. */
const kept = "plans done facts doubts read why ours size";
const past = (memo) =>
  Object.fromEntries(kept.split(" ").map((key) => [key, memo[key]]));

const newId = () => `task-${randomUUID()}`;

function createBook(onChange) {
  const tasks = new Map();
  const memos = new Map();
  const pasted = new Map(); // what the user said -> was part of it pasted?

  /** Nobody else's words may count as the user's own (SAF-5). */
  function said({ text, source, pasted: is }) {
    const mark = source === "spoken" ? false : is;
    pasted.set(text, pasted.get(text) || mark);
    if (pasted.size > 200) pasted.delete(pasted.keys().next().value);
  }
  function marked(task) {
    const all = [task.request, ...task.corrections].map((t) => pasted.get(t));
    if (all.includes(true)) return { ...task, pasted: true };
    const isOwn = all.every((mark) => mark === false);
    return isOwn ? { ...task, pasted: false } : task;
  }

  function trim() {
    const old = [...tasks.values()].filter((t) => ended.includes(t.state));
    for (const { id } of old.slice(0, -KEEP)) {
      tasks.delete(id);
      memos.delete(id);
    }
  }

  return {
    newId,
    add(fields, memo) {
      const task = marked({
        id: newId(),
        epoch: 0,
        corrections: [],
        state: "queued",
        lock: memo.place === "screen" ? "screen" : "none",
        needs: [],
        results: [],
        from: "you",
        steps: [],
        ...fields,
      });
      check("Task", task);
      tasks.set(task.id, task);
      memos.set(task.id, {
        place: "screen", // "screen", "browser" or "none"
        plans: 0, // how many there were. Part of the names of their steps
        ours: [], // corrections that Isaac wrote, with words of a model in them
        gone: [], // { id, text }: steps the user took off the list, in a model's words
        plan: [], // PlanSteps that aren't finished
        replan: false, // the user said something the plan doesn't know yet
        done: [], // every step that worked, in words
        facts: [], // those that count once or may have happened (again.js)
        doubts: null, // the questions "again?" so far (again.js)
        permit: null, // the step that "do it again" was said to
        haltedAt: 0, // when it paused or asked
        isAside: false, // something else came first, and it goes on after that
        handsAt: 0, // the user's last own click or key in the same app
        answeredAt: 0, // when they last allowed a step
        no: false, // the user said no to one of its steps
        kept: null, // { view, reply }: the first step, which came with the plan
        next: null, // the task that goes on with this one
        waits: null, // the run that waits for an old step to end
        touched: null, // the checklist step that was worked on last
        why: {}, // checklist step -> why it wasn't done
        read: { screen: [], output: [] }, // texts Isaac has seen
        outputs: [], // { what, text }: what the last steps read, for the model
        beside: 0, // commands that go on beside it
        early: null, // { picture?, thought? } from before the last word (early.js)
        todo: null, // the parts of the work that the card shows (shown.js)
        was: [], // what worked, in the person's words
        news: [], // how those ended, until the model hears of it
        said: null, // the last answer in words
        run: null, // the loop that works on it now
        doing: null, // the step the gate has now
        inFlight: null, // its promise
        about: null, // the step the crash note names
        before: null, // the memo of the stopped task this one goes on with
        tried: new Map(), // steps on a screen that looked the same -> how often
        deep: false, // true once the stronger model has it. It keeps it to the end
        rounds: 0, // questions to a model
        dropped: 0, // thoughts that new words ended, since the last step
        idle: 0, // plans in a row after which nothing was done
        acted: false, // something has happened on the computer
        trail: [], // what was done, by name (trail.js)
        isPart: false, // it goes on with another task, so the trail isn't all of it
        size: undefined, // "one", "several", or the promise of it. undefined: nobody could say
        phrase: null, // { step, was }: words that need no model (brains/rules.js)
        replay: null, // only of a recording that is repeated (recordings/ready.js)
        ...memo,
      });
      trim();
      onChange();
      return task;
    },
    said,
    get: (id) => tasks.get(id),
    memo: (id) => memos.get(id),
    list: () => [...tasks.values()],
    /** What the user said about a task, without what Isaac wrote for them. */
    words(id) {
      const { request, corrections } = tasks.get(id);
      const { ours } = memos.get(id);
      return [request, ...corrections.filter((c) => !ours.includes(c))];
    },
    /** The last task that goes on with this one, or itself. */
    newest(id) {
      while (memos.get(id)?.next) id = memos.get(id).next;
      return id;
    },
    isOver: (id) => ended.includes(tasks.get(id)?.state ?? "stopped"),
    patch(id, fields) {
      const { reason, pasted: _, ...old } = tasks.get(id);
      const why = reason && !fields.state ? { reason } : {}; // it belongs to the state
      const task = check("Task", marked({ ...old, ...why, ...fields }));
      tasks.set(id, task);
      onChange();
      return task;
    },
  };
}

module.exports = { createBook, past };
