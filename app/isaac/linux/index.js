// The Linux side of the function list (platform.js), for desktops with X11. How
// each function answers is described in ../mac/index.js. Everything runs in this
// process, so a stop counts from the moment in which it is noticed.
const { EventEmitter } = require("node:events");
const { createAct } = require("./act");
const { createApps } = require("./apps");
const { createAtspi } = require("./atspi");
const { createClipboard } = require("./clipboard");
const { follow } = require("./cursor");
const { createEntries } = require("./entries");
const { createFiles } = require("./files");
const { createInput } = require("./input");
const { createKeyboard } = require("./keyboard");
const { createLock } = require("./lock");
const { createNoticing } = require("./noticing");
const { createPauseWindow } = require("./pause-window");
const { createPicture } = require("./picture");
const { createPrograms } = require("./programs");
const { createReader } = require("./reader");
const { createScreen } = require("./screen");
const { createSound } = require("./sound");
const { createThings } = require("./things");
const { createWindows } = require("./windows");
const { processOf } = require("./family");
const { fault, openX11 } = require("./x11");

// The longest wait in ms.
const limits = {
  read: 5000,
  "page.address": 5000,
  menu: 4000,
  setText: 5000,
  pointer: 5000,
  keys: 12_000, // up to 100 times
  type: 150_000, // 2000 letters, each with a look at where the cursor is
  capture: 6000,
  findWords: 6000,
  "program.stop": 5000,
  "program.write": 5000,
  "program.end": 6000,
  "apps.open": 15_000,
  "apps.quit": 5000,
  "files.open": 15_000,
  "files.show": 8000,
  "tabs.open": 15_000,
  "files.find": 5000,
  "windows.arrange": 5000,
};
const usual = 3000;
const grace = 1500;

/** Every acting call that began before a stop is over. */
function createTurns({ letGo }) {
  let turn = 0;
  function halt() {
    turn++;
    letGo();
    return turn;
  }
  function begin(name) {
    const mine = turn;
    const began = performance.now();
    const deadline = began + (limits[name] ?? usual);
    return {
      began,
      sent: false, // from the moment something may have reached an app
      isStopped: () => turn !== mine,
      left: () => Math.max(0, deadline - performance.now()),
      mayAct() {
        if (turn !== mine) throw fault("stopped", "stopped by the user");
        if (performance.now() >= deadline)
          throw fault("timeout", "no time left");
      },
    };
  }
  /** An error means that nothing happened. After something was sent it is “unsure”. */
  async function run(name, work) {
    const call = begin(name);
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(fault("timeout", "this took too long")),
        call.left() + grace,
      );
    });
    try {
      return await Promise.race([work(call), late]);
    } catch (error) {
      const code = error.code ?? "failed";
      if (call.sent) return { status: "unsure", code, message: error.message };
      throw error.code ? error : Object.assign(error, { code });
    } finally {
      clearTimeout(timer);
    }
  }
  return { halt, run, turn: () => turn };
}

// What this system doesn't have, or not in a way that can be relied on.
const missing = {
  "people.find": "Isaac can’t look into your contacts on Linux.",
  "calendar.add": "Isaac can’t add events on Linux.",
  "calendar.remove": "Isaac can’t change your calendar on Linux.",
  "reminders.add": "Isaac can’t add reminders on Linux.",
  "reminders.remove": "Isaac can’t change reminders on Linux.",
  askPermission: "Linux has no permission to ask for.",
  "program.startAsAdmin":
    "Isaac can’t run administrator commands on Linux. You can run it yourself in a terminal.",
  door: "Other programs can’t ask Isaac for something on Linux.",
};
const needSound = [
  "volume",
  "mic.usedByOthers",
  "sound.watch",
  "sound.playedBetween",
];

