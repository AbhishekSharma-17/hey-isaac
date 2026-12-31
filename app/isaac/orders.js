// Words that Isaac understands without a task: the names of recordings and
// playbooks, and “remember…”. Tasks asks here first. Everything else is a task.
const { randomUUID } = require("node:crypto");
const { said } = require("./personal/said");

/** createOrders({ personal, recordings, tasks, show, tr }) -> { obey(final), open(playbookId), progress(line), note(text) } */
function createOrders({ personal, recordings, tasks, show, tr }) {
  /** One sentence of Isaac's own in the bar. */
  function note(text, taskId) {
    const id = randomUUID();
    show.start(id, taskId);
    show.append(id, text);
    show.end(id);
    return id;
  }
  const lines = new Map(); // taskId -> the last line of its program
  /** What a program does, or that it didn't stop: always the newest line (CMD-13). */
  function progress({ taskId, text }) {
    if (lines.has(taskId)) show.clear(lines.get(taskId));
    lines.set(taskId, note(text, taskId));
  }

  /** Only the user's click on Save saves a fact (MEM-5). */
  function offerToSave(draft) {
    if (draft.refused) return note(draft.refused);
    const text = [draft.draft, draft.warning].filter(Boolean).join("\n");
    show.choose({ text, choices: ["save", "ignore"] }, async (choice) => {
      if (choice !== "save") return;
      const { error } = await personal.remember(draft, randomUUID());
      note(error ?? tr("Saved."));
    });
  }

  async function open(id) {
    const { name } = await personal.open(id);
    note(tr("You are in “{name}” now.", { name }));
  }

  return {
    note,
    open,
    progress,
    /** False if these words are nothing of the kind. */
    async obey(final) {
      if (recordings.state().isOn) {
        note(tr("Finish the recording first."));
        return true;
      }
      const ready = await recordings.ready(final.text);
      if (ready?.refused) {
        note(ready.refused);
        return true;
      }
      if (ready) {
        await tasks.start(final.text, ready.playbookId, ready);
        return true;
      }
      const order = said(final.text, personal.playbooks());
      if (order?.what === "run") {
        const { error } = await personal.run(order.id, final.text);
        if (error) note(error);
      } else if (order) await open(order.id);
      if (order) return true;
      const draft = await personal.propose(final);
      if (draft) offerToSave(draft);
      return !!draft;
    },
  };
}

module.exports = { createOrders };
