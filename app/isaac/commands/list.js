// The folders the user allowed and the "always allow" entries (CMD-4, CMD-6).
// The file is signed with a key that only Isaac can open. If another program
// changed it, or the key is gone, Isaac acts as if the list were empty.
// Known limit: an older list that Isaac signed itself still fits.
const {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const newer = (file) => `${file}.${randomUUID()}`;

/** createList({ folder, storage }): storage is Electron's safeStorage. */
function createList({ folder, storage }) {
  const file = path.join(folder, "commands.json");
  let last = Promise.resolve();

  const sign = (key, entries) =>
    createHmac("sha256", key).update(JSON.stringify(entries)).digest();

  async function read() {
    let saved;
    try {
      saved = JSON.parse(await fs.readFile(file, "utf8"));
      const key = Buffer.from(
        storage.decryptString(Buffer.from(saved.key, "base64")),
        "hex",
      );
      const signed = Buffer.from(saved.signature, "hex");
      const expected = sign(key, saved.entries);
      if (key.length !== 32 || signed.length !== expected.length) return [];
      return timingSafeEqual(signed, expected) ? saved.entries : [];
    } catch {
      return []; // not there, damaged, or not ours
    }
  }
  async function write(entries) {
    if (
      !storage.isEncryptionAvailable() ||
      storage.getSelectedStorageBackend?.() === "basic_text"
    )
      throw Error(
        "Isaac can’t save this safely. Unlock your computer’s key store and try again.",
      );
    const key = randomBytes(32);
    const text = JSON.stringify({
      key: storage.encryptString(key.toString("hex")).toString("base64"),
      signature: sign(key, entries).toString("hex"),
      entries,
    });
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const next = newer(file);
    try {
      await fs.writeFile(next, text, { mode: 0o600, flag: "wx" });
      await fs.rename(next, file);
    } finally {
      await fs.rm(next, { force: true });
    }
  }
  /** One change after another, so that none gets lost. */
  const change = (how) => {
    const mine = last.then(async () => write(how(await read())));
    last = mine.catch(() => {});
    return mine;
  };

  return {
    read: () => last.then(read),
    /** Replaces an entry of the same folder and kind. */
    add: (entry) =>
      change((entries) => [
        ...entries.filter(
          (e) => e.folder !== entry.folder || e.kind !== entry.kind,
        ),
        { id: randomUUID(), ...entry },
      ]),
    remove: (id) =>
      change((entries) => {
        const gone = entries.find((e) => e.id === id);
        // Without the folder, nothing in it is allowed any more.
        return entries.filter(
          (e) =>
            e.id !== id &&
            !(gone?.kind === "folder" && e.folder === gone.folder),
        );
      }),
  };
}

module.exports = { createList };
