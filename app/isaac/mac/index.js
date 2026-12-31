// The Mac side of the function list (docs/ARCHITECTURE.md, appendix, platform.js).
// Reads answer with facts. Functions that act answer { status: "done" | "unsure", via }.
// A rejected promise means that nothing happened. "unsure" means it may have happened, so never repeat it.
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { startAsAdmin } = require("./admin");
const { openDoor } = require("./door");
const { createWatch } = require("./watch");
const { isPasswordId } = require("../eyes/private");

// The longest wait in ms. The Mac library stops by itself at this time. This side gives up a little later.
const LIMITS = {
  read: 5000,
  "page.address": 5000,
  menu: 4000,
  "icons.menu": 4000,
  setText: 5000,
  scrollIntoView: 3000,
  pointer: 5000,
  keys: 12000, // up to 100 times
  type: 30000,
  capture: 6000,
  findWords: 6000,
  "program.stop": 5000,
  "program.write": 5000,
  "program.end": 6000, // it waits for a text that is still on its way
  "apps.open": 15000,
  "apps.quit": 5000,
  "files.open": 15000,
  "tabs.open": 15000,
  "files.find": 5000,
  // Shorter than those in logins/, so that the library ends first.
  "logins.state": 8000,
  "logins.page": 8000,
  "logins.matches": 8000,
  "logins.unlock": 85_000,
  "logins.fill": 55_000,
  "logins.mayLeave": 4500,
  "logins.window": 3_600_000, // until the user closes it
  "windows.arrange": 5000,
  // The first time, macOS asks the user, and they may need a while.
  "people.find": 60000,
  "calendar.add": 60000,
  "calendar.remove": 60000,
  "reminders.add": 60000,
  "reminders.remove": 60000,
};
const GRACE = 1500;
const ACTS = new Set([
  "press",
  "setText",
  "selectText",
  "menu",
  "icons.menu",
  "scrollIntoView",
  "pointer",
  "keys",
  "type",
  "apps.toFront",
  "program.start",
  "program.write",
  "program.end",
  "program.freeze",
  "program.resume",
  "program.stop",
  "apps.open",
  "apps.quit",
  "windows.arrange",
  "files.open",
  "files.show",
  "tabs.open",
  "clipboard.write",
  "media",
  "macQuestion.answer",
  "calendar.add",
  "calendar.remove",
  "reminders.add",
  "reminders.remove",
]);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

/** A box that only its id in the page's code gives away is a password box too. */
function honest(seen) {
  if (!seen?.controls) return seen;
  const controls = seen.controls.map(({ id, ...control }) =>
    isPasswordId(id) ? { ...control, role: "password box" } : control,
  );
  return { ...seen, controls };
}

