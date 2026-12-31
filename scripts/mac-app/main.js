// The whole app with the real library and a pretend AI service. run.sh builds and starts it.
const { app, BrowserWindow, powerMonitor, Tray } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { format } = require("node:util");

const lines = [];
const out = (line) => {
  lines.push(line);
  fs.writeFileSync(process.env.ISAAC_OUT, lines.join("\n") + "\n");
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, get, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await get();
    if (value) return value;
    if (Date.now() > end) throw Error("This never came: " + what);
    await pause(20);
  }
}

/** The demo windows, and everything they reported, with its time. */
function demoWindows() {
  const p = spawn(path.join(process.resourcesPath, "demo"), [], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const seen = [];
  let rest = "";
  p.stdout.on("data", (data) => {
    const parts = (rest + data).split("\n");
    rest = parts.pop();
    for (const l of parts) seen.push({ ...JSON.parse(l), at: Date.now() });
  });
  return {
    seen,
    pid: p.pid,
    do: (c) => p.stdin.write(c + "\n"),
    end: () => p.kill(),
  };
}

/** One window of Isaac. Reading goes through the page, clicking through the real mouse. */
function page(file, hand) {
  const find = () =>
    BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.getURL().includes(file),
    );
  const js = async (code) => find()?.webContents.executeJavaScript(code, true);
  const text = () => js("document.body.innerText").catch(() => "");
  const it = {
    find,
    js,
    text,
    isThere: () => !!find()?.isVisible(),
    opens: (ms) => until(file, () => it.isThere(), ms),
    closes: () => until(file + " to close", () => !it.isThere()),
    sees: (words, ms) =>
      until(
        `“${words}” in ${file}`,
        async () => (await text())?.includes(words),
        ms,
      ).catch(async (error) => {
        throw Error(`${error.message}\nIt says:\n${await text()}`);
      }),
    async click(selector) {
      const at = await until(`${selector} in ${file}`, () =>
        js(
          `(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b?.checkVisibility() || b.disabled) return null; b.scrollIntoView({ block: "nearest" }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`,
        ),
      );
      const { x, y } = find().getContentBounds();
      const place = [Math.round(x + at.x), Math.round(y + at.y)];
      it.clicked = place;
      hand("click", ...place);
    },
    press: (words) =>
      until(`the button “${words}” in ${file}`, () =>
        js(
          `(() => { const b = [...document.querySelectorAll("button, summary, input, a")].find((n) => n.checkVisibility() && !n.disabled && (n.ariaLabel ?? n.innerText ?? "").split("\\n")[0].trim() === ${JSON.stringify(words)}); b?.click(); return !!b })()`,
        ),
      ),
  };
  return it;
}

