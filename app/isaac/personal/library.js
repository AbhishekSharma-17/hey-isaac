// The playbooks on the disk. Instructions, facts and the history of runs are
// three files, so that none can spoil or erase another (MEM-2). Each recording is
// one more, encrypted, because it holds what was on the screen (SAF-9).
//   playbooks/general/   playbook.json   memory.json   runs.json   recordings/r-….json
//   playbooks/p-1a2b3c4d/  …
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { check } = require("../contracts");

const mostRuns = 500;
const day = 86_400_000;
const keepsWords = 30 * day; // the text of a request, if it is kept at all

const isId = (name) => /^(?:general|p-[0-9a-f]{8})$/.test(name);
const isRecordingId = (name) => /^r-[0-9a-f]{8}$/.test(name);
const passes = (message, value) => {
  try {
    check(message, value);
    return true;
  } catch {
    return false;
  }
};
const parts = (id) => ({
  book: `playbooks/${id}/playbook`,
  facts: `playbooks/${id}/memory`,
  runs: `playbooks/${id}/runs`,
  recordings: `playbooks/${id}/recordings`,
});
const areFacts = (v) =>
  Array.isArray(v) && v.every((fact) => passes("Fact", fact));
const areRuns = (v) =>
  Array.isArray(v) &&
  v.every(
    (r) =>
      Number.isFinite(r?.at) &&
      ["done", "failed", "stopped"].includes(r.result),
  );
const isBook = (v) => passes("Playbook", { ...v, id: "p-0", facts: [] });
const freeze = (value) => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

const general = {
  name: "General",
  instructions: "",
  usesGeneral: true,
  recordings: [],
};

/**
 * createLibrary({ files, folder, safe, now }): files is safeFiles(folder), safe is
 * lock(safeStorage). Without a key store no recording is read or saved.
 */
