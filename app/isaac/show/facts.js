// Facts about tasks and money, in the words and the order they are shown in.
const { tidy } = require("../tidy");

const doneOf = (steps) => steps.filter((s) => s.status === "done").length;

/** What something cost (CST-1). An unknown price never looks like nothing (CST-2). */
function costText(totals) {
  if (!totals) return "";
  const { usd, unknown, planCalls } = totals;
  return [
    usd > 0 && (usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`),
    unknown > 0 && "price unknown",
    planCalls > 0 && "ChatGPT plan",
  ]
    .filter(Boolean)
    .join(" + ");
}

const isOn = (t) => ["running", "waiting", "paused"].includes(t.state);
/** The task on the screen first, then the jobs beside it. */
const active = (tasks) =>
  tasks
    .filter(isOn)
    .toSorted((a, b) => (b.lock === "screen") - (a.lock === "screen"));

/** What the user said last is what the task is about now. */
const wish = (t) => tidy(t.newest ?? t.request);
const row = (t) => ({
  id: t.id,
  label: wish(t),
  from: t.from === "tool" ? (t.caller ?? "another program") : null,
});

/**
 * What the card shows of the tasks. steps: the checklist, or the list the model wrote
 * for the user. Only if there are several, because one says no more than the bar does.
 */
function progress(tasks) {
  const [task, ...jobs] = active(tasks);
  const steps = (task?.steps.length ? task.steps : task?.list) ?? [];
  return {
    id: task?.id ?? null,
    request: task ? wish(task) : "",
    now: task ? row(task) : null,
    steps:
      steps.length > 1
        ? steps.map(({ id, label, status }) => ({
            ...(id && { id }), // one without can't be taken off
            label,
            status,
          }))
        : [],
    done: doneOf(steps),
    jobs: jobs.map(row),
    queue: tasks.filter((t) => t.state === "queued").map(row),
    asks: task?.state === "waiting" && task.reason === "answer",
  };
}

module.exports = { active, costText, progress };
