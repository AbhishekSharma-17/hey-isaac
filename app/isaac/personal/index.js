// Playbooks and settings: what the user has told Isaac and chosen. Only the user
// changes it. app/isaac/parts.js lists what the others may call.
const { randomUUID } = require("node:crypto");
const { check } = require("../contracts");
const { lock } = require("../brains/lock");
const { bare } = require("../recordings/match");
const { safeFiles } = require("./safe-files");
const { createLibrary } = require("./library");
const { createChoices, models, plain } = require("./choices");
const { contextFor } = require("./context");
const { draftFrom, longestName } = require("./draft");
const { factIn, problemWith, warningFor } = require("./facts");
const { losses } = require("./losses");
const { over, watchRuns } = require("./runs");
const { hasKey } = require("./secrets");
const { english } = require("./texts");

const longestText = 12_000; // instructions, in characters
const draftLives = 10 * 60_000; // how long a fact waits for the click
const everything = "everything";

/**
 * The files, opened once for createPersonal() and createDesk(). cipher: Electron's
 * safeStorage, for the recordings.
 */
function openSaved({ folder, cipher, now = Date.now }) {
  const files = safeFiles(folder);
  const safe = lock(cipher);
  return { files, library: createLibrary({ files, folder, safe, now }) };
}

/**
 * createPersonal({ saved, tasks, brains, tr, now }). saved: openSaved({ folder, cipher }).
 *
 * forget() and remove() delete nothing at the first call. They answer with
 * { loss }: what will be gone, and its lossId. The second call with that lossId
 * deletes it. forget("everything") is for all of it.
 * on("change") also tells "playbooks", "active" and "draft", a finished list
 * that could become a playbook, and "erased": everything was.
 */
