// Where programs and folders really are, with every link followed.
const { realpathSync } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");

const gone = (error) => {
  if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
  throw error;
};
const largest = 1_000_000;
/**
 * The real disk. null: it isn't there. Any other trouble is thrown, also a file
 * that never ends, such as a pipe.
 */
const disk = {
  real: (file) => fs.realpath(file).catch(gone),
  /** At once, for the last moment: no link leads this path somewhere else. */
  isReal(file) {
    try {
      return realpathSync.native(file) === file;
    } catch {
      return false;
    }
  },
  async read(file) {
    const stat = await fs.stat(file).catch(gone);
    if (!stat) return null;
    if (!stat.isFile() || stat.size > largest) throw Error("Not a small file");
    return fs.readFile(file, "utf8").catch(gone);
  },
  bytes: (file) => fs.readFile(file).catch(gone),
  isOurs: async (file) => (await fs.stat(file)).uid === process.getuid(),
  list: (folder) => fs.readdir(folder).catch(gone),
  /** Whether a link stands anywhere below. A part it can't open is an error. */
  hasLinks: async (folder) =>
    (await fs.readdir(folder, { recursive: true, withFileTypes: true })).some(
      (entry) => entry.isSymbolicLink(),
    ),
  kind: (file) =>
    fs
      .stat(file)
      .then((s) => (s.isDirectory() ? "folder" : s.isFile() ? "file" : "other"))
      .catch(gone),
};

const inside = (child, parent) =>
  child === parent || child.startsWith(parent.replace(/\/$/, "") + "/");

/** `a/../b`: with a link at `a`, this leads somewhere else than it says. */
const turnsBack = (file) => {
  const parts = file.split("/");
  const first = parts.findIndex((p) => !["", ".", ".."].includes(p));
  return first >= 0 && parts.includes("..", first);
};

// The system's own programs. Nobody without administrator rights changes them.
const systemDirs = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const packageDirs = ["/opt/homebrew/bin", "/usr/local/bin", "/snap/bin"];

/** createPlaces({ home, disk }) */
function createPlaces({ home, disk }) {
  async function ownDirs() {
    const nvm = path.join(home, ".nvm/versions/node");
    const newest = ((await disk.list(nvm)) ?? [])
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .at(-1);
    return [
      ".local/bin",
      ".npm-global/bin",
      ".volta/bin",
      ".bun/bin",
      ".docker/bin",
      ".cargo/bin",
      ".claude/local",
    ]
      .map((dir) => path.join(home, dir))
      .concat(newest ? path.join(nvm, newest, "bin") : []);
  }
  /** The order is fixed, so no folder can put its own program in front. */
  const dirs = async () => [
    ...packageDirs,
    ...systemDirs,
    ...(await ownDirs()),
  ];

  /** The real path, also of something that isn't there yet. */
  async function actual(file) {
    let rest = [];
    for (let at = path.resolve(file); ; at = path.dirname(at)) {
      const real = await disk.real(at);
      if (real) return path.join(real, ...rest);
      if (at === path.dirname(at)) return path.resolve(file);
      rest = [path.basename(at), ...rest];
    }
  }

  return {
    disk,
    home,
    actual,
    dirs,
    /** { path, real } of a program by its name or full path, or null. */
    async find(program, from) {
      const candidates = program.includes("/")
        ? [program]
        : (from ?? (await dirs())).map((dir) => path.join(dir, program));
      for (const file of candidates) {
        if (!path.isAbsolute(file)) return null;
        const real = await disk.real(file);
        if (real && (await disk.kind(real)) === "file")
          return { path: file, real };
      }
      return null;
    },
  };
}

module.exports = { createPlaces, disk, inside, systemDirs, turnsBack };
