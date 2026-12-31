// New tasks, tasks that go on with an older one, and what one task needs from
// another ("send it to them", CTL-13).
const { past } = require("./book");
const { factOf, isUnsureStep } = require("./again");

function createMaker({ book, personal, seats, talk }) {
  /** A new task that waits. `memo` is what only Tasks knows about it. */
  function create({ request, ...more }, memo = {}) {
    const playbookId = more.playbookId ?? personal?.active()?.id;
    const fields = { request, ...more, ...(playbookId && { playbookId }) };
    // Another program's words aren't the person's. What goes on is known already.
    const { id } = book.add(fields, memo);
    if (more.from !== "tool" && !memo.isPart) talk.person(id, request);
    return id;
  }

  /** The same work once more, but it knows what was already done (CTL-8). */
  function continued(id, change) {
    const old = book.get(id);
    const memo = book.memo(id);
    const { request, from, caller, playbookId, needs, results } = old;
    const isKept = (s) => s.status === "done" || isUnsureStep(memo, s.id);
    // The steps of a recording are fixed, so they simply go on.
    const { replay, plan, trail, touched } = memo;
    const fixed = replay?.fixed;
    const steps = old.steps
      .filter((s) => fixed || isKept(s))
      .map((s) => ({
        ...s,
        ...(isKept(s) || { status: "todo" }),
        needs: fixed ? s.needs : [],
      }));
    const next = create(
      {
        request,
        from,
        ...(caller && { caller }),
        ...(playbookId && { playbookId }),
        needs,
        results,
        corrections: [...old.corrections, ...(change ? [change] : [])],
        steps,
      },
      {
        place: memo.place,
        replan: !fixed || !!change || memo.replan,
        isPart: true,
        ...past(memo),
        gone: memo.gone,
        ...(fixed && { replay, plan, trail, touched }),
        // Its last step may still be on its way. The worker waits for it.
        before: memo.before ?? (memo.inFlight ? memo : null),
      },
    );
    memo.next = next;
    talk.goesOn(id, next);
    if (from !== "tool") {
      if (change) talk.person(next, change);
      talk.event(next, "You go on with this now");
    }
    if (seats.last === id) seats.last = null; // or "carry on" does it twice
    // Whoever waits for the old one waits for this one now.
    for (const { id: other, needs } of book.list())
      if (needs.includes(id) && !book.isOver(other))
        book.patch(other, { needs: needs.map((n) => (n === id ? next : n)) });
    return next;
  }

  /** A task from the note of a crash. It is paused until the user says more. */
  function restored(note) {
    const { request, playbookId, stepsDone, unsure, from, caller, ours } = note;
    const step = (id, label, status) => ({
      id: `before-${id}`,
      label,
      needs: [],
      status,
      irreversible: status !== "done",
    });
    // Or a page's words would count as the user's own after a crash.
    book.said({ text: request, pasted: note.pasted !== false });
    const open = unsure.map((label, i) => step(`unsure-${i}`, label, "failed"));
    const names = open.map((s) => s.id);
    const why = "I closed in that moment. Please check";
    const id = create(
      {
        request,
        corrections: ours,
        from,
        ...(caller && { caller }),
        state: "paused",
        ...(playbookId && { playbookId }),
        steps: [...stepsDone.map((l, i) => step(i, l, "done")), ...open],
      },
      {
        ours,
        replan: true,
        isPart: true,
        done: stepsDone,
        facts: [
          ...stepsDone.map((label) => factOf(label, { said: 1 })),
          ...unsure.map((label, i) =>
            factOf(label, { isUnsure: true, stepId: names[i], said: 1 }),
          ),
        ],
        why: Object.fromEntries(names.map((id) => [id, why])),
      },
    );
    talk.person(id, request);
    talk.event(id, "Isaac was closed before this was finished");
    return id;
  }

  /**
   * What the task needs to be told first, as a question: only a recording asks.
   * For all others the model has the whole conversation, and asks if it must.
   */
  function missing(id) {
    const found = book.get(id).needs.flatMap((n) => book.get(n)?.results ?? []);
    if (found.length) book.patch(id, { results: found });
    return book.memo(id).replay?.wants?.question ?? null;
  }

  return { create, continued, restored, missing };
}

const crashText = (notes, isPart) =>
  [
    "I closed before I was finished. Nothing starts by itself.",
    ...notes.flatMap(({ request, recording, unsure }) => [
      // Without steps it was only asked which recording is meant.
      recording?.steps
        ? `• “${recording.name}”: ${recording.done} of ${recording.steps} steps were done.`
        : `• ${request}`,
      ...unsure.map(
        (label) =>
          `  I was about to do this, and it may already have happened: ${label}. Please check.`,
      ),
    ]),
    ...(isPart ? ["There was more, and I couldn’t read it."] : []),
    ...(notes.every((note) => note.recording)
      ? []
      : ["Say “carry on” to go on with it."]),
  ].join("\n");

module.exports = { createMaker, crashText };