function createPersonal({
  saved: { files, library },
  tasks,
  brains,
  tr = english,
  now = Date.now,
}) {
  const listeners = new Set();
  const tell = (key, value) => {
    for (const listener of [...listeners])
      try {
        listener(key, value);
      } catch (error) {
        console.error("A listener failed:", error.message);
      }
  };
  const choices = createChoices(files, tell);
  const keysOf = (id) =>
    choices.get("shortcuts").filter((s) => s.playbookId === id);
  const lossOf = losses(library, tr, keysOf);

  let activeId = "general"; // after a start always General
  let running = null; // { taskId } of a run, until Isaac returns to General
  const active = () => library.get(activeId) ?? library.get("general");
  function go(id) {
    const before = active();
    activeId = id;
    if (active() !== before) tell("active", active());
  }
  const changed = () => tell("playbooks", library.list());

  function bookOf(id) {
    const book = library.get(id);
    if (!book) throw Error(tr("This playbook isn’t there any more."));
    return book;
  }
  const isUsed = (id) =>
    tasks
      .list()
      .some(
        (t) =>
          !over.includes(t.state) &&
          (id === everything || (t.playbookId ?? "general") === id),
      );

  // ---- Facts

  const drafts = new Map(); // text -> { at }: when it was proposed
  const clicks = new Set(); // used up

  /** The only way a fact begins: with the user's own “remember…” (MEM-5). */
  function propose({ text }, scope = active().id) {
    const fact = factIn(text);
    if (!fact) return null;
    const { facts } = bookOf(scope);
    const problem = problemWith(fact, facts, tr);
    for (const [text, { at }] of drafts)
      if (now() - at > draftLives) drafts.delete(text);
    // The words aren't repeated, because they may be a password.
    if (problem) return { refused: problem };
    drafts.set(fact, { at: now() });
    const warning = warningFor(fact, facts, tr);
    return { draft: fact, scope, ...(warning && { warning }) };
  }
  /** clickId: a new one for every click of the user on Save. */
  function remember(fact, clickId) {
    check("FactDraft", fact);
    const { draft, scope, refused } = fact;
    if (refused) return { error: refused };
    if (typeof clickId !== "string" || !clickId || clicks.has(clickId))
      return { error: tr("Only your click on Save saves a fact.") };
    const mine = drafts.get(draft);
    if (!mine || now() - mine.at > draftLives)
      return { error: tr("Say or type “remember…” again to save this.") };
    const { facts } = bookOf(scope);
    const problem = problemWith(draft, facts, tr);
    if (problem) return { error: problem };
    clicks.add(clickId);
    const known = facts.find(
      (f) => f.text.toLowerCase() === draft.toLowerCase(),
    );
    const saved = known ?? library.remember(scope, draft);
    drafts.delete(draft);
    changed();
    return { ok: true, fact: saved };
  }

  // ---- Deleting

  function lose({ what, where, lossId, busy, act }) {
    const loss = lossOf(what, ...where);
    if (!loss) return { error: tr("This isn’t there any more.") };
    if (busy)
      return {
        error: tr("A task is still using this. Stop the task first."),
      };
    if (lossId !== loss.lossId) return { loss };
    act();
    if (!library.get(activeId)) go("general");
    // Keys for a playbook that is gone would do nothing.
    const keys = choices.get("shortcuts");
    const left = keys.filter((s) => !s.playbookId || library.get(s.playbookId));
    if (left.length < keys.length) choices.set("shortcuts", left);
    changed();
    return { ok: true };
  }
  function forget(scope, factId, lossId) {
    if (scope === everything)
      return lose({
        what: everything,
        where: [],
        lossId,
        busy: isUsed(everything),
        act: () => {
          library.removeAll();
          tell("erased");
        },
      });
    if (factId)
      return lose({
        what: "fact",
        where: [scope, factId],
        lossId,
        act: () => library.forget(scope, factId),
      });
    return lose({
      what: "memory",
      where: [scope],
      lossId,
      act: () => library.clear(scope),
    });
  }
  // ---- Recordings. The part `recordings` makes them, and only a click saves one

  const recordings = () =>
    library.list().flatMap(({ id }) => library.recordings(id));
  /** Why this recording can't be in its playbook under its name. */
  function clash({ id, name, playbookId }) {
    bookOf(playbookId);
    const others = recordings().filter((r) => r.id !== id);
    // One name means one thing, or “run Invoices” could be two.
    const isTaken = [...others, ...library.list()].some(
      (one) =>
        one.name.toLowerCase() === name.toLowerCase() ||
        // Two of one playbook can't be told apart when a name is spoken.
        (one.playbookId === playbookId && bare(one.name) === bare(name)),
    );
    if (isTaken)
      return {
        error: tr("There is already a playbook or a recording with this name."),
      };
  }
  function saveRecording(recording) {
    const problem = clash(check("Recording", recording));
    if (problem) return problem;
    library.saveRecording(recording);
    changed();
    return { ok: true };
  }
  function moveRecording(id, playbookId) {
    const one = recordings().find((r) => r.id === id);
    if (!one) return { error: tr("This recording is gone.") };
    if (one.playbookId === playbookId) return { ok: true };
    const problem = clash({ ...one, playbookId });
    if (problem) return problem;
    library.moveRecording(one.playbookId, id, playbookId);
    changed();
    return { ok: true };
  }
  function removeRecording(id, lossId) {
    const { playbookId } = recordings().find((r) => r.id === id) ?? {};
    return lose({
      what: "recording",
      where: [playbookId, id],
      lossId,
      act: () => library.removeRecording(playbookId, id),
    });
  }

  function remove(id, lossId) {
    if (id === "general")
      return {
        error: tr("General is always there. You can clear its memory."),
      };
    return lose({
      what: "playbook",
      where: [id],
      lossId,
      // Its rules, such as the allowed apps, must hold until the task ends.
      busy: isUsed(id),
      act: () => library.remove(id),
    });
  }

  // ---- Playbooks

  function problemOf(book) {
    const { id, name, instructions } = book;
    const isGeneral = id === "general";
    const same = (b) =>
      b.id !== id && b.name.toLowerCase() === name.toLowerCase();
    if (name.length > longestName || /[\n\r]/.test(name))
      return tr("A name can have {n} characters at most, on one line.", {
        n: longestName,
      });
    if ([...library.list(), ...recordings()].some(same))
      return tr("There is already a playbook or a recording with this name.");
    if (instructions.length > longestText)
      return tr("Instructions can have {n} characters at most.", {
        n: longestText.toLocaleString("en"),
      });
    if (hasKey(instructions))
      return tr(
        "There is a key or a card number in the instructions. Take it out, because they are sent to the AI.",
      );
    if (isGeneral && (book.models || book.apps))
      return tr("General uses the models in Settings and every app.");
    if (book.models && !models("decide", "fast", "deep")(book.models))
      return tr("This choice of models can’t be used.");
  }
  /** id "new" makes a new one. Its facts are never taken from here (MEM-5). */
  function save(given) {
    check("Playbook", given);
    const isGeneral = given.id === "general";
    const book = {
      ...given,
      name: isGeneral ? "General" : given.name.trim(),
      ...(isGeneral && { usesGeneral: true }),
    };
    if (given.id !== "new" && !library.get(given.id))
      return { error: tr("This playbook isn’t there any more.") };
    const problem = problemOf(book);
    if (problem) return { error: problem };
    const { id, ...content } = book;
    const playbook = library.save(id === "new" ? content : book);
    changed();
    if (id === activeId) tell("active", playbook);
    return { ok: true, playbook };
  }

  function open(id) {
    const book = bookOf(id);
    running = null;
    go(id);
    return book;
  }
  /** words: what the user said, such as “run Invoices for March”. */
  async function run(id, words) {
    const { name, instructions } = bookOf(id);
    if (!instructions.trim())
      return {
        error: tr("Write down first what “{name}” should do.", { name }),
      };
    const mine = { taskId: null };
    running = mine;
    go(id);
    const request = words ?? tr("Run the playbook “{name}”.", { name });
    const task = await tasks.start(request, id).catch((error) => {
      console.error("A playbook didn’t start:", error.message);
      return null;
    });
    mine.taskId = task?.id ?? null;
    if (!task || over.includes(task.state)) goBack(mine);
    return task
      ? { ok: true, taskId: task.id }
      : { error: tr("“{name}” didn’t start. Try again.", { name }) };
  }
  /** To General, unless the user opened something else meanwhile. */
  function goBack(mine) {
    if (running !== mine) return;
    running = null;
    go("general");
  }

  const offered = new Set(); // tasks whose list was offered already
  tasks.on("change", (list) => {
    const mine = running;
    const task = mine?.taskId && list.find((t) => t.id === mine.taskId);
    if (mine?.taskId && (!task || over.includes(task.state))) goBack(mine);
    for (const id of offered)
      if (!list.some((t) => t.id === id)) offered.delete(id);
    for (const t of list) {
      if (offered.has(t.id)) continue;
      const draft = draftFrom(t);
      if (!draft) continue;
      offered.add(t.id);
      tell("draft", draft);
    }
  });
  watchRuns({
    tasks,
    brains,
    now,
    keepsWords: () => choices.get("keepRequests"),
    note(id, one) {
      library.addRun(id, one);
      tell("runs", id);
    },
  });

  function set(key, value) {
    const done = choices.set(key, value);
    if (done.ok && key === "keepRequests" && value === false)
      try {
        library.forgetWords();
      } catch (error) {
        return { error: plain(error) };
      }
    return done.error ? { error: tr(done.error) } : done;
  }
  /** A full disk is an answer in plain words, not an error with a path in it. */
  const safely =
    (act) =>
    async (...args) => {
      try {
        return act(...args);
      } catch (error) {
        if (error.code === "contract") throw error;
        return { error: tr(plain(error)) };
      }
    };

  return {
    context: async (role, playbookId, task) => {
      const book = library.get(playbookId ?? activeId) ?? active();
      const general = book.usesGeneral ? library.get("general") : null;
      return contextFor(role, book, general, task);
    },
    playbooks: () => library.list(),
    active,
    open: async (id) => open(id),
    run,
    save: safely(save),
    remove: safely(remove),
    recordings,
    saveRecording: safely(saveRecording),
    moveRecording: safely(moveRecording),
    removeRecording: safely(removeRecording),
    propose: async (final, scope) => propose(final, scope),
    remember: safely(remember),
    forget: safely(forget),
    get: (key) => choices.get(key),
    set: async (key, value) => set(key, value),
    on(event, listener) {
      if (event !== "change") throw Error("Unknown event: " + event);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

module.exports = { createPersonal, openSaved, longestText };
