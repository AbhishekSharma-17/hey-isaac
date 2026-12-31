// A small encrypted note about unfinished work (CTL-15, SAF-9). It is on the
// disk before a step that can't be taken back, and gone when no task is left.
const fs = require("node:fs/promises");
const { check } = require("../contracts");

/** The file. `cipher` is Electron's safeStorage. */
function createStore({ file, cipher }) {
  const draft = file + ".new";
  return {
    async read() {
      let sealed;
      try {
        sealed = await fs.readFile(file);
      } catch (error) {
        if (error.code === "ENOENT") return [];
        throw error;
      }
      return JSON.parse(cipher.decryptString(sealed));
    },
    async write(notes) {
      if (!cipher.isEncryptionAvailable())
        throw Error("This computer can’t encrypt the note.");
      const out = await fs.open(draft, "w", 0o600);
      try {
        await out.writeFile(cipher.encryptString(JSON.stringify(notes)));
        await out.sync();
      } finally {
        await out.close();
      }
      await fs.rename(draft, file);
    },
    async clear() {
      await fs.rm(draft, { force: true });
      await fs.rm(file, { force: true });
    },
  };
}

/** Writes one after the other. notes() says what is true at that moment. */
function createNotes(store, notes) {
  let last = null;
  // The old note is read before anything can write over it. { notes, isPart }: one
  // task that can't be read doesn't hide what another may have done.
  const old = (async () => {
    const all = (await store.read()) ?? [];
    const notes = all.flatMap((note) => {
      try {
        check("CrashNote", note);
      } catch (error) {
        console.error("A part of the crash note can’t be read:", error.message);
        return [];
      }
      const { unsure, aboutTo } = note;
      return {
        ...note,
        unsure: [...new Set([...unsure, aboutTo])].filter(Boolean),
      };
    });
    return { notes, isPart: notes.length < all.length };
  })();
  let line = old.catch(() => {});
  let next = null;
  return {
    old,
    /** Done once a note with everything that is true now is on the disk. */
    save() {
      next ??= line.then(async () => {
        next = null;
        const now = notes();
        const text = JSON.stringify(now, (key, v) =>
          key === "at" ? undefined : v,
        );
        if (text === last) return;
        last = null;
        await (now.length ? store.write(now) : store.clear());
        last = text;
      });
      line = next.catch(() => {});
      return next;
    },
  };
}

module.exports = { createStore, createNotes };
