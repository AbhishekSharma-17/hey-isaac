// Small private files that survive a full disk and a crash.
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");

/** { read(name) -> value or undefined, write(name, value) } in one folder. */
function files(folder) {
  const at = (name) => join(folder, name + ".json");
  return {
    read(name) {
      let text;
      try {
        text = fs.readFileSync(at(name), "utf8");
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
      try {
        return JSON.parse(text);
      } catch {
        // Kept, because it may hold the only copy of a key.
        fs.renameSync(at(name), `${at(name)}.damaged-${randomUUID()}`);
      }
    },
    write(name, value) {
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      const next = `${at(name)}.${randomUUID()}`;
      try {
        fs.writeFileSync(next, JSON.stringify(value), {
          mode: 0o600,
          flag: "wx",
        });
        fs.renameSync(next, at(name));
      } finally {
        fs.rmSync(next, { force: true });
      }
    },
  };
}

module.exports = { files };
