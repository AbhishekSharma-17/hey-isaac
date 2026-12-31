// The installed apps, from the menu files that every Linux desktop has.
const { homedir } = require("node:os");
const { join, relative, basename } = require("node:path");
const { readdir, readFile } = require("node:fs/promises");

const lasts = 30_000;

/** Where apps belong, the user's own first. */
const folders = (env) =>
  [
    env.XDG_DATA_HOME || join(homedir(), ".local/share"),
    ...(env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
    "/var/lib/flatpak/exports/share",
    join(homedir(), ".local/share/flatpak/exports/share"),
    "/var/lib/snapd/desktop",
  ]
    .filter((folder) => folder.startsWith("/"))
    .map((folder) => join(folder, "applications"));

/** Exec=… as a list, or null if it can't be read. No shell ever sees it. */
function commandOf(line) {
  const parts = [];
  let part = null;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      quoted = !quoted;
      part ??= "";
    } else if (c === "\\" && quoted) part += line[++i] ?? "";
    else if (/\s/.test(c) && !quoted) {
      if (part != null) parts.push(part);
      part = null;
    } else part = (part ?? "") + c;
  }
  if (quoted) return null;
  if (part != null) parts.push(part);
  return parts.length ? parts : null;
}

/** The values of [Desktop Entry]. */
function parseEntry(text, language = "") {
  const found = {};
  let isMain = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) isMain = line.trim() === "[Desktop Entry]";
    const at = line.indexOf("=");
    if (!isMain || at < 1 || line[0] === "#") continue;
    found[line.slice(0, at).trim()] = line
      .slice(at + 1)
      .trim()
      .replace(
        /\\([snt\\])/g,
        (_, c) => ({ s: " ", n: "\n", t: "\t" })[c] ?? c,
      );
  }
  if (found.Type !== "Application" || !found.Name || !found.Exec) return null;
  return {
    name: found[`Name[${language}]`] ?? found.Name,
    english: found.Name,
    command: commandOf(found.Exec),
    group: found.StartupWMClass ?? "",
    isHidden: found.NoDisplay === "true" || found.Hidden === "true",
    inTerminal: found.Terminal === "true",
  };
}

// The program behind “env X=1 /usr/bin/thing” or “flatpak run org.thing”.
const program = (command) =>
  basename(
    command?.find((p, i) => !p.includes("=") && (i || p !== "env")) ?? "",
  );

function createEntries({ env = process.env } = {}) {
  let known = null; // { at, list }
  async function read() {
    const language = /^[a-z]+/i.exec(env.LANGUAGE || env.LANG || "")?.[0];
    const found = new Map();
    for (const folder of folders(env)) {
      const files = await readdir(folder, { recursive: true }).catch(() => []);
      for (const file of files) {
        if (!file.endsWith(".desktop")) continue;
        const path = join(folder, file);
        const id = relative(folder, path)
          .replaceAll("/", "-")
          .slice(0, -".desktop".length);
        if (found.has(id)) continue; // the user's own one counts
        const text = await readFile(path, "utf8").catch(() => "");
        const entry = parseEntry(text, language);
        found.set(id, entry && { id, path, ...entry });
      }
    }
    return [...found.values()].filter(Boolean);
  }
  async function list() {
    if (!known || Date.now() - known.at > lasts)
      known = { at: Date.now(), list: await read() };
    return known.list;
  }
  /** The entry of a running program, by what its window and its file are called. */
  async function of({ group = "", instance = "", file = "" }) {
    const same = (a, b) => !!a && a.toLowerCase() === b.toLowerCase();
    const all = await list();
    const last = (id) => id.split(".").at(-1);
    return (
      all.find((e) => same(e.group, group) || same(e.group, instance)) ??
      all.find((e) => same(e.id, group) || same(e.id, instance)) ??
      all.find((e) => same(last(e.id), group)) ??
      all.find((e) => !e.inTerminal && same(program(e.command), file)) ??
      null
    );
  }
  return { list, of };
}

module.exports = { commandOf, createEntries, parseEntry };