function createLibrary({ files, folder, safe, now = Date.now }) {
  const withoutWords = ({ request, ...run }) => run;
  const isOld = (r) => r.request !== undefined && now() - r.at > keepsWords;
  const young = (r) => (isOld(r) ? withoutWords(r) : r);
  const root = join(folder, "playbooks");
  const books = new Map(); // id -> { playbook, runs, recordings }
  const shut = new Map(); // id -> how many recordings the locked key store hides
  const written = new WeakMap(); // recording -> when, or 0 if an older Isaac wrote it

  const change = (id, more) => books.set(id, { ...books.get(id), ...more });

  /** The folder says which recordings there are, never the playbook's own file. */
  const show = (id, book, facts, recordings) =>
    freeze({ ...book, id, facts, recordings: recordings.map((r) => r.id) });
  /** A damaged one costs only itself, and its file is kept. */
  function readRecordings(id) {
    const at = parts(id).recordings;
    const inside = join(folder, at);
    const names = fs.existsSync(inside) ? fs.readdirSync(inside) : [];
    const ids = [
      ...new Set(names.map((n) => n.replace(/\.json(?:\.copy)?$/, ""))),
    ];
    const mine = ids.filter(isRecordingId);
    if (!mine.length) return [];
    try {
      safe.check();
    } catch {
      shut.set(id, mine.length);
      return [];
    }
    // What another key store closed isn't damaged. It stays where it is.
    const opened = ({ sealed }) => {
      const text = safe.open(sealed);
      return text === undefined ? null : JSON.parse(text);
    };
    const fits = (name) => (value) => {
      const one = opened(value);
      return (
        !one ||
        (one.id === name && one.playbookId === id && passes("Recording", one))
      );
    };
    return mine.flatMap((name) => {
      const value = files.read(`${at}/${name}`, fits(name));
      const one = value && opened(value);
      if (value && !one) shut.set(id, (shut.get(id) ?? 0) + 1);
      if (one) written.set(one, value.at ?? 0);
      return one ? [freeze(one)] : [];
    });
  }
  /** Isaac ended in the middle of a move, so it is in two folders. The last one counts. */
  function endMoves() {
    const last = new Map();
    const all = [...books.values()].flatMap((b) => b.recordings);
    for (const one of all.sort((a, b) => written.get(a) - written.get(b)))
      last.set(one.id, one);
    for (const [id, { recordings }] of books) {
      const mine = recordings.filter((r) => last.get(r.id) === r);
      if (mine.length === recordings.length) continue;
      setRecordings(id, mine);
      for (const old of recordings)
        if (!mine.includes(old)) tidyUp(last.get(old.id));
    }
  }
  /** Takes it out of the folders of the other playbooks. */
  function strip(id, playbookId) {
    for (const other of books.keys())
      if (other !== playbookId) files.wipe(`${parts(other).recordings}/${id}`);
  }
  /** What can’t be deleted now goes at the next start. */
  function tidyUp({ id, playbookId }) {
    try {
      strip(id, playbookId);
    } catch (error) {
      console.error("An old copy of a recording is left:", error.message);
    }
  }
  function load(id) {
    const at = parts(id);
    const book =
      files.read(at.book, isBook) ?? (id === "general" ? general : undefined);
    // Without its instructions it can't be used. Its files stay where they are.
    if (!book) return;
    const facts = files.read(at.facts, areFacts) ?? [];
    const all = files.read(at.runs, areRuns) ?? [];
    const runs = all.map(young);
    const recordings = readRecordings(id);
    const playbook = show(id, book, facts, recordings);
    books.set(id, { playbook, runs: freeze(runs), recordings });
    if (all.some(isOld))
      try {
        files.write(at.runs, runs);
      } catch {
        // A full disk. The next start tries again.
      }
  }
  const names = fs.existsSync(root) ? fs.readdirSync(root) : [];
  for (const id of [
    "general",
    ...names.filter((n) => isId(n) && n !== "general"),
  ])
    load(id);
  endMoves();
  // What was deleted when Isaac was closed in that moment.
  if (fs.existsSync(folder))
    for (const name of fs.readdirSync(folder))
      if (name.startsWith("deleted-")) erase(join(folder, name));

  function erase(path) {
    fs.rmSync(path, { recursive: true, force: true });
  }
  /** Gone in one moment, so that a crash can't leave half of it. */
  function drop(path) {
    if (!fs.existsSync(path)) return;
    const gone = join(folder, "deleted-" + randomUUID());
    fs.renameSync(path, gone);
    erase(gone);
  }

  function setFacts(id, facts) {
    const { playbook } = books.get(id);
    files.write(parts(id).facts, facts);
    change(id, { playbook: freeze({ ...playbook, facts }) });
  }
  function setRecordings(id, recordings) {
    const { playbook } = books.get(id);
    const { facts } = playbook;
    change(id, { recordings, playbook: show(id, playbook, facts, recordings) });
  }
  function setRuns(id, runs) {
    files.write(parts(id).runs, runs);
    change(id, { runs: freeze(runs) });
  }

  function writeRecording(recording) {
    const { id, playbookId } = recording;
    if (!isRecordingId(id)) throw Error("Unknown recording: " + id);
    const sealed = safe.close(JSON.stringify(recording));
    const { recordings } = books.get(playbookId);
    // Always later than what it replaces, also if the clock was set back.
    const before = [...books.values()]
      .flatMap((b) => b.recordings)
      .find((r) => r.id === id);
    const at = Math.max(now(), (written.get(before) ?? 0) + 1);
    files.write(`${parts(playbookId).recordings}/${id}`, { sealed, at });
    written.set(recording, at);
    const others = recordings.filter((r) => r.id !== id);
    setRecordings(playbookId, [...others, freeze(recording)]);
  }

  return {
    /** General first, then by name. */
    list: () =>
      [...books.values()]
        .map((b) => b.playbook)
        .sort(
          (a, b) =>
            (b.id === "general") - (a.id === "general") ||
            a.name.localeCompare(b.name),
        ),
    get: (id) => books.get(id)?.playbook,
    /** Everything but the facts. Without an id it is a new one. */
    save({ id = "p-" + randomUUID().slice(0, 8), facts, ...book }) {
      files.write(parts(id).book, { ...book, recordings: [] });
      const old = { runs: freeze([]), recordings: [], ...books.get(id) };
      const known = old.playbook?.facts ?? [];
      const playbook = show(id, book, known, old.recordings);
      books.set(id, { ...old, playbook });
      return playbook;
    },
    remember(id, text) {
      const fact = { id: randomUUID(), text, savedAt: now() };
      setFacts(id, [...books.get(id).playbook.facts, fact]);
      return fact;
    },
    forget(id, factId) {
      const { facts } = books.get(id).playbook;
      setFacts(
        id,
        facts.filter((f) => f.id !== factId),
      );
    },
    clear(id) {
      files.wipe(parts(id).facts);
      change(id, {
        playbook: freeze({ ...books.get(id).playbook, facts: [] }),
      });
    },
    remove(id) {
      for (const one of books.get(id).recordings) strip(one.id, id);
      drop(join(root, id));
      books.delete(id);
      shut.delete(id);
    },
    removeAll() {
      drop(root);
      books.clear();
      shut.clear();
      load("general");
    },
    recordings: (id) => books.get(id)?.recordings ?? [],
    isShut: () => shut.size > 0,
    hidden: (id) => shut.get(id) ?? 0,
    /** Throws if this computer can't encrypt it. */
    saveRecording: writeRecording,
    /** The new file is on the disk before the old one goes. */
    moveRecording(from, id, playbookId) {
      const { recordings } = books.get(from);
      const old = recordings.find((r) => r.id === id);
      const one = { ...old, playbookId };
      writeRecording(one);
      setRecordings(
        from,
        recordings.filter((r) => r !== old),
      );
      tidyUp(one);
    },
    removeRecording(playbookId, id) {
      strip(id);
      const left = books.get(playbookId).recordings.filter((r) => r.id !== id);
      setRecordings(playbookId, left);
    },
    runs: (id) => (books.get(id)?.runs ?? []).map(young),
    /** { at, seconds, result, usd, unknown, planCalls, recording?, request? } */
    addRun(id, run) {
      if (!books.has(id)) return;
      const runs = [...books.get(id).runs, run].slice(-mostRuns);
      setRuns(id, runs.map(young));
    },
    /** Deletes the words of all requests, not the runs. */
    forgetWords() {
      for (const [id, { runs }] of books)
        if (runs.some((r) => r.request !== undefined))
          setRuns(id, runs.map(withoutWords));
    },
  };
}

module.exports = { createLibrary };
