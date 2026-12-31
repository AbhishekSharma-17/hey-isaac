// Starts programs for Commands, and freezes, resumes and stops them with
// everything they started. On X11 nothing keeps such a program away from the
// screen and the keys. The setup says so (CMD-10).
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MARK, familyOf, markOf, processOf, send } = require("./family");
const { pause } = require("./input");
const { fault } = require("./x11");

const most = 4_000_000; // forwarded per stream, the rest is thrown away
const cut = "\n[the rest of the output was left out]\n";
const seldom = 1000; // ms between two looks at who belongs to a program

function basics() {
  const { username } = os.userInfo();
  return {
    HOME: os.homedir(),
    USER: username,
    LOGNAME: username,
    PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: process.env.LANG || "C.UTF-8",
    ...(process.env.TMPDIR && { TMPDIR: process.env.TMPDIR }),
    ...(process.env.SHELL && { SHELL: process.env.SHELL }),
  };
}
const isText = (value) => typeof value === "string" && !value.includes("\0");

function check({ program, args, folder, env, own }) {
  const fail = (code, message) => {
    throw fault(code, message);
  };
  if (!isText(program) || !program.startsWith("/"))
    fail("bad_request", "'program' must be a full path");
  if (!Array.isArray(args) || args.length > 2000 || !args.every(isText))
    fail("bad_request", "the program's inputs can't be used");
  if (args.join("").length > 200_000)
    fail("bad_request", "the program's inputs are too long");
  const names = Object.entries(env);
  if (!names.every(([k, v]) => k && isText(k) && !k.includes("=") && isText(v)))
    fail("bad_request", "'env' must be names with texts");
  if (
    !isText(folder) ||
    !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()
  )
    fail("not_found", "the folder is not there");
  try {
    fs.accessSync(program, fs.constants.X_OK);
    if (!fs.statSync(program).isFile()) throw Error("not a file");
  } catch {
    fail("not_found", "the program is not there or can't be started");
  }
  if (own.includes(fs.realpathSync(program)))
    fail("refused", "this is part of Isaac itself");
}

