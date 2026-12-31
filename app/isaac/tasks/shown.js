// What the card shows of a task that has no checklist: the list the model wrote for the
// person, or else what was done until now.
const DONE = 5; // the last steps that worked

/**
 * todo: { parts, at }: the model's list and which part it is on. was: what worked, in the
 * person's words. doing: the step that is under way. state: that of the task.
 */
function listOf({ todo, was, doing }, state) {
  if (todo) {
    const now = { done: "done", failed: "failed" }[state] ?? "doing";
    const later = { done: "done", failed: "skipped" }[state] ?? "todo";
    return todo.parts.map((label, i) => ({
      label,
      status: i < todo.at ? "done" : i === todo.at ? now : later,
    }));
  }
  const items = was.slice(-DONE).map((label) => ({ label, status: "done" }));
  return doing ? [...items, { label: doing.shown, status: "doing" }] : items;
}

/** The list after a reply. A new one takes the place of the old one. */
function nextTodo(old, { todo, part }) {
  const parts = todo ?? old?.parts;
  if (!parts) return null;
  const at = Number(part) - 1;
  const isOn = Number.isInteger(at) && at >= 0 && at < parts.length;
  return { parts, at: isOn ? at : todo ? 0 : old.at };
}

module.exports = { listOf, nextTodo };
