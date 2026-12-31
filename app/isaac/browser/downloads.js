// Files that a page wants to give. Each one waits, half outside, until the gate's
// question is answered. Then it goes to the user's Downloads folder, never over
// another file, and nobody opens it.
const { execFile } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");

/** A name that is only a name, and that reads as what it is. */
function plainName(name) {
  const plain = path
    .basename(String(name).replaceAll("\\", "/"))
    .replace(/[\p{Cc}\p{Cf}/:]/gu, "")
    .replace(/^[.\s]+/, "")
    .slice(-150)
    .trim();
  return plain || "download";
}
const sizeOf = (bytes) =>
  bytes >= 1e6
    ? `${(bytes / 1e6).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1000))} KB`;

/**
 * What every browser on a Mac writes on a file from the internet. Only with it
 * macOS checks a program before it opens. A copy loses it, so it comes last.
 */
async function mark(file) {
  if (process.platform !== "darwin") return;
  const now = Math.floor(Date.now() / 1000).toString(16);
  await promisify(execFile)(
    "/usr/bin/xattr",
    ["-w", "com.apple.quarantine", `0081;${now};Isaac;`, file],
    { timeout: 5000 },
  ).catch((error) => {
    fs.rmSync(file); // rather no file than one that looks harmless
    throw error;
  });
}

/** Copies without ever replacing a file. Answers with the name it got. */
function place(from, folder, name, copy = fs.copyFileSync) {
  const { name: start, ext } = path.parse(name);
  for (let n = 1; n < 1000; n++) {
    const free = n === 1 ? name : `${start} (${n})${ext}`;
    try {
      copy(from, path.join(folder, free), fs.constants.COPYFILE_EXCL);
      return free;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  throw Error("no free name");
}

/**
 * downloadsTo: the user's folder. tabOf(contents) -> the tab, or undefined.
 * onFile({ id, name, size?, address }): somebody must answer with save or drop.
 * stall: after so long without anything new, a download has failed.
 */
function createDownloads({ temp, downloadsTo, tabOf, onFile, stall = 60_000 }) {
  const waiting = new Map(); // id -> { item, folder, file, name, isOneOfSeveral }
  let count = 0;

  // Electron 45 crashes if one of these is cleared away while the browser is open.
  const items = [];

  function begin(event, item, contents) {
    items.push(item);
    const tab = tabOf(contents);
    const isWanted = tab?.asksFor(item.getURLChain()[0] ?? item.getURL());
    // One question at a time, or a page could cover the user with them.
    if (!isWanted || waiting.size) {
      if (isWanted) [...waiting.values()][0].isOneOfSeveral = true;
      return event.preventDefault();
    }
    count++;
    const id = randomUUID();
    const folder = fs.mkdtempSync(path.join(temp, "isaac-"));
    const file = path.join(folder, "file");
    item.setSavePath(file);
    item.pause();
    const name = plainName(item.getFilename());
    const from = item.getURLChain().at(-1) ?? item.getURL();
    const bytes = item.getTotalBytes();
    waiting.set(id, { item, folder, file, name });
    onFile({
      id,
      name,
      ...(bytes > 0 && { size: sizeOf(bytes) }),
      // What a page made itself has no address of its own.
      address: /^https:/.test(from) ? from : tab.url(),
    });
  }

  const forget = (id) => {
    const { folder } = waiting.get(id);
    waiting.delete(id);
    fs.rmSync(folder, { recursive: true, force: true });
  };
  function drop(id) {
    if (!waiting.has(id)) return;
    waiting.get(id).item.cancel();
    forget(id);
  }
  /** Loads the rest. Answers with the name of the file in Downloads. */
  async function save(id, isOver = () => false) {
    const download = waiting.get(id);
    if (!download) throw Object.assign(Error("gone"), { code: "stale" });
    const { item, file, name } = download;
    let timer;
    try {
      const { promise, resolve } = Promise.withResolvers();
      if (item.getState() !== "progressing") resolve(item.getState());
      item.once("done", (_event, state) => resolve(state));
      item.resume();
      let last = { at: Date.now(), bytes: 0 };
      timer = setInterval(() => {
        const bytes = item.getReceivedBytes();
        if (bytes !== last.bytes) last = { at: Date.now(), bytes };
        if (!isOver() && Date.now() - last.at < stall) return;
        item.cancel();
        resolve("cancelled");
      }, 50);
      if ((await promise) !== "completed")
        throw Object.assign(Error("The download broke off."), {
          code: "failed",
        });
      const { isOneOfSeveral = false } = download;
      const placed = place(file, downloadsTo, name);
      await mark(path.join(downloadsTo, placed));
      return { name: placed, isOneOfSeveral };
    } finally {
      clearInterval(timer);
      if (waiting.has(id)) forget(id);
    }
  }
  return {
    begin,
    drop,
    save,
    /** How many have begun. */
    count: () => count,
    dropAll: () => [...waiting.keys()].forEach(drop),
  };
}

module.exports = { createDownloads, place, plainName, sizeOf };
