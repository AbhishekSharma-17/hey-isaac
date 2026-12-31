// Recordings: the user does something once, and Isaac repeats it (spec section 18).
// This file holds the one draft and joins the others. recorder.js watches,
// steps.js says what is kept, draft.js what may be changed, starts.js what a run
// needs. Tasks does the steps (tasks/fixed.js), and personal keeps the files.
const { randomUUID } = require("node:crypto");
const { finished, shown, worded } = require("./draft");
const { asksFirst } = require("./effects");
const { createRecorder } = require("./recorder");
const { isFixed } = require("./replay");
const { createStarts } = require("./starts");
const { toSteps } = require("./steps");
const { briefing, parsed } = require("./suggest");
const { updated } = require("./update");

const over = ["done", "failed", "stopped"];

/**
 * createRecordings({ computer, tasks, personal, brains, show, sign, own, mayLeave, note, openPage, tr }).
 * sign: createSign(). own: the names of Isaac's own windows for the system.
 * note(text): one sentence in the bar. openPage(): the page of the draft.
 * again: ms between two tries to stop the watching.
 */
function createRecordings({
  computer,
  tasks,
  personal,
  brains,
  show,
  sign,
  own,
  mayLeave,
  note,
  openPage,
  tr,
  again,
}) {
  let draft = null; // { id, playbookId, name, purpose, steps, inputs, isNew, eased }
  let playbookId = null; // where the running recording belongs
  let named = null; // who gets the draft, as the page said it
  const listeners = new Set();
  const starts = createStarts({ brains, tr });
  const isBusy = () => tasks.list().some((t) => t.state === "running");
  const recorder = createRecorder({
    computer,
    sign,
    own,
    isBusy,
    mayLeave,
    tr,
    again,
    onEnd: ended,
    onGone: changed,
  });
  const isThere = (id) => personal.playbooks().some((b) => b.id === id);

  const state = () => ({
    canWatch: recorder.canWatch(),
    isOn: recorder.isOn(),
    draft: draft && {
      ...shown(draft),
      // Its playbook was deleted meanwhile, so it goes to General.
      isHomeless: !isThere(draft.playbookId),
      asksFirst: draft.steps.filter(asksFirst).map((s) => s.id),
    },
  });
  function changed() {
    for (const listener of [...listeners]) listener(state());
  }
  function setDraft(next) {
    draft = next;
    changed();
  }
  const mustBeFree = () => {
    if (recorder.isOn()) throw Error(tr("A recording is already running."));
    if (draft)
      throw Error(
        tr(
          "There is a recording that isn’t saved yet. Save or cancel it first.",
        ),
      );
  };
  function draftOf(entries, book) {
    const { steps, inputs } = toSteps(entries, tr);
    if (!steps.length) return null;
    const id = "r-" + randomUUID().slice(0, 8);
    const more = { name: "", purpose: "", isNew: true };
    return { id, playbookId: book, ...more, steps, inputs };
  }

  // The raw events end here: only the cleaned steps go on.
  function ended(events, why) {
    if (why === "cancel") return changed();
    setDraft(draftOf(events, playbookId));
    const isFinish = why === "finish";
    if (!draft)
      return note(
        isFinish
          ? tr("Nothing was recorded.")
          : `${why} ${tr("Nothing was recorded.")}`,
      );
    if (isFinish) return openPage();
    note(
      `${why} ${tr("What you did until then is in Settings, under Recordings.")}`,
    );
  }

  // ---- After a run
  const running = new Set(); // tasks that may end now
  tasks.on("change", (list) => {
    for (const { id, state } of list)
      if (!over.includes(state)) running.add(id);
      else if (running.delete(id) && state === "done") afterRun(id);
  });
  tasks.on("stop", () => recorder.end(tr("You stopped it.")));
  personal.on("change", (key) => {
    if (key !== "erased") return;
    recorder.end("cancel");
    setDraft(null);
  });

  /** Says that it is done, and offers to keep what the AI had to do another way. */
  function afterRun(taskId) {
    const trail = tasks.trail(taskId);
    const isFixedRun = trail?.replay && !trail.plans;
    const before =
      isFixedRun &&
      personal.recordings().find((r) => r.id === trail.replay.recording);
    if (!before) return;
    const { name } = before;
    note(tr("“{name}” is done.", { name }), taskId);
    const next = trail.replay.changed.length && updated(before, trail, tr);
    if (!next) return;
    const title = tr("Something was different. Update “{name}”?", { name });
    const text = [title, ...next.lines].join("\n");
    show.choose(
      { text, own: true, choices: ["save", "ignore"] },
      async (choice) => {
        if (choice !== "save") return;
        // It may have been changed or deleted since.
        const isSame = personal.recordings().includes(before);
        const { error } = isSame
          ? await personal.saveRecording(next.recording)
          : { error: tr("This recording was changed meanwhile.") };
        note(error ?? tr("Saved."));
      },
    );
  }

  /** The steps of a task that Isaac did itself, if they can be repeated (REC-8). */
  function stepsOf(taskId) {
    const task = tasks.list().find((t) => t.id === taskId);
    const trail = task?.state === "done" ? tasks.trail(taskId) : null;
    if (!trail || task.from !== "you" || trail.isPart || trail.isUnsure)
      return null;
    if (trail.replay && !trail.plans) return null; // it is one already
    if (task.steps.some((s) => s.status !== "done")) return null;
    const made = draftOf(trail.entries, task.playbookId ?? "general");
    const known = made?.steps.filter(
      (s) => s.action !== "open_app" && isFixed(s),
    );
    return known?.length > 1 ? made : null;
  }

  return {
    state,
    async start(book) {
      mustBeFree();
      playbookId = book;
      await recorder.start();
      changed();
    },
    finish: () => recorder.finish(),
    cancel: async () => recorder.end("cancel"),
    writer: async () =>
      (named = draft ? await brains.writer(draft.playbookId) : null),
    async suggest() {
      const asked = draft;
      if (!asked) return;
      const { playbookId } = asked;
      // At the limit of a plan it may be somebody else than the page said.
      const now = await brains.writer(playbookId);
      const isSame = (a, b) => a.service === b.service && a.model === b.model;
      if (named && now && !isSame(named, now)) {
        named = now;
        throw Error(
          tr(
            "It would go to {service} ({model}) now. Click again if that’s all right.",
            now,
          ),
        );
      }
      const answer = await brains.write({ ...briefing(asked), playbookId });
      const words = parsed(answer);
      if (!words)
        throw Error(tr("The AI’s answer couldn’t be read. Try again."));
      if (draft === asked) setDraft(worded(asked, words));
    },
    async edit(id) {
      mustBeFree();
      const one = personal.recordings().find((r) => r.id === id);
      if (one) setDraft({ ...one, isNew: false });
    },
    drop: async () => setDraft(null),
    async save(edits) {
      const mine = draft;
      if (!mine) return { error: tr("There is nothing to save.") };
      const home = isThere(mine.playbookId) ? mine.playbookId : "general";
      const { recording, error } = finished(
        { ...mine, playbookId: home },
        edits,
        tr,
      );
      if (error) return { error };
      const saved = await personal.saveRecording(recording);
      if (saved.error) return saved;
      if (draft === mine) setDraft(null);
      return { ok: true, id: recording.id };
    },
    async move(id, book) {
      const moved = await personal.moveRecording(id, book);
      // It may be open to be changed, and Save would put it back.
      if (moved.ok && draft?.id === id)
        setDraft({ ...draft, playbookId: book });
      return moved;
    },
    remove: (id, lossId) => personal.removeRecording(id, lossId),
    list: () => personal.recordings(),
    async run(id) {
      const one = personal.recordings().find((r) => r.id === id);
      if (!one) return { error: tr("This recording is gone.") };
      const { playbookId, name } = one;
      const task = await tasks.start(
        tr("Run {name}", { name }),
        playbookId,
        starts.begin(one),
      );
      return { ok: true, taskId: task.id };
    },
    ready: (text) =>
      starts.fromWords(
        text,
        personal.recordings(),
        personal.playbooks(),
        personal.active().id,
      ),
    keeps: (taskId) => !draft && !recorder.isOn() && !!stepsOf(taskId),
    async keep(taskId) {
      mustBeFree();
      const made = stepsOf(taskId);
      if (!made)
        throw Error(tr("The steps of this task aren’t there any more."));
      setDraft(made);
      openPage();
    },
    close() {
      recorder.end("cancel");
      draft = null;
    },
    on(event, listener) {
      if (event !== "change") throw Error("Recordings has no event " + event);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

module.exports = { createRecordings };
