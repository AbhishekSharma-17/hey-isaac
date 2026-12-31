// Commands on this computer, but only inside a temporary folder: a home with
// pretend tools, one git project, and programs that are really started.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCommands } = require("../../../app/isaac/commands");
const { disk } = require("../../../app/isaac/commands/places");
const { startAsAdmin } = require("../../../app/isaac/mac/admin");
const { part } = require("../../../app/isaac/parts");
const { pretend } = require("../pretend/part");

/**
 * isaac-admin without macOS: the program starts as this user. password() stands
 * for macOS' window and gives "ready", "cancelled", "refused" or "failed 1".
 */
function pretendHelper(program, password) {
  return {
    async start({ args: [mark, folder, file, ...args], env }) {
      const listeners = [];
      const tell = (stream, text) => {
        for (const f of listeners) f(stream, text);
      };
      const { promise: done, resolve: end } = Promise.withResolvers();
      setImmediate(async () => {
        const word = await password();
        tell("err", `${mark} ${word}\n`);
        if (word !== "ready") end({ code: 1 });
      });
      let inner;
      return {
        id: "admin",
        pid: 4_000_001,
        done,
        on: (f) => listeners.push(f),
        async go() {
          inner = await program.start({ program: file, args, folder, env });
          tell("err", `${mark} started\n`);
          inner.on((_, text) => tell("out", text));
          inner.done.then(end);
        },
        async end() {
          if (inner) await program.stop(inner);
          end({ signal: "SIGTERM" });
          return { status: "done" };
        },
      };
    },
    write: (run, text) => (assert.equal(text, "go\n"), run.go()),
    stop: (run) => run.end(),
  };
}

/** The part of native/mac that starts programs, for tests. */
function realPrograms(more = [], password = () => "ready") {
  const starts = [];
  const supported = ["program.start", "program.write", ...more];
  const signal = (name) => async (run) => {
    if (run.id === "admin") return run.end();
    try {
      process.kill(-run.pid, name);
    } catch {}
    return { status: "done" };
  };
  const program = {
    async start(options) {
      starts.push(options);
      const { program, args, folder, env, input } = options;
      assert.ok(path.isAbsolute(program) && env, "a full path and an env");
      const child = spawn(program, args, {
        cwd: folder,
        env,
        detached: true,
        stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
      });
      const heard = [];
      const listeners = [];
      for (const [stream, from] of [
        ["out", child.stdout],
        ["err", child.stderr],
      ])
        from.setEncoding("utf8").on("data", (text) => {
          heard.push([stream, text]);
          for (const f of listeners) f(stream, text);
        });
      await new Promise((resolve, reject) => {
        child.on("spawn", resolve);
        child.on("error", reject);
      });
      return {
        id: child.pid,
        pid: child.pid,
        child,
        done: new Promise((resolve) =>
          child.on("close", (code, signal) =>
            resolve(signal ? { signal } : { code }),
          ),
        ),
        on: (listener) => {
          for (const h of heard) listener(...h);
          listeners.push(listener);
        },
      };
    },
    freeze: signal("SIGSTOP"),
    resume: signal("SIGCONT"),
    stop: signal("SIGKILL"),
    write: async (run, text) => {
      run.child.stdin.write(text);
      return { status: "done" };
    },
    end: async (run) => {
      run.child.stdin.end();
      return { status: "done" };
    },
  };
  // The real function of the Mac library, so that its needs are tested here too.
  program.startAsAdmin = (options) =>
    startAsAdmin(pretendHelper(program, password), options);
  return { supports: (name) => supported.includes(name), program, starts };
}

// Electron's safeStorage. Another program can't make text that it opens.
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from("ours:" + text),
  decryptString: (closed) => {
    const text = closed.toString();
    if (!text.startsWith("ours:")) throw Error("Not ours");
    return text.slice(5);
  },
};
const task = (more) => ({
  id: "t1",
  epoch: 1,
  request: "Test",
  corrections: [],
  state: "running",
  lock: "none",
  needs: [],
  results: [],
  from: "you",
  steps: [],
  ...more,
});

/** machine(t, { tools: { gh: "node code" }, answer, waitMs, more }) */
function machine(
  t,
  {
    tools = {},
    answer = "yes",
    waitMs,
    more,
    settings,
    password,
    mayLeave,
  } = {},
) {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "isaac-commands-")),
  );
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const shop = path.join(home, "code/webshop");
  const bin = path.join(home, ".local/bin");
  const data = path.join(home, "data/Isaac");
  fs.mkdirSync(shop, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  for (const [name, code] of Object.entries(tools))
    fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\n${code}`, {
      mode: 0o755,
    });
  const git = (...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd: shop,
      env: { HOME: home, PATH: "/usr/bin:/bin" },
      encoding: "utf8",
    });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  fs.writeFileSync(path.join(shop, "cart.js"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "First");

  let all = [task()];
  const tasks = pretend("tasks", { list: () => all, mayAct: () => true });
  const gate = pretend("gate", {
    ask: (question) => ({
      askId: "a",
      answer: typeof answer === "function" ? answer(question) : answer,
      by: "click",
      startedAt: 0,
      endedAt: 1,
    }),
  });
  const chosen = { commands: true, ...settings };
  const personal = pretend("personal", { get: (key) => chosen[key] });
  const computer = realPrograms(more, password);
  // Programs of the same name on this computer must not get in the way, and
  // the real npm must never start.
  const isPackaged = (file) =>
    (/^\/(?:opt|usr\/local|snap)\//.test(file) && file !== process.execPath) || // the Node of the tests may be there
    (!file.startsWith(home) &&
      ["npm", ...Object.keys(tools)].includes(path.basename(file)));
  const started = new Set();
  const made = createCommands({
    computer,
    tasks,
    gate,
    personal,
    storage,
    started,
    mayLeave: mayLeave ?? (async () => true),
    folder: data,
    own: { app: path.join(home, "Isaac.app"), data },
    home,
    disk: { ...disk, real: async (f) => (isPackaged(f) ? null : disk.real(f)) },
    ...(waitMs && { waitMs }),
  });
  // With every message checked against contracts.js.
  const commands = part("commands", made);
  const lines = [];
  commands.on("progress", (p) => lines.push(p.text));
  const command = (program, args = [], rest) => ({
    program,
    args,
    folder: shop,
    why: "Test",
    ...rest,
  });
  return {
    ...{
      bin,
      chosen,
      commands,
      computer,
      data,
      gate,
      git,
      home,
      lines,
      shop,
      started,
      tasks,
    },
    command,
    /** Judges and runs, as the gate does after a yes. */
    async run(program, args, { lasts, ...rest } = {}) {
      const c = command(program, args, rest);
      const judged = await commands.judge(c);
      const result = await commands.run(c, { taskId: "t1", epoch: 1, lasts });
      return { judged, ...result };
    },
    write: (name, text) => {
      const file = path.join(shop, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, { mode: 0o755 });
    },
    change(patch) {
      all = patch ? [task(patch)] : [];
      tasks.tell("change", all);
    },
    until: async (test) => {
      for (let i = 0; i < 400; i++) {
        if (await test()) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.fail("waited too long for " + test);
    },
  };
}

module.exports = { machine, storage };