async function createLinux({ env = process.env } = {}) {
  const events = new EventEmitter();
  let input = null;
  const { halt, run, turn } = createTurns({ letGo: () => input?.release() });
  const emit = (event, about) =>
    events.emit(event, { event, turn: turn(), ...about });

  const x = await openX11({ env });
  const screen = await createScreen(x);
  const entries = createEntries({ env });
  const apps = createApps({ screen, entries, env });
  const atspi = createAtspi({ env });
  const things = createThings({ atspi });
  const reader = createReader({ screen, apps, atspi, things });
  const keyboard = createKeyboard(x);
  const noticing = await createNoticing(x, {
    ...{ raw: await openX11({ env }), keyboard, screen, apps, halt, emit },
  });
  input = await createInput(x, {
    ...{ keyboard, screen, apps, cursorOf: reader.cursorOf },
    follow: async (e, pid) => follow(atspi, e, !!(await apps.engine(pid))),
    letThrough: noticing.letThrough,
    onOwn: noticing.mine,
  });
  const clipboard = await createClipboard(x, { screen, apps });
  const moveAway = (...points) => pauses().moveAway(...points);
  const click = (call, find, back) =>
    input.pointer(call, { kind: "click" }, { find, back, moveAway });
  const act = createAct({
    ...{ atspi, things, reader, apps, screen, input, click, clipboard },
  });
  const files = createFiles({ apps, env });
  const picture = await createPicture(x, { screen, apps });
  const windows = createWindows({ screen, apps });
  const programs = createPrograms();
  const session = processOf(process.pid)?.session;
  // Isaac's own helpers, such as the one that records.
  const own = (pid) => {
    for (
      let at = processOf(pid);
      at && at.session === session;
      at = processOf(at.parent)
    )
      if (at.pid === process.pid) return true;
    return false;
  };
  const sound = createSound({ apps, own });
  const lock = createLock({ env, emit });
  let pauseWindow = null; // Electron must be ready for it
  const pauses = () => (pauseWindow ??= createPauseWindow({ halt, emit }));

  // Mouse, keys and pasting follow one another, or two steps would mix.
  let line = Promise.resolve();
  const inLine = (work) => {
    const mine = line.then(work);
    line = mine.catch(() => {});
    return mine;
  };
  const named = (app) => {
    if (!Number.isInteger(app)) throw fault("bad_request", "'app' is missing");
    return app;
  };
  async function pointer(call, step) {
    const find = async () => {
      if (!step.ref) {
        const [x, y] = step.path ?? [step.x, step.y];
        const p = { x: Math.round(x), y: Math.round(y) };
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
          throw fault("bad_request", "'x' and 'y' are missing");
        return { p, pid: named(step.app) };
      }
      return reader.pointOf(await things.resolve(step.ref));
    };
    return input.pointer(call, step, { find, moveAway });
  }

  const linux = {
    supports: (name) => {
      if (Object.hasOwn(missing, name)) return false;
      if (needSound.includes(name)) return sound.hasSound;
      if (name === "prepareWords") return false; // it needs no preparation
      const found = name
        .split(".")
        .reduce((o, k) => (Object.hasOwn(o ?? {}, k) ? o[k] : null), linux);
      return found != null;
    },
    on: (event, listener) => {
      events.on(event, listener);
      return () => events.off(event, listener);
    },
    permissions: async () => ({ control: true, screen: true }),

    read: (app, options) =>
      run("read", (call) => reader.read(app, options, call)),
    frame: (ref) => run("frame", () => act.frame(ref)),
    readText: (ref, options) =>
      run("readText", () => act.readText(ref, options)),
    page: { address: (app) => run("page.address", () => reader.pageOf(app)) },
    links: {
      addressAt: (ref) => run("links.addressAt", () => act.addressAt(ref)),
      // File managers here don't say which file a row stands for.
      fileAt: async () => ({ path: null, kind: null }),
    },
    capture: (options) =>
      run("capture", (call) => picture.capture(call, options)),
    prepareWords: async () => true,
    findWords: (words, area, options) =>
      run("findWords", (call) => picture.findWords(call, words, area, options)),

    press: (ref) => run("press", (call) => inLine(() => act.press(call, ref))),
    setText: (ref, text, options) =>
      run("setText", (call) =>
        inLine(() => act.setText(call, ref, text, options)),
      ),
    selectText: (ref, start, length) =>
      run("selectText", (call) => act.selectText(call, ref, start, length)),
    menu: (path, app) =>
      run("menu", (call) => inLine(() => act.menu(call, path, named(app)))),
    scrollIntoView: (ref) =>
      run("scrollIntoView", (call) => act.scrollIntoView(call, ref)),
    pointer: (step) =>
      run("pointer", (call) => inLine(() => pointer(call, step))),
    keys: (chord, { app, times = 1 } = {}) =>
      run("keys", (call) =>
        inLine(async () => {
          if (!Number.isInteger(times) || times < 1 || times > 100)
            throw fault("bad_request", "'times' must be 1 to 100");
          await apps.mayTouch(named(app));
          await input.press(call, chord, app, times);
          return { status: "done", via: "input" };
        }),
      ),
    type: (text, { app } = {}) =>
      run("type", (call) =>
        inLine(async () => {
          if (typeof text !== "string" || text.length > 2000)
            throw fault("bad_request", "too long to type, use setText");
          await apps.mayTouch(named(app));
          await input.type(call, text, app);
          return { status: "done", via: "input" };
        }),
      ),
    releaseAll: async () => ({ turn: halt() }),

    apps: {
      list: () => run("apps.list", () => apps.list()),
      front: () => run("apps.front", () => apps.front()),
      open: (app) =>
        run("apps.open", (call) => inLine(() => apps.open(app, call))),
      quit: (app) => run("apps.quit", (call) => apps.quit(app, call)),
      toFront: (app) =>
        run("apps.toFront", (call) =>
          inLine(async () => {
            await apps.mayTouch(named(app));
            await apps.bringForward(app, call);
            return { status: "done", via: "system" };
          }),
        ),
    },
    windows: {
      list: (app) => run("windows.list", () => windows.list(app)),
      arrange: (how) =>
        run("windows.arrange", (call) => windows.arrange(call, how)),
    },
    files: {
      find: (words, options) =>
        run("files.find", (call) => files.find(call, words, options)),
      open: (path, options) =>
        run("files.open", (call) => files.open(call, path, options)),
      show: (path) => run("files.show", (call) => files.show(call, path)),
    },
    tabs: {
      list: (app) => run("tabs.list", () => act.tabs(app)),
      switch: (ref) => linux.press(ref),
      open: (url, options) =>
        run("tabs.open", (call) => files.openAddress(call, url, options)),
    },
    clipboard: {
      info: () => run("clipboard.info", () => clipboard.info()),
      read: () => run("clipboard.read", () => clipboard.read()),
      write: (text) =>
        run("clipboard.write", (call) => clipboard.write(call, text)),
    },
    media: (action) => run("media", (call) => sound.media(call, action)),
    volume: (level, muted) =>
      run("volume", (call) => sound.volume(call, level, muted)),

    listenKeys: (on) => run("listenKeys", () => noticing.listen(!!on)),
    mic: {
      usedByOthers: () => run("mic.usedByOthers", () => sound.listening()),
    },
    sound: {
      watch: (on, who) => run("sound.watch", () => sound.watch(on, who)),
      playedBetween: (from, to) =>
        run("sound.playedBetween", () => sound.playedBetween(from, to)),
    },
    lockState: () => run("lockState", () => lock.state()),

    program: {
      start: (given) => {
        const starting = (call) => programs.start(call, given);
        return run("program.start", starting).then((made) => {
          if (made.status) throw fault(made.code, made.message);
          return made;
        });
      },
      write: (one, text) =>
        run("program.write", (call) => programs.write(call, one, text)),
      end: (one) => run("program.end", (call) => programs.end(call, one)),
      owns: (pid) => run("program.owns", () => programs.owns(pid)),
      freeze: (one) =>
        run("program.freeze", (call) => programs.freeze(call, one)),
      resume: (one) =>
        run("program.resume", (call) => programs.resume(call, one)),
      stop: (one) => run("program.stop", (call) => programs.stop(call, one)),
    },

    pauseWindow: {
      show: (options) => run("pauseWindow.show", () => pauses().show(options)),
      hide: () => run("pauseWindow.hide", () => pauses().hide()),
    },
    hotkeys: {
      register: (id, chord, options) =>
        run("hotkeys.register", () => noticing.register(id, chord, options)),
      release: (id) => run("hotkeys.release", () => noticing.release(id)),
    },
  };
  for (const [name, sentence] of Object.entries(missing)) {
    const [group, inner] = name.split(".");
    const refuse = async () => {
      throw fault("not_available", sentence);
    };
    linux[group] = inner ? { ...linux[group], [inner]: refuse } : refuse;
  }

  // Leaves the computer as it was: nothing pressed, no program that nobody can stop.
  process.once("exit", () => {
    halt();
    programs.endAll();
    sound.close();
  });
  // Opens the way to what apps say about their windows, and switches it on.
  await atspi
    .ready()
    .catch((error) => console.error("Accessibility:", error.message));
  return linux;
}

let shared = null;
/** The library of the running app. The same list as on the Mac, once it is ready. */
function load() {
  shared ??= createLinux();
  return shared;
}

module.exports = { createLinux, createTurns, load };