async function run() {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "isaac-whole-")),
  );
  const usual = app.getPath("userData");
  app.setPath("userData", path.join(folder, "data"));
  // The real key store could ask for a password.
  const { safeStorage } = require("electron");
  Object.assign(safeStorage, {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from([...text].reverse().join("")),
    decryptString: (data) => [...data.toString()].reverse().join(""),
  });
  // The icon in the menu bar belongs to Isaac alone, so it is noticed on its way there.
  let tray;
  const tip = Tray.prototype.setToolTip;
  Tray.prototype.setToolTip = function (...args) {
    tray = this;
    return tip.apply(this, args);
  };
  // What Isaac would write into a log.
  const log = [];
  for (const how of ["log", "info", "warn", "error"])
    console[how] = (...words) => log.push(format(...words));
  const { start } = require("./app/isaac/main");
  const { services } = require("./test/isaac/app/service");
  const walks = {
    ...require("./walks").walks,
    ...require("./door-walks").walks,
    ...require("./record-walks").walks,
  };
  const { fence } = require("./fence");
  const real = require("./app/isaac/platform").computer();
  // From here on nobody else may touch the Mac. The build took a while, so this is asked now.
  const patience = Date.now() + 600_000;
  while (powerMonitor.getSystemIdleTime() < 20) {
    if (Date.now() > patience) throw Error("the Mac was in use the whole time");
    await pause(500);
  }
  let ended = false;
  const end = (why) => {
    if (ended) return;
    ended = true;
    out("ENDED EARLY: " + why);
    app.exit(1);
  };
  let handAt = 0; // our own clicks look like a person's, on purpose
  const hand = (...args) => {
    if (ended) throw Error("the run is over");
    handAt = Date.now();
    try {
      // The demo program has the slower movements: rest on it first, or go through a menu.
      const isSlow = String(args[0]).startsWith("--");
      const program = isSlow
        ? path.join(process.resourcesPath, "demo")
        : path.join(__dirname, "hand");
      return execFileSync(program, args.map(String));
    } finally {
      handAt = Date.now();
    }
  };
  real.on("user", () => {
    if (Date.now() - handAt > 700) end("somebody used the Mac");
  });
  await real.listenKeys(true);
  const net = services();
  const asked = []; // when the AI was asked
  const request = net.request;
  net.request = (url, how) => {
    if (typeof how?.body === "string") asked.push(Date.now());
    return request(url, how);
  };
  const demo = demoWindows();
  await until("the demo window", () => demo.seen.some((x) => x.ready));
  // In the home folder, because macOS doesn't list files elsewhere.
  const files = fs.mkdtempSync(path.join(os.homedir(), "Isaac Test files "));
  process.on("exit", () => fs.rmSync(files, { recursive: true, force: true }));
  const opened = [];
  const mac = fence(
    real,
    [demo.pid, process.pid],
    (name) => end(`${name} would have reached another window`),
    { files, onOpen: (file) => opened.push(file) },
  );
  // Every call to the computer with its time. Isaac copies these functions as it starts.
  const sent = [];
  const timed = (part, before = "") => {
    for (const [key, value] of Object.entries(part)) {
      const name = before + key;
      if (value && typeof value === "object") timed(value, name + ".");
      if (typeof value !== "function" || ["on", "supports"].includes(name))
        continue;
      part[key] = (...args) => {
        const call = { name, from: Date.now() };
        sent.push(call);
        const result = value(...args);
        const over = () => (call.at = Date.now());
        Promise.resolve(result).then(over, over);
        return result;
      };
    }
  };
  timed(mac);
  // Isaac may stop listening for keys. This run may not: it has to notice a person.
  mac.listenKeys = async (on) => (on ? real.listenKeys(true) : {});
  // hey-isaac looks where the app usually has its data, and this run has a folder of its own.
  mac.door = (options) => real.door({ ...options, folder: usual });
  const mic = { opened: 0, open: 0 }; // never the real one
  const isaac = await start({
    computer: mac,
    request: net.request,
    openMicrophone: async () => {
      mic.opened++;
      mic.open++;
      return { close: () => mic.open-- };
    },
    whisper: {
      available: () => true,
      start: async () => "http://127.0.0.1:1/x",
      close() {},
    },
  });
  const bar = page("pill.html", hand);
  const world = {
    folder,
    files,
    log,
    sign: page("recordings/sign.html", hand),
    opened,
    sent,
    isaac,
    mac,
    net,
    asked,
    demo,
    hand,
    bar,
    question: page("question.html", hand),
    settings: page("personal/pages/settings.html", hand),
    setup: page("personal/pages/setup.html", hand),
    menu: page("show/menu.html", hand),
    tray: () => tray,
    pause,
    until,
    out,
    task: () => isaac.tasks.list().at(-1),
    /** A call from outside, made by run.sh. how: "shell" or "script". */
    call(words, how = "shell", n = String(Date.now())) {
      const at = path.join(process.env.ISAAC_CALLS, n);
      const read = (end) =>
        fs.existsSync(at + end) && fs.readFileSync(at + end, "utf8").trim();
      fs.writeFileSync(at + ".new", `${how}\n${words}\n`);
      fs.renameSync(at + ".new", at + ".ask");
      return {
        ends: (ms) =>
          until("the end of the call", () => read(".code"), ms).then(
            (code) => ({ code: Number(code), says: read(".out") }),
          ),
        isOver: () => !!read(".code"),
        leave: () => process.kill(Number(read(".pid"))),
      };
    },
    mic,
    /** Holds everything on the clipboard in memory, unread, and puts it back. */
    keepClipboard() {
      const p = spawn(path.join(__dirname, "hand"), ["keep"]);
      return {
        ready: new Promise((resolve) => p.stdout.once("data", resolve)),
        back: () =>
          new Promise((resolve) => p.once("exit", resolve).stdin.end()),
      };
    },
    /** What every window of Isaac shows. */
    all: () =>
      Promise.all(
        BrowserWindow.getAllWindows().map(async (w) => [
          path.basename(w.webContents.getURL()).slice(0, 40),
          w.isVisible(),
          w.getBounds().height,
          (
            await w.webContents.executeJavaScript("document.body.innerText")
          ).slice(0, 300),
        ]),
      ),
    /** Types it into the bar and presses Enter. The demo window was in front. */
    async ask(text) {
      await mac.releaseAll(); // the last walk may have ended with a stop
      const went = await mac.apps.toFront(demo.pid);
      await until(
        "the demo window in front",
        async () => (await mac.apps.front())?.pid === demo.pid,
        3000,
      ).catch(async (error) => {
        // Names of apps only, never of windows.
        throw Error(
          `${error.message} ${JSON.stringify(went)}, but ${(await mac.apps.front())?.bundle}`,
        );
      });
      await pause(200);
      isaac.show.open();
      await bar.opens();
      return world.type(text);
    },
    /** Waits until the task with these words is over, or waits for a person. */
    rests: (text, ms) =>
      until(
        "the end of " + text,
        () =>
          world.task()?.request === text &&
          !["queued", "running"].includes(world.task().state),
        ms,
      ),
    /** Types it into the open bar. */
    async type(text) {
      await until("the keyboard", () =>
        bar.js("document.hasFocus() && document.activeElement?.id === 'text'"),
      );
      await bar.js(
        `(() => { const t = document.querySelector("#text"); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new InputEvent("input", { inputType: "insertText" })) })()`,
      );
      const at = Date.now();
      hand("key", 36);
      return at;
    },
  };
  let bad = 0;
  for (const [name, walk] of Object.entries(walks)) {
    const isSetUp = name.startsWith("setup");
    const only = (process.env.ISAAC_ONLY ?? "").split("|");
    if (!isSetUp && !only.some((o) => name.includes(o))) continue;
    const from = Date.now();
    try {
      await Promise.race([
        walk(world),
        pause(walk.patience ?? 30_000).then(() =>
          Promise.reject(Error("late")),
        ),
      ]);
      out(`ok    ${name} (${Date.now() - from} ms)`);
    } catch (error) {
      bad++;
      out(`WRONG ${name}: ${error.message}`);
      out("  task: " + JSON.stringify(world.task()));
      out("  bar: " + (await bar.text()));
      out("  asked last: " + net.calls.at(-1)?.text.slice(-1800));
      out("  demo: " + JSON.stringify(demo.seen.slice(-4)));
      await isaac.tasks.stop("button").catch(() => {});
      for (const c of ["no panel", "no mail", "focus name", "small"])
        demo.do(c);
      await pause(500);
      if (isSetUp) break;
    }
  }
  // Quitting with an open task must leave nothing that comes back.
  const note = path.join(app.getPath("userData"), "unfinished-work");
  if (!process.env.ISAAC_ONLY) {
    await isaac.tasks.stop("button");
    net.answer = () => new Promise(() => {});
    await world.ask("A task that is still open");
    await until("the open task", () => world.task().state === "running");
    await pause(500);
  }
  if ((process.env.ISAAC_ONLY || "door").includes("door")) {
    await isaac.personal.set("outside", true);
    await pause(500);
    world.call("A call that is still open", "shell", "quit");
    await world.question.opens();
  }
  process.on("exit", () => {
    const left = fs.existsSync(note) ? fs.readFileSync(note, "utf8") : "";
    if (left.includes("task-") && ++bad) out("WRONG quitting left " + left);
    out(bad ? `${bad} FAILED` : "ALL PASSED");
    fs.rmSync(folder, { recursive: true, force: true });
    demo.end();
  });
  out(`      accessibilitySupportEnabled ${app.accessibilitySupportEnabled}`);
  app.quit();
}
run().catch((error) => {
  out("FAILED " + error.stack);
  app.exit(1);
});
