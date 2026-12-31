// Which apps run, what they are called, opening one and bringing one to the front.
const { spawn } = require("node:child_process");
const { basename, dirname, join } = require("node:path");
const { existsSync, readdirSync } = require("node:fs");
const { readFile, readlink, realpath } = require("node:fs/promises");
const { homedir } = require("node:os");
const { isBrowser, isManager } = require("../eyes/private");
const { fault } = require("./x11");

// Variables that are only meant for Isaac. With the last one, which Electron
// sets for itself, GTK apps never say what is in their windows.
const mine = /^(?:ELECTRON|CHROME|NODE|ISAAC|APPIMAGE|APPDIR|NO_AT_BRIDGE)/;
const patience = 6000; // ms for a new window to come up
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (text) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

// The same app has one name on every distribution, so that Isaac's rules for
// browsers, password managers and the like know it.
const usual = {
  "google-chrome": "com.google.Chrome",
  "google-chrome-stable": "com.google.Chrome",
  chrome: "com.google.Chrome",
  chromium: "org.chromium.Chromium",
  "chromium-browser": "org.chromium.Chromium",
  chromium_chromium: "org.chromium.Chromium",
  "brave-browser": "com.brave.Browser",
  brave: "com.brave.Browser",
  "microsoft-edge": "com.microsoft.edgemac",
  "microsoft-edge-stable": "com.microsoft.edgemac",
  "vivaldi-stable": "com.vivaldi.Vivaldi",
  opera: "com.operasoftware.Opera",
  firefox: "org.mozilla.firefox",
  "firefox-esr": "org.mozilla.firefox",
  firefox_firefox: "org.mozilla.firefox",
  navigator: "org.mozilla.firefox",
  librewolf: "io.gitlab.librewolf-community",
  "1password": "com.1password.1password",
  bitwarden: "com.bitwarden.desktop",
  keepassxc: "org.keepassxc.KeePassXC",
};

// Programs that show web pages in windows of their own, also when they say
// nothing about them. The files that come with them give them away. `root` is
// where a program from a Flatpak has its files. Throws if nobody may look.
function engineOf(file, root = "/") {
  const names = new Set(readdirSync(join(root, dirname(file))));
  if (names.has("libxul.so")) return "gecko";
  const isChrome = names.has("icudtl.dat") && names.has("resources.pak");
  return isChrome ? "chromium" : null;
}

const isChromium = (file) => {
  try {
    return engineOf(file) === "chromium";
  } catch {
    return false;
  }
};