function createMac(native, { grace = GRACE, loginsFolder } = {}) {
  const events = new EventEmitter();
  const waiting = new Map();
  let next = 1;
  let turn = 0; // the last stop we have heard of. The library refuses steps that were sent before a newer one

  native.start((json) => {
    const m = JSON.parse(json);
    turn = Math.max(turn, m.turn ?? m.result?.turn ?? 0);
    // Swift counts seconds, everything here counts milliseconds.
    if (m.event)
      return void events.emit(m.event, m.at ? { ...m, at: m.at * 1000 } : m);
    const w = waiting.get(m.id);
    if (!w) return; // it came after we gave up
    waiting.delete(m.id);
    clearTimeout(w.timer);
    if (!m.error) return w.resolve(m.result);
    const { code, message, ...more } = m.error; // such as the `titles` of a menu
    w.reject(Object.assign(fail(code, message), more));
  });

  function call(name, args = {}, limitMs = LIMITS[name] ?? 3000) {
    return new Promise((resolve, reject) => {
      const id = next++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        const message = "the Mac library did not answer in time";
        const isVolume = (args.level ?? args.muted) != null;
        if (ACTS.has(name) || (name === "volume" && isVolume))
          resolve({ status: "unsure", code: "timeout", message });
        else reject(fail("timeout", message));
      }, limitMs + grace);
      waiting.set(id, { resolve, reject, timer });
      try {
        native.send(JSON.stringify({ id, name, args, limitMs, turn }));
      } catch (error) {
        waiting.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  // Events of a started program can arrive before anyone listens, so they wait until the first listener is there.
  const runs = new Map();
  function runOf(id) {
    if (!runs.has(id)) {
      const run = { id, decoders: {}, listeners: [], early: [] };
      run.done = new Promise((resolve) => (run.finish = resolve));
      runs.set(id, run);
    }
    return runs.get(id);
  }
  events.on("program", (m) => {
    const run = runOf(m.id);
    const say = (stream, text) => {
      if (!text) return;
      if (run.listeners.length) for (const f of run.listeners) f(stream, text);
      else run.early.push([stream, text]);
    };
    if (m.bytes) {
      const d = (run.decoders[m.stream] ??= new TextDecoder());
      say(m.stream, d.decode(Buffer.from(m.bytes, "base64"), { stream: true }));
    }
    if (m.cut) say(m.stream, "\n[the rest of the output was left out]\n");
    if (m.done) {
      for (const s in run.decoders) say(s, run.decoders[s].decode());
      runs.delete(m.id);
      run.finish(m.done);
    }
  });
  /** { id, pid, done, on(listener) }: the listener gets ("out" | "err", text), also what came before it was there. */
  function follow({ id, pid }) {
    const run = runOf(id);
    return {
      id,
      pid,
      done: run.done, // { code } or { signal }
      on: (listener) => {
        for (const [s, t] of run.early.splice(0)) listener(s, t);
        run.listeners.push(listener);
      },
    };
  }

  /** Each one names the folder of the store, which the library makes. */
  function logins() {
    const ask = (name, args) =>
      call(`logins.${name}`, { ...args, folder: loginsFolder });
    return {
      state: () => ask("state"),
      page: () => ask("page"),
      unlock: async (pageId) => (await ask("unlock", { pageId })).answer,
      matches: async (pageId) => (await ask("matches", { pageId })).matches,
      fill: (given) => ask("fill", given),
      lock: () => ask("lock"),
      window: (which, known) => ask("window", { which, ...known }),
      mayLeave: async ({ app, at, texts, picture }) =>
        (
          await ask("mayLeave", {
            app,
            at,
            texts,
            picture: picture && Buffer.from(picture).toString("base64"),
          })
        ).may,
    };
  }

  const mac = {
    supports: (name) =>
      name
        .split(".")
        .reduce((o, k) => (Object.hasOwn(o ?? {}, k) ? o[k] : null), mac) !=
      null,
    // Events: "pauseWindow" { button: "main"|"side", at }, "hotkey" { id, phase: "down"|"up", at },
    // after listenKeys(true) "key" { key: "cmd"|"ctrl"|"shift"|"leftOption"|"rightOption"|"fn"|"mouse3"…, down, at }, going up with
    // `alone`: nothing else was pressed, clicked or scrolled meanwhile. And "user" { what: "key"|"click"|"scroll"|"move", app, at },
    // app: { pid, name, bundle } that was typed in or clicked, also Isaac itself, null for "move" or if nobody knows.
    // `at` is like Date.now().
    // after lockState() "lock" { state: "locked"|"unlocked"|"sleeping"|"awake", at }, after mic.usedByOthers() "mic" { apps, at }.
    on: (event, listener) => {
      events.on(event, listener);
      return () => events.off(event, listener);
    },
    permissions: () => call("permissions"),
    // "screen": macOS shows its own question, once, and lists the app in its settings. true: it was allowed before.
    askPermission: async (what) =>
      (await call("askPermission", { what })).allowed,

    // Reading. `app` is a process number, without it the app in front.
    // complete: false as soon as anything was left out, `why` says what. window.id is the same as in windows.list(), null if two look the same.
    // web: null (no web page), "read", or "empty": one that can be seen says nothing, or a browser shows none. webAreas: [{ url, empty, closed, x, y, w, h }], also frames in a page. closed: an extension’s own, which nobody looked into.
    // window.choosing: “open”, “save” or “folder” in the system's own window for choosing a file. It has no web page, whichever app opened it.
    // passwordActive: null if nobody knows, also when web is "empty".
    // With `covered` it also asks what lies on top, and marks what a click would not reach. In web pages that costs up to 25 ms a control. Without the mark it is not proof: a click looks longer.
    // covered: [refs], at most 20: asks about these as long as a click does and answers true or false. No answer: nobody knows, or it is gone.
    // It is only about the same app. What other apps lay on top is in windows.list().
    // at: the area of one of its windows, if not the one that it works in.
    read: async (app, { max, budgetMs, texts, covered, at } = {}) =>
      honest(await call("read", { app, max, budgetMs, texts, covered, at })),
    frame: (ref) => call("frame", { ref }),
    readText: (ref, { max } = {}) => call("readText", { ref, max }),
    page: {
      address: async (app) => (await call("page.address", { app })).page,
    },
    links: {
      addressAt: async (ref) => (await call("links.addressAt", { ref })).url,
      // What is behind a row or an icon in the Finder: { path, kind }. kind: "folder", "document", "program" (opening it runs something).
      // Both are null if there is no file, kind also if nobody can tell. It fails if the app doesn't answer.
      fileAt: (ref) => call("links.fileAt", { ref }),
    },

    // Acting. menu, keys and type need `app`, pointer needs `app` or `ref`: never just whatever is in front.
    press: (ref) => call("press", { ref }),
    setText: (ref, text, { paste } = {}) =>
      call("setText", { ref, text, paste }),
    selectText: (ref, start, length) =>
      call("selectText", { ref, start, length }),
    menu: (path, app) => call("menu", { path, app }),
    // The icons at the right end of the menu bar. An empty path, or one that ends at a menu, answers { titles } and presses nothing.
    icons: {
      list: async () => (await call("icons.list")).apps, // [{ pid, name, bundle }]
      menu: (path, app) => call("icons.menu", { path, app }),
    },
    scrollIntoView: (ref) => call("scrollIntoView", { ref }),
    pointer: (step) =>
      call("pointer", step, LIMITS.pointer + 10 * (step.path?.length ?? 0)),
    keys: (chord, { app, times } = {}) => call("keys", { chord, app, times }),
    type: (text, { app } = {}) => call("type", { text, app }),
    releaseAll: () => call("releaseAll"), // wait for it before the next step, or that step counts as stopped too

    // Apps, windows, files
    apps: {
      list: async () => (await call("apps.list")).apps,
      front: async () => (await mac.apps.list()).find((a) => a.front) ?? null,
      open: (app) => call("apps.open", { app }), // name, bundle id or path, only from the Applications folders
      quit: (app) => call("apps.quit", { app }), // a pid. "unsure" while it still runs: it may ask about unsaved work
      toFront: (app) => call("apps.toFront", { app }),
    },
    windows: {
      // Without `app` everything on the screen but Isaac's own, front to back, with id and layer (0: normal windows). `clear`: see-through and over a whole screen.
      list: async (app) => (await call("windows.list", { app })).windows, // refs only with `app`
      // where: { ref } or { app }, and how: "left"|"right"|"top"|"bottom"|"fill"|"center"|"minimize"|"restore" or to: an area
      arrange: ({ ref, app, how, to }) =>
        call("windows.arrange", { ref, app, how, to }),
    },
    files: {
      find: async (words, { folder, kind, max } = {}) =>
        (await call("files.find", { words, folder, kind, max })).files,
      open: (path, { app } = {}) => call("files.open", { path, app }),
      show: (path) => call("files.show", { path }),
      binAsks: async () => (await call("files.binAsks")).asks, // before it empties the Bin, the Finder asks by itself
    },
    tabs: {
      list: async (app) => (await call("tabs.list", { app })).tabs,
      switch: (ref) => call("press", { ref }),
      open: (url, { app } = {}) => call("tabs.open", { url, app }),
    },
    clipboard: {
      info: () => call("clipboard.info"), // call it once at the start, it notes who copies from then on
      read: () => call("clipboard.read"),
      write: (text) => call("clipboard.write", { text }),
    },
    media: (action) => call("media", { action }), // "play"|"pause"|"next"|"previous". Often "unsure": macOS has one key for all apps
    volume: (level, muted) => call("volume", { level, muted }), // without both it only answers

    // A question of macOS itself, such as one about a permission.
    macQuestion: {
      read: async () => {
        const open = await call("macQuestion.read");
        return open.buttons ? open : null;
      },
      answer: ({ text, button }) =>
        call("macQuestion.answer", { text, button }),
    },

    // People. Times are like Date.now(). With allDay better a day such as "2027-01-05", which has no time zone.
    people: {
      find: async (name) => (await call("people.find", { name })).people,
    },
    calendar: {
      add: (event) => call("calendar.add", event),
      remove: (id) => call("calendar.remove", { id }),
    },
    reminders: {
      add: (reminder) => call("reminders.add", reminder),
      remove: (id) => call("reminders.remove", { id }),
    },

    // Noticing
    listenKeys: (on) => call("listenKeys", { on }),
    mic: {
      // [{ pid, name, bundle }] of the apps, not their helpers. Without what only waits for "Hey Siri".
      usedByOthers: async () => (await call("mic.usedByOthers")).apps,
    },
    sound: {
      // Stays on until everybody lets go. `who`: any name of the caller's own.
      watch: (on, who) => call("sound.watch", { on, who }),
      playedBetween: async (from, to) =>
        (await call("sound.playedBetween", { from, to })).played,
      voiceOnly: () => {
        let fresh = true;
        return (block) => {
          const copy = Buffer.from(block);
          const isClean = native.voiceOnly(copy, fresh);
          fresh = false;
          return isClean ? copy : null;
        };
      },
    },
    lockState: () => call("lockState"),
    // Is VoiceOver on? After this "voiceOver" { on } tells every change.
    voiceOver: async () => (await call("voiceOver")).on,
    // For recordings: what the user does, one Watched message each. watch.js explains it.
    watch: createWatch({ call, events }),

    // Pictures
    capture: async ({ area, mask, withoutIsaac, longest, quality } = {}) => {
      const { jpeg, ...rest } = await call("capture", {
        area,
        mask,
        withoutIsaac,
        longest,
        quality,
      });
      return { picture: Buffer.from(jpeg, "base64"), ...rest };
    },
    // macOS prepares its text recognition once per app, for about a minute. Until then findWords fails with "not_ready".
    prepareWords: async () => (await call("prepareWords")).ready,
    findWords: async (words, area, { mask } = {}) =>
      (await call("findWords", { words, area, mask })).matches,

    // Programs, never with Isaac's own permissions. `program` is a full path. Without `env` they get only the basics.
    program: {
      startAsAdmin: (options) => startAsAdmin(mac.program, options),
      // With `input` it waits for texts until end(), and long output is not cut. Without it, it gets nothing to read.
      // `admin` is only for startAsAdmin: the program is its helper then.
      start: async ({ program, args, folder, env, input, admin }) => {
        const r = await call("program.start", {
          program,
          args,
          folder,
          env,
          input,
          admin,
        });
        if (r.status) throw fail(r.code, r.message);
        return follow(r);
      },
      // Texts arrive in the order of the calls. After one that was only half taken or came too late,
      // no more go in and end() fails: the program would work on the rest. Only stop() is left.
      write: async (run, text) => {
        // Half a letter can't be written down, and then no answer would come.
        if (typeof text === "string" && !text.isWellFormed())
          throw fail("bad_request", "'text' has half a letter in it");
        return call("program.write", { id: run.id, text });
      },
      end: (run) => call("program.end", { id: run.id }),
      // { ours }: whether Isaac started this process number, at any distance. null if nobody can tell. false is no proof:
      // also what a program had started by someone else (open, launchctl), or what an earlier Isaac started, is false.
      owns: (pid) => call("program.owns", { pid }),
      freeze: (run) => call("program.freeze", { id: run.id }),
      resume: (run) => call("program.resume", { id: run.id }),
      // "unsure" with `others`: names of what Isaac started at some time and lost sight of. It may still run, and Isaac does not end it.
      stop: (run) => call("program.stop", { id: run.id }),
    },

    // Logins. platform.js says what each answers. The passwords stay in the library.
    ...(loginsFolder && { logins: logins() }),

    // Requests from hey-isaac. Gives a function that closes the door again. See door.js for what onCall gets.
    door: ({ folder, onCall, onOwn, messenger }) =>
      openDoor({
        folder,
        onCall,
        onOwn,
        messenger: messenger ?? path.join(process.resourcesPath, "hey-isaac"),
        ask: async (fd, messenger) =>
          (await call("door.caller", { fd, messenger })).caller,
      }),

    // Stopping
    pauseWindow: {
      show: (options = {}) => call("pauseWindow.show", options),
      hide: () => call("pauseWindow.hide"),
    },
    hotkeys: {
      register: (id, chord, { halts } = {}) =>
        call("hotkeys.register", { id, chord, halts }),
      release: async (id) => (await call("hotkeys.release", { id })).released,
    },
  };
  return mac;
}

let shared;
/** The library of the running app. One per program, because macOS shortcuts and windows are shared anyway. */
function load(options) {
  if (process.platform !== "darwin")
    throw fail("not_available", "this only works on a Mac");
  if (shared) return shared;
  const places = [
    process.resourcesPath && path.join(process.resourcesPath, "isaac.node"),
    path.join(__dirname, "../../../native/mac/build/isaac.node"),
  ];
  const file = places.find((p) => p && fs.existsSync(p));
  if (!file)
    throw fail(
      "not_available",
      "the Mac library is not built, run native/mac/build.sh --library",
    );
  shared = createMac(require(file), options);
  return shared;
}

module.exports = { createMac, load };
