// The checklist of a task (ASK-4 to ASK-6). Every function returns a new list.
const { plain } = require("./control");

const set = (steps, id, more) =>
  steps.map((s) => (s.id === id ? { ...s, ...more } : s));

const over = (s) => s.status === "failed" || s.status === "skipped";

/** Steps that need a failed or a skipped one are skipped too, and what needs them. */
function skip(steps) {
  const next = steps.map((s) =>
    s.status === "todo" &&
    s.needs.some((id) => over(steps.find((n) => n.id === id) ?? {}))
      ? { ...s, status: "skipped" }
      : s,
  );
  return next.some((s, i) => s !== steps[i]) ? skip(next) : next;
}

/** The first step whose needs are all done. */
const nextStep = (steps) =>
  steps.find(
    (s) =>
      ["todo", "doing"].includes(s.status) &&
      s.needs.every((id) => steps.find((n) => n.id === id)?.status === "done"),
  );

/** Every step can have its turn: no name twice, no unknown need, no circle. */
function isSound(plan) {
  const ids = plan.map((s) => s.id);
  if (new Set(ids).size !== ids.length) return false;
  const reached = new Set();
  for (let more = true; more;) {
    const ready = plan.filter(
      (s) => !reached.has(s.id) && s.needs.every((id) => reached.has(id)),
    );
    ready.forEach((s) => reached.add(s.id));
    more = ready.length > 0;
  }
  return reached.size === plan.length;
}

/**
 * A new plan over an old list. What is done is done, and what may have happened
 * (`isFinal`) never comes back under a new number. What failed or was skipped
 * stays too, unless the new plan tries it again.
 * Answers with { steps, plan }, or null if the plan can't work.
 */
function merge(steps, isFinal, plan, round) {
  const like = (k) => (s) => plain(k.label) === plain(s.goal);
  const name = new Map();
  for (const s of plan) {
    const same = steps.find((k) => isFinal(k) && like(k)(s));
    name.set(s.id, same ? same.id : `${round}.${s.id}`);
  }
  const kept = steps.filter(
    (k) =>
      isFinal(k) || k.status === "done" || (over(k) && !plan.some(like(k))),
  );
  for (const k of kept) if (!name.has(k.id)) name.set(k.id, k.id);
  const fresh = plan
    .filter((s) => !kept.some((k) => k.id === name.get(s.id)))
    .map((s) => ({
      ...s,
      id: name.get(s.id),
      needs: s.needs.map((id) => name.get(id) ?? id),
    }));
  if (!isSound([...kept.map((k) => ({ ...k, needs: [] })), ...fresh]))
    return null;
  return {
    plan: fresh,
    steps: skip([
      ...kept,
      ...fresh.map((s) => ({
        id: s.id,
        label: s.goal,
        needs: s.needs,
        status: "todo",
        irreversible: s.approval,
      })),
    ]),
  };
}

/** Without these steps, and nobody waits for them any more. */
const without = (list, ...ids) =>
  list
    .filter((s) => !ids.includes(s.id))
    .map((s) => ({ ...s, needs: s.needs.filter((n) => !ids.includes(n)) }));

/** What was not done and why, in words. Empty if all went well. */
function undone(steps, why) {
  return steps
    .filter((s) => s.status !== "done")
    .map((s) => {
      const cause =
        why[s.id] ??
        (s.status === "skipped" ? "it needs a step that wasn’t done" : null);
      return `• ${s.label}${cause ? `: ${cause}` : ""}`;
    });
}

module.exports = { set, skip, nextStep, isSound, merge, without, undone };