function createApps({ screen, entries, env = process.env, me = process.pid }) {
  /** The path of what this process runs. "" if nobody may know. */
  async function fileOf(pid) {
    const path = await readlink(`/proc/${pid}/exe`).catch(() => "");
    const file = path.replace(/ \(deleted\)$/, "");
    // A shell or Python only runs the app. Then its own file has the name.
    if (/\/(?:python|perl|ruby|gjs|bash|sh|node)[\d.]*$/.test(file)) {
      const line = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(
        () => "",
      );
      const script = line
        .split("\0")
        .slice(1)
        .find((p) => p.startsWith("/"));
      if (script) return script;
    }
    return file;
  }
  /** { pid, name, bundle } of a process, with or without its window. */
  async function about(pid, window) {
    if (pid === me) return { pid, name: "Isaac", bundle: "" };
    const at = window ?? (await screen.windows()).find((w) => w.pid === pid);
    const file = basename(await fileOf(pid));
    const { group = "", instance = "" } = at ?? {};
    const entry = await entries.of({ group, instance, file });
    const id = entry?.id ?? (group || file);
    const bundle =
      [id, group, instance, file]
        .map((name) => usual[name.toLowerCase()])
        .find(Boolean) ?? id;
    return { pid, name: entry?.name ?? (group || file), bundle };
  }
  /** "chromium", "gecko", or null for no web pages. "unknown" if nobody can say. */
  async function engine(pid) {
    let found = null;
    try {
      found = engineOf(await readlink(`/proc/${pid}/exe`), `/proc/${pid}/root`);
    } catch {
      found = "unknown";
    }
    return found ?? (isBrowser(await about(pid)) ? "unknown" : null);
  }

  /**
   * Whether it sees other files than we do, as in a Flatpak or a Snap. From in
   * there an app may not reach us, so its silence says nothing.
   */
  const isSandboxed = async (pid) => {
    const at = (who) => readlink(`/proc/${who}/ns/mnt`).catch(() => null);
    const [its, ours] = await Promise.all([at(pid), at("self")]);
    return its === null || its !== ours;
  };

  /** Password managers, whatever they call their window. */
  async function isPrivate(pid, window) {
    if (pid === me) return false;
    // Without a process its window is all that tells what it is.
    if (!pid) return isManager({ name: window?.group ?? "" });
    const [app, file] = [await about(pid, window), await fileOf(pid)];
    return (
      isManager(app) ||
      isManager({ name: basename(file) }) ||
      isManager({ name: window?.group ?? "" })
    );
  }
  /** Isaac's own windows and password managers are never read or touched. */
  async function mayTouch(pid) {
    if (pid === me) throw fault("refused", "this is Isaac's own window");
    if (await isPrivate(pid))
      throw fault("refused", "this is a password manager");
  }

  async function front() {
    const window = await screen.front();
    if (!window?.pid || window.isOurs) return null;
    return about(window.pid, window);
  }
  async function list() {
    const [installed, shown, active] = await Promise.all([
      entries.list(),
      screen.windows(),
      screen.front(),
    ]);
    const running = new Map();
    for (const w of shown)
      if (w.pid && !w.isOurs && w.layer === 0 && !running.has(w.pid))
        running.set(w.pid, w);
    const open = await Promise.all(
      [...running].map(async ([pid, w]) => ({
        entry: await entries.of({
          ...w,
          file: basename(await fileOf(pid)),
        }),
        ...(await about(pid, w)),
        ...(pid === active?.pid && { front: true }),
      })),
    );
    return [
      ...open.map(({ entry, ...app }) => ({
        ...app,
        ...(entry && { path: entry.path }),
      })),
      ...installed
        .filter((e) => !e.isHidden && !open.some((o) => o.entry === e))
        .map(({ name, path }) => ({ name, path })),
    ];
  }

  /** The whole name, or else the only one that begins with it. */
  async function find(wanted) {
    const all = (await entries.list()).filter((e) => !e.isHidden);
    if (wanted.startsWith("/")) {
      const one = all.find((e) => e.path === wanted);
      if (one) return one;
      throw fault("refused", "this app is not in an applications folder");
    }
    const name = plain(wanted);
    if (!name) throw fault("bad_request", "'app' is empty");
    const names = (e) => [e.name, e.english, e.id].map(plain);
    const whole = all.filter((e) => names(e).includes(name));
    const hits = whole.length
      ? whole
      : all.filter((e) => names(e).some((n) => n.startsWith(name)));
    if (!hits.length) throw fault("not_found", "no app has this name");
    if (hits.length > 1)
      throw fault("ambiguous", "more than one app has this name");
    return hits[0];
  }

  async function bringForward(pid, call) {
    const [window] = (await screen.windowsOf(pid)).toSorted(
      (a, b) => !!a.minimized - !!b.minimized,
    );
    if (!window) throw fault("not_found", "the app has no window");
    for (let n = 0; n < 50 && call.left() > 0; n++) {
      if ((await screen.front())?.pid === pid) return;
      // Some window managers only answer once the window is ready.
      if (n % 12 === 0) {
        call.mayAct();
        await screen.toFront(window.id);
      }
      await later(20);
    }
    throw fault("not_in_front", "the app did not come to the front");
  }

  /** What the program behind a menu entry gets: what the user's own desktop has. */
  function start([program, ...args]) {
    const given = Object.entries(env).filter(([key]) => !mine.test(key));
    return new Promise((resolve, reject) => {
      const child = spawn(program, args, {
        cwd: homedir(),
        env: Object.fromEntries(given),
        stdio: "ignore",
        detached: true, // it stays when Isaac quits, like any app
      });
      child.once("error", () =>
        reject(fault("failed", "the app did not start")),
      );
      child.once("spawn", () => {
        child.unref();
        resolve(child.pid);
      });
    });
  }
  /** Starts an app, with files or an address if there are any. */
  async function launch(entry, call, targets = []) {
    if (!entry.command || entry.inTerminal)
      throw fault("refused", "this one runs in a terminal");
    const [program, ...rest] = entry.command;
    const args = rest.flatMap((part) => {
      if (/^%[fFuU]$/.test(part)) return targets;
      if (/^%[a-zA-Z]$/.test(part)) return [];
      return [part.replaceAll("%%", "%")];
    });
    // Without this, such an app never says what is on its pages.
    const full = whole(program);
    // A start script lies in the app's folder too, once its links are followed.
    const real = full && (await realpath(full).catch(() => full));
    if (real && isChromium(real))
      args.unshift("--force-renderer-accessibility");
    const before = new Map(
      (await screen.windows()).map((w) => [w.id, w.title]),
    );
    call.mayAct();
    call.sent = true;
    const pid = await start([program, ...args]);
    // A second start often only tells the first one to open something. Then a
    // window that was there already has a new name.
    const end = performance.now() + Math.min(patience, call.left() - 500);
    while (performance.now() < end) {
      await later(60);
      const now = await screen.front();
      if (!now?.pid || now.layer !== 0 || now.isOurs) continue;
      if (now.pid === pid || before.get(now.id) !== now.title)
        return { status: "done", via: "system", pid: now.pid, front: true };
    }
    return { status: "done", via: "system", pid, front: false };
  }
  function whole(program) {
    if (program.startsWith("/")) return program;
    return (env.PATH ?? "")
      .split(":")
      .map((folder) => join(folder, program))
      .find((path) => existsSync(path));
  }

  async function open(name, call) {
    const entry = await find(name);
    for (const w of await screen.windows()) {
      if (!w.pid || w.isOurs || w.layer !== 0) continue;
      const file = basename(await fileOf(w.pid));
      if ((await entries.of({ ...w, file })) !== entry) continue;
      await mayTouch(w.pid);
      await bringForward(w.pid, call);
      return { status: "done", via: "system", pid: w.pid, front: true };
    }
    return launch(entry, call);
  }

  /** Closes all its windows like their own ×, so it may ask about unsaved work. */
  async function quit(pid, call) {
    if (pid === me) throw fault("refused", "this is Isaac itself");
    const mine = async () =>
      (await screen.windowsOf(pid)).filter((w) => w.layer === 0);
    const all = await mine();
    if (!all.length) throw fault("not_found", "this app is not open");
    call.mayAct();
    call.sent = true;
    for (const { id } of all) await screen.close(id);
    while (call.left() > 600) {
      await later(100);
      if (!(await mine()).length) return { status: "done", via: "system" };
    }
    return { status: "unsure", via: "system" };
  }

  return {
    about,
    bringForward,
    engine,
    isSandboxed,
    find,
    front,
    isPrivate,
    launch,
    list,
    mayTouch,
    open,
    quit,
  };
}

module.exports = { createApps, engineOf };
