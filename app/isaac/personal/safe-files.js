// Small private files that never lose what the user saved. Each is written
// completely before it takes the place of the old one, and has a copy beside it.
// A damaged file is kept under another name and never written over.
const fs = require("node:fs");
const { basename, dirname, join } = require("node:path");
const { randomUUID } = require("node:crypto");

/** Written to the disk under another name first, so a crash leaves the old one. */
function put(path, text) {
  fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const next = `${path}.new-${randomUUID()}`;
  try {
    const file = fs.openSync(next, "wx", 0o600);
    try {
      fs.writeFileSync(file, text);
      fs.fsyncSync(file);
    } finally {
      fs.closeSync(file);
    }
    fs.renameSync(next, path);
  } finally {
    fs.rmSync(next, { force: true });
  }
}

/**
 * safeFiles(folder) -> { read, write, wipe, problems }. Names may contain folders.
 * problems: what couldn't be read, as { name, restored, kept }, for Settings.
 */
function safeFiles(folder) {
  const problems = [];
  const locked = new Set(); // files that can neither be read nor moved
  const pathOf = (name) => join(folder, name + ".json");
  const copyOf = (name) => pathOf(name) + ".copy";

  function open(path, fits) {
    let text;
    try {
      text = fs.readFileSync(path, "utf8");
      const value = JSON.parse(text);
      if (fits(value)) return { text, value };
    } catch (error) {
      if (error.code === "ENOENT") return {};
    }
    const kept = `${path}.damaged-${randomUUID()}`;
    try {
      fs.renameSync(path, kept);
      return { kept };
    } catch {
      return { kept: path, locked: true };
    }
  }

  return {
    problems,
    /** The value, or undefined if there is none that can be read. */
    read(name, fits = () => true) {
      const main = open(pathOf(name), fits);
      const copy = open(copyOf(name), fits);
      const good = main.text ? main : copy;
      if (main.locked) locked.add(name);
      if (main.kept || (copy.kept && !main.text))
        problems.push({
          name,
          restored: Boolean(good.text),
          kept: main.kept ?? copy.kept,
        });
      if (!good.text) return undefined;
      try {
        if (!main.text && !main.locked) put(pathOf(name), good.text);
        if (copy.text !== good.text && !copy.locked)
          put(copyOf(name), good.text);
      } catch {
        // A full disk. The value itself was read, and the next change tries again.
      }
      return good.value;
    },
    /** Throws if it isn't on the disk afterwards. */
    write(name, value) {
      if (locked.has(name))
        throw Error(
          "Isaac can’t read the file where this is kept, so it doesn’t write over it.",
        );
      const text = JSON.stringify(value);
      put(pathOf(name), text);
      try {
        put(copyOf(name), text);
      } catch {
        // An old copy could bring back something the user deleted.
        fs.rmSync(copyOf(name), { force: true });
      }
    },
    /** Deletes a file with its copy and everything that was kept of it. */
    wipe(name) {
      const path = pathOf(name);
      const all = fs.existsSync(dirname(path))
        ? fs.readdirSync(dirname(path))
        : [];
      const mine = all.filter((f) => f.startsWith(basename(path) + "."));
      for (const file of [...mine, basename(path)])
        fs.rmSync(join(dirname(path), file), { force: true });
      locked.delete(name);
    },
  };
}

module.exports = { safeFiles };
