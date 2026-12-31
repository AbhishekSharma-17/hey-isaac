// What will be gone, in words, before anything is deleted (MEM-7). The answer
// carries a number for exactly this content. Deleting needs that number, so
// nobody can delete more than the user has read.
const { createHash } = require("node:crypto");
const { count } = require("./texts");

/** keysOf(playbookId): the user's shortcuts for it. */
function losses(library, tr, keysOf) {
  const runs = (id) => {
    const n = library.runs(id).length;
    return n
      ? [count(tr, n, "The history of {n} run", "The history of {n} runs")]
      : [];
  };
  const recordingLines = (id) => {
    const n = library.hidden(id);
    return [
      ...library
        .recordings(id)
        .map(({ name }) => tr("The recording “{name}”", { name })),
      ...(n
        ? [
            count(
              tr,
              n,
              "{n} recording that can’t be read now, because the system’s key store is locked",
              "{n} recordings that can’t be read now, because the system’s key store is locked",
            ),
          ]
        : []),
    ];
  };
  const factLines = ({ facts }) =>
    facts.map((f) => tr("Fact: {text}", { text: f.text }));

  const kinds = {
    fact(scope, factId) {
      const fact = library.get(scope)?.facts.find((f) => f.id === factId);
      return (
        fact && {
          title: tr("Forget this fact?"),
          lines: [fact.text],
          keeps: [],
          content: fact,
        }
      );
    },
    memory(scope) {
      const book = library.get(scope);
      if (!book) return;
      const isGeneral = scope === "general";
      return {
        title: isGeneral
          ? tr("Clear General memory?")
          : tr("Clear the memory of “{name}”?", { name: book.name }),
        lines: book.facts.map((f) => f.text),
        keeps: [
          isGeneral
            ? tr("Your instructions, and all playbooks with their own facts")
            : tr("The playbook, its instructions and General memory"),
        ],
        content: book.facts,
      };
    },
    recording(scope, id) {
      const one = library.recordings(scope).find((r) => r.id === id);
      if (!one) return;
      const { name, steps } = one;
      return {
        title: tr("Delete the recording “{name}”?", { name }),
        lines: steps.map((s, i) => `${i + 1}. ${s.label}`),
        keeps: [tr("Your playbooks and the other recordings")],
        content: one,
      };
    },
    playbook(id) {
      const book = library.get(id);
      if (!book) return;
      return {
        title: tr("Delete the playbook “{name}”?", { name: book.name }),
        lines: [
          ...(book.instructions.trim() ? [tr("Its instructions")] : []),
          ...factLines(book),
          ...recordingLines(id),
          ...runs(id),
          ...(book.models ? [tr("Its own choice of AI models")] : []),
          ...(book.apps ? [tr("Its list of allowed apps")] : []),
          ...(keysOf(id).length ? [tr("Its shortcut")] : []),
        ],
        keeps: [tr("General and your other playbooks")],
        content: [
          book,
          library.recordings(id),
          library.hidden(id),
          library.runs(id),
        ],
      };
    },
    everything() {
      const [general, ...others] = library.list();
      const all = (b) =>
        tr("The playbook “{name}” with its instructions, {facts} and {runs}", {
          name: b.name,
          facts: count(tr, b.facts.length, "{n} fact", "{n} facts"),
          runs: count(tr, library.runs(b.id).length, "{n} run", "{n} runs"),
        });
      return {
        title: tr("Erase all playbooks and memory?"),
        lines: [
          ...others.flatMap((b) => [all(b), ...recordingLines(b.id)]),
          ...(general.instructions.trim()
            ? [tr("Your instructions for everything")]
            : []),
          ...factLines(general),
          ...recordingLines("general"),
          ...runs("general"),
        ],
        keeps: [tr("Your settings, connected AI services and costs")],
        content: [general, ...others].map((b) => [
          b,
          library.recordings(b.id),
          library.hidden(b.id),
          library.runs(b.id),
        ]),
      };
    },
  };

  /** -> { title, lines, keeps, notes, lossId }, or undefined if it isn't there. */
  return (what, ...where) => {
    const { content, ...loss } = kinds[what](...where) ?? {};
    if (!content) return;
    return {
      ...loss,
      notes: [
        tr("This can’t be undone."),
        tr(
          "What an AI company has already received is not deleted there. Backups of this computer may still hold it too.",
        ),
      ],
      // A new run in between doesn't matter to a cleared memory, a new fact does.
      lossId: createHash("sha256")
        .update(JSON.stringify([what, where, content]))
        .digest("hex"),
    };
  };
}

module.exports = { losses };
