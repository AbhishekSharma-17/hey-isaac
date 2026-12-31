// Finding and opening files, and addresses in the browser.
const { existsSync } = require("node:fs");
const { open: openFile, readdir, stat } = require("node:fs/promises");
const { homedir } = require("node:os");
const { basename, dirname, extname, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { openBus } = require("./dbus");
const { fault } = require("./x11");

const kinds = {
  pdf: "pdf",
  picture: "png jpg jpeg gif webp avif heic svg bmp tif tiff",
  film: "mp4 mkv mov webm avi m4v",
  sound: "mp3 ogg oga opus flac wav m4a aac",
  text: "txt md rst tex odt doc docx rtf log csv json xml html",
  presentation: "odp ppt pptx key",
  spreadsheet: "ods xls xlsx csv",
  archive: "zip tar gz tgz xz zst bz2 7z rar",
};
// Opening one of these runs or installs something.
const programs = new Set(
  "desktop appimage sh bash zsh fish csh ksh run bin out py pl rb js jar deb rpm flatpakref flatpakrepo snap exe msi bat cmd com scr ps1 vbs service".split(
    " ",
  ),
);
const skipped = new Set(["node_modules", "__pycache__", "snap"]);
const plain = (text) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const endOf = (path) => extname(path).slice(1).toLowerCase();

/** Whether opening this file could run something. */
async function isProgram(path) {
  if (programs.has(endOf(path))) return true;
  const file = await openFile(path, "r");
  try {
    const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0);
    const start = buffer.toString("latin1");
    return start === "\x7fELF" || start.startsWith("#!");
  } finally {
    await file.close();
  }
}

function createFiles({ apps, env = process.env, connect = openBus }) {
  /** By name. The newest come first. */
  async function find(
    call,
    words = "",
    { folder = homedir(), kind, max = 20 } = {},
  ) {
    const parts = plain(words).split(/\s+/).filter(Boolean).slice(0, 12);
    if ((!parts.length && !kind) || words.length > 300)
      throw fault("bad_request", "'words' must be 1 to 300 characters");
    if (kind && kind !== "folder" && !Object.hasOwn(kinds, kind))
      throw fault("bad_request", `unknown kind '${kind}'`);
    if (!(await stat(folder).catch(() => null))?.isDirectory())
      throw fault("not_found", "the folder is not there");
    const ends = new Set(kinds[kind]?.split(" "));
    const fits = (entry) => {
      const isFolder = entry.isDirectory();
      if (
        kind &&
        (kind === "folder"
          ? !isFolder
          : isFolder || !ends.has(endOf(entry.name)))
      )
        return false;
      const name = plain(entry.name);
      return parts.every((part) => name.includes(part));
    };
    const hits = [];
    let level = [folder];
    while (level.length && hits.length < 3000 && call.left() > 800) {
      const next = [];
      // A few folders at once, the near ones first.
      for (let i = 0; i < level.length && call.left() > 800; i += 32)
        await Promise.all(
          level.slice(i, i + 32).map(async (from) => {
            const all = await readdir(from, { withFileTypes: true }).catch(
              () => [],
            );
            for (const entry of all) {
              if (entry.name.startsWith(".") || skipped.has(entry.name))
                continue;
              const path = join(from, entry.name);
              if (entry.isDirectory()) next.push(path);
              if (fits(entry)) hits.push(path);
            }
          }),
        );
      level = next;
    }
    const about = await Promise.all(
      hits.map(async (path) => {
        const seen = await stat(path).catch(() => null);
        if (!seen) return null;
        const type = seen.isDirectory()
          ? "folder"
          : (Object.keys(kinds).find((k) =>
              kinds[k].split(" ").includes(endOf(path)),
            ) ?? "document");
        return {
          path,
          name: basename(path),
          kind: type,
          changed: Math.round(seen.mtimeMs),
        };
      }),
    );
    return about
      .filter(Boolean)
      .sort((a, b) => b.changed - a.changed)
      .slice(0, max);
  }

  /** The program with which this desktop opens things. */
  function opener() {
    const at = (name) =>
      (env.PATH ?? "/usr/bin")
        .split(":")
        .map((folder) => join(folder, name))
        .find((path) => existsSync(path));
    const gio = !at("xdg-open") && at("gio");
    if (gio) return [gio, "open", "%u"];
    if (at("xdg-open")) return [at("xdg-open"), "%u"];
    throw fault("not_available", "xdg-open is missing, it opens files here");
  }
  const byDefault = (call, target) =>
    apps.launch({ name: "", command: opener() }, call, [target]);
  async function open(call, path, { app } = {}) {
    if (typeof path !== "string" || !path.startsWith("/"))
      throw fault("bad_request", "'path' must be a full path");
    const seen = await stat(path).catch(() => null);
    if (!seen) throw fault("not_found", "the file is not there");
    if (!seen.isDirectory() && (await isProgram(path)))
      throw fault("refused", "this file starts a program");
    if (app) return apps.launch(await apps.find(app), call, [path]);
    return byDefault(call, path);
  }
  async function show(call, path) {
    if (typeof path !== "string" || !(await stat(path).catch(() => null)))
      throw fault("not_found", "the file is not there");
    const name = "org.freedesktop.FileManager1";
    const address = env.DBUS_SESSION_BUS_ADDRESS;
    try {
      const bus = await connect(address);
      try {
        const [known] = await bus.ask("ListActivatableNames");
        const [has] = await bus.ask("NameHasOwner", "s", [name]);
        if (!has && !known.includes(name)) throw fault("not_found", "");
        call.mayAct();
        call.sent = true;
        const uri = pathToFileURL(path).href;
        const at = [name, "/org/freedesktop/FileManager1", name];
        await bus.call(...at, "ShowItems", "ass", [[uri], ""], 5000);
        return { status: "done", via: "system" };
      } finally {
        bus.close();
      }
    } catch (error) {
      // It may still show it, and then a second window would be too much.
      const isRefused =
        /\.(?:ServiceUnknown|Unknown(?:Interface|Method|Object))$/.test(
          error.code,
        );
      if (error.code === "stopped" || (call.sent && !isRefused)) throw error;
      call.sent = false;
      // No file manager that can mark a file. Its folder is the next best thing.
      return byDefault(call, dirname(path));
    }
  }
  async function openAddress(call, url, { app } = {}) {
    const address = URL.canParse(url) ? new URL(url) : null;
    if (!["http:", "https:"].includes(address?.protocol))
      throw fault("refused", "only web addresses can be opened");
    if (app) return apps.launch(await apps.find(app), call, [address.href]);
    return byDefault(call, address.href);
  }
  return { find, open, openAddress, show };
}

module.exports = { createFiles, isProgram };
