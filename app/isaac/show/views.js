// What the bar and the cards show, worked out from what is known. No windows
// and no timers here: the same state always gives the same picture.
const { tidy } = require("../tidy");
const { PINS } = require("./answers");
const { active, progress } = require("./facts");

const AFTER = 30_000; // ms the finished steps of a task stay without an answer

/**
 * Steps of the task that runs, or of the one that just ended. They are there by
 * themselves. `shut` is the task whose steps the user closed, and `wanted` the one
 * whose steps they opened, which then has a card without several steps too.
 */
function stepsNow({ tasks, ended, wanted, shut, now }) {
  if (active(tasks).length) {
    const seen = progress(tasks);
    if (seen.id === shut) return { ...seen, steps: [] };
    return { ...seen, isOpen: seen.id === wanted };
  }
  const queue = progress(tasks).queue;
  if (!ended || ended.task.id === shut) return { ...progress([]), queue };
  const { steps } = progress([{ ...ended.task, state: "running" }]);
  // Something that wasn't done is worth reading, so it stays until it is closed.
  const isGood = steps.every((s) => s.status === "done");
  const isOver = isGood && now - ended.at >= AFTER;
  return {
    ...progress([]),
    id: ended.task.id,
    request: ended.task.request,
    steps: isOver ? [] : steps,
    queue,
  };
}

function barView(state) {
  const { app, answers, partial, heard, doubt, tasks, costOf, keepsOf } = state;
  const now = progress(tasks);
  return {
    look: app.look,
    text: app.text,
    mic: app.mic,
    partial,
    heard,
    asks: now.asks,
    count: now.steps.length
      ? { done: now.done, total: now.steps.length }
      : null,
    others: now.id ? now.jobs.length + now.queue.length : 0,
    answers: answers.bar().map(({ id, text, notes, endedAt }) => ({
      id,
      text,
      notes,
      ended: endedAt != null,
      cost: endedAt != null ? costOf(id) : "",
      keeps: endedAt != null && keepsOf(id),
    })),
    doubt: doubt && {
      text: doubt.text,
      choices: doubt.choices,
      ...(doubt.own && { own: true }),
    },
  };
}

/**
 * One view per card. The steps, the queue and the money stand on the open card,
 * and a pinned one keeps only its answer. keyOf(id): the window of an answer.
 */
function cardViews(state) {
  const { app, answers, costOf, taskCost, titleOf, keyOf, mainKey, copied } =
    state;
  const cards = answers.cards();
  const now = stepsNow(state);
  const canPin = cards.filter((c) => c.pinned).length < PINS;
  const none = {
    task: null,
    steps: [],
    now: null,
    jobs: [],
    queue: [],
    more: 0,
    keeps: false,
  };
  const views = cards.map((a) => ({
    ...none,
    id: keyOf(a.id),
    answer: a.id,
    look: "ready",
    title: titleOf(a.id),
    text: a.text,
    ended: a.endedAt != null,
    notes: a.notes,
    pinned: a.pinned,
    canPin,
    cost: a.endedAt != null ? costOf(a.id) : "",
    copied: copied.get(a.id) ?? 0,
  }));
  const isMain = (v) => v.id === mainKey;
  const facts = {
    task: now.now?.id ?? null, // whose steps can be taken off
    steps: now.steps,
    now: now.steps.length ? null : now.now, // without a checklist, in one line
    jobs: now.jobs,
    queue: now.queue,
    more: answers.waiting(),
    keeps: !!state.ended?.keeps && now.id === state.ended.task.id,
  };
  const look = active(state.tasks).length ? app.look : "ready";
  if (views.some(isMain))
    return views.map((v) =>
      isMain(v)
        ? {
            ...v,
            ...facts,
            // An answer to it has the same words as its title.
            now: facts.now?.label === tidy(v.title) ? null : facts.now,
            look,
            cost: v.cost || taskCost(now.id),
          }
        : v,
    );
  if (!now.steps.length && !now.isOpen) return views;
  return [
    ...views,
    {
      ...facts,
      // Without a checklist its own words are the only line, so they are no title.
      ...(facts.now && {
        steps: [{ label: facts.now.label, status: "doing" }],
        now: null,
      }),
      id: mainKey,
      answer: null,
      look,
      title: facts.now ? "" : tidy(now.request),
      text: "",
      ended: true,
      notes: [],
      pinned: false,
      canPin,
      cost: taskCost(now.id),
      copied: 0,
    },
  ];
}

module.exports = { AFTER, barView, cardViews, stepsNow };