function createPrograms({ own = [fs.realpathSync(process.execPath)] } = {}) {
  const runs = new Map();
  const secret = randomUUID();
  let next = 1;
  let looking = null;

  // A child that makes itself independent is only seen while its parent lives.
  function look() {
    for (const run of runs.values()) {
      const family = familyOf(run);
      if (run.isOver && !family.length) runs.delete(run.id);
    }
    if (!runs.size) {
      clearInterval(looking);
      looking = null;
    }
  }
  const runOf = ({ id }) => {
    if (!Number.isInteger(id) || id < 1 || id >= next)
      throw fault("not_found", "this program was never started");
    return runs.get(id);
  };

  async function start(call, given) {
    const { program, args = [], folder = os.homedir(), env, input } = given;
    const all = env ?? basics();
    check({ program, args, folder, env: all, own });
    const mark = `${secret}-${next}`;
    call.mayAct();
    const child = spawn(program, args, {
      cwd: folder,
      env: { ...all, [MARK]: mark },
      detached: true, // a session of its own, so that all of it can be stopped
      stdio: [input ? "pipe" : "ignore", "pipe", "pipe"],
    });
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", (error) =>
        reject(fault("failed", `the program did not start: ${error.code}`)),
      );
    });
    call.sent = true;
    const { pid } = child;
    const run = {
      id: next++,
      pid,
      mark,
      child,
      began: processOf(pid)?.began ?? 0,
      seen: new Set(),
      talks: !!input,
      isOver: false,
    };
    runs.set(run.id, run);
    looking ??= setInterval(look, seldom).unref();
    child.stdin?.on("error", () => (run.isShut = true));
    return { id: run.id, pid, ...follow(run) };
  }
  function follow(run) {
    const { child } = run;
    const listeners = [];
    const early = [];
    const say = (stream, text) => {
      if (!text) return;
      if (listeners.length) for (const told of listeners) told(stream, text);
      else early.push([stream, text]);
    };
    for (const [stream, from] of [
      ["out", child.stdout],
      ["err", child.stderr],
    ]) {
      const decoder = new TextDecoder();
      let sum = 0;
      from.on("data", (more) => {
        const isFull = sum >= most && !run.talks;
        sum += more.length;
        if (isFull) return;
        say(stream, decoder.decode(more, { stream: true }));
        if (sum >= most && !run.talks) say(stream, cut);
      });
      from.on("end", () => say(stream, decoder.decode()));
      from.on("error", () => {});
    }
    const done = new Promise((resolve) => {
      child.once("exit", (code, signal) => {
        familyOf(run); // while the ones between are still there
        run.isOver = true;
        const finish = () =>
          resolve(signal ? { signal: os.constants.signals[signal] } : { code });
        // Something it left behind may hold the output open for ever.
        const late = setTimeout(finish, 500);
        child.once("close", () => {
          clearTimeout(late);
          finish();
        });
      });
    });
    return {
      done, // { code } or { signal }
      on: (listener) => {
        for (const [stream, text] of early.splice(0)) listener(stream, text);
        listeners.push(listener);
      },
    };
  }

  function talking(run) {
    if (!run || run.isOver)
      throw fault("not_available", "this program has ended");
    if (!run.talks)
      throw fault("bad_request", "this program was started without 'input'");
    if (run.isShut || run.isSpoiled)
      throw fault("not_available", "this program takes no more text");
    return run.child.stdin;
  }
  async function write(call, one, text) {
    if (typeof text !== "string" || !text.isWellFormed())
      throw fault("bad_request", "'text' is no whole text");
    const run = runOf(one);
    talking(run);
    // One text after the other. A half one would mix with the next.
    const mine = (run.line ?? Promise.resolve()).then(async () => {
      const into = talking(run);
      call.mayAct();
      call.sent = true;
      let isIn = false;
      into.write(text, () => (isIn = true));
      while (!isIn) {
        if (run.isShut) throw fault("not_available", "it takes no more text");
        if (call.isStopped() || call.left() < 200) {
          run.isSpoiled = true;
          throw call.isStopped()
            ? fault("stopped", "stopped by the user")
            : fault("timeout", "the program does not read its text");
        }
        await pause(5);
      }
      return { status: "done" };
    });
    run.line = mine.catch(() => {});
    return mine;
  }
  async function end(call, one) {
    const run = runOf(one);
    if (!run || run.isOver) return { status: "done" };
    await run.line;
    // After a stop a text may be missing, and it must not finish on the rest.
    call.mayAct();
    if (run.talks && run.isShut) return { status: "done" };
    talking(run).end();
    run.isShut = true;
    return { status: "done" };
  }

  /** Holds everything. A program can start another one meanwhile, so it looks again. */
  async function hold(run, call) {
    let family = familyOf(run);
    while (call.left() > 200) {
      const moving = family.filter((p) => !p.isHeld);
      if (!moving.length) break;
      const count = moving.filter((p) => send("SIGSTOP", p)).length;
      await pause(5);
      family = familyOf(run);
      if (!count) break; // the rest belongs to somebody else
    }
    const running = family.filter((p) => !p.isHeld).length;
    return { frozen: family.length - running, running };
  }
  async function freeze(call, one) {
    const run = runOf(one);
    if (!run) return { status: "done", frozen: 0, running: 0 };
    const held = await hold(run, call);
    return { status: held.running ? "unsure" : "done", ...held };
  }
  async function resume(call, one) {
    const run = runOf(one);
    const family = run ? familyOf(run).filter((p) => p.isHeld) : [];
    call.mayAct();
    const resumed = family.filter((p) => send("SIGCONT", p)).length;
    return { status: resumed === family.length ? "done" : "unsure", resumed };
  }
  /** Asks them to end, and after a moment makes them. */
  async function stop(call, one) {
    const run = runOf(one);
    if (!run) return { status: "done", stopped: 0, running: 0 };
    const first = familyOf(run);
    for (const p of first) if (send("SIGTERM", p)) send("SIGCONT", p);
    const soon = performance.now() + 1500;
    while (performance.now() < soon && familyOf(run).length) await pause(20);
    // Held first, so that none can start another one while the others end.
    while (call.left() > 200 && familyOf(run).length) {
      await hold(run, call);
      if (!familyOf(run).filter((p) => send("SIGKILL", p)).length) break;
      await pause(20);
    }
    const running = familyOf(run).length;
    return {
      status: running ? "unsure" : "done",
      stopped: Math.max(0, first.length - running),
      running,
    };
  }
  /**
   * Whether Isaac started it, at any distance. null: it is gone or keeps what it
   * was started with to itself. false is no proof: a program can leave its
   * parents between two looks and throw the mark away.
   */
  async function owns(pid) {
    if (!Number.isInteger(pid) || pid < 1)
      throw fault("bad_request", "'pid' must be a process number");
    if (pid === process.pid) return { ours: true };
    const one = processOf(pid);
    if (!one || one.isDead) return { ours: null };
    if (
      [...runs.values()].some((run) =>
        familyOf(run).some((p) => p.key === one.key),
      )
    )
      return { ours: true };
    const mark = markOf(pid);
    if (mark === null || processOf(pid)?.key !== one.key) return { ours: null };
    return { ours: mark.startsWith(secret) };
  }

  /** When Isaac quits, nobody could stop them any more. */
  function endAll() {
    for (const run of runs.values())
      for (let i = 0; i < 5; i++) {
        const family = familyOf(run);
        if (!family.length) break;
        for (const p of family) send("SIGKILL", p);
      }
  }
  return { end, endAll, freeze, owns, resume, start, stop, write };
}

module.exports = { createPrograms };
