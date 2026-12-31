// Changes to a task from the list on the screen (ASK-6).
const list = require("./checklist");

const words = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

const over = { error: "This step is already over." };
const isOver = (s) => !["todo", "doing"].includes(s.status);

function createEdit(desk) {
  const { book } = desk;

  /**
   * edit(taskId, { add: "words" }), { remove: stepId } or
   * { change: "words for the whole task" } or { change: { id: stepId, text } }.
   * Answers with { ok: true } or { error: "why not" }.
   */
  return function edit(id, { add, remove, change } = {}) {
    if (!book.get(id) || book.isOver(id))
      return { error: "This task is over." };
    const memo = book.memo(id);
    const step = (wanted) => book.get(id).steps.find((s) => s.id === wanted);
    const restart = (s) => s.status === "doing" && memo.run;

    if (add != null) {
      if (!words(add)) return { error: "There are no words." };
      // It shows at once and runs last, unless the next plan has a better place.
      if (list.nextStep(book.get(id).steps)) {
        memo.added = (memo.added ?? 0) + 1;
        const fresh = { id: `added-${memo.added}`, needs: [] };
        const goal = words(add);
        memo.plan = [
          ...memo.plan,
          { ...fresh, goal, expect: "", who: "you", approval: false },
        ];
        const shown = { status: "todo", irreversible: false };
        const steps = [
          ...book.get(id).steps,
          { ...fresh, label: goal, ...shown },
        ];
        book.patch(id, { steps });
      }
      desk.add(id, words(add));
      return { ok: true };
    }

    if (remove != null) {
      const old = step(remove);
      if (!old) return { error: "This step isn’t in the list." };
      if (isOver(old)) return over;
      memo.plan = list.without(memo.plan, remove);
      book.patch(id, { steps: list.without(book.get(id).steps, remove) });
      // The label is a model's text, so it never counts as the user's words.
      const text = `Leave this out: ${old.label}`;
      memo.ours = [...memo.ours, text];
      if (restart(old)) desk.correct(id, text);
      else desk.add(id, text);
      return { ok: true };
    }

    if (words(change)) {
      desk.correct(id, words(change));
      return { ok: true };
    }
    const old = step(change?.id);
    const goal = words(change?.text);
    if (!old || !goal) return { error: "This step isn’t in the list." };
    if (isOver(old)) return over;
    memo.plan = memo.plan.map((s) =>
      s.id === old.id ? { ...s, goal, expect: "" } : s,
    );
    const steps = list.set(book.get(id).steps, old.id, { label: goal });
    book.patch(id, { steps });
    const text = `Changed on the list: ${goal}`;
    if (restart(old)) desk.correct(id, text);
    else desk.add(id, text);
    return { ok: true };
  };
}

module.exports = { createEdit };
