// Commands: one tool that starts a program directly, without a shell (CMD-1).
// The judge sorts, the gate asks, and only then run() starts anything.
const { homedir } = require("node:os");
const path = require("node:path");
const { createAdmin } = require("./admin");
const { createClaude } = require("./claude");
const { briefing, createTools, linuxNote } = require("./tools");
const { changes } = require("./known");
const { createJobs } = require("./jobs");
const { createJudge } = require("./judge");
const { createList } = require("./list");
const { createPlaces, disk: realDisk, inside } = require("./places");
const { fingerprint, repository } = require("./git");
const { hardened, isDeep, readsOnly } = require("./reading");
const { nameOf } = require("./pieces");
const { surroundings } = require("./surroundings");

const patience = 120_000; // CMD-13
const remembered = 200;
const refused = (message) => ({
  status: "refused",
  via: "command",
  ms: 0,
  message,
});
const lookFirst =
  "Check what it already changed before you try another way, and don’t run it again.";

/** Runs without a question. */
const isFree = (kind) => ["reads", "allowed"].includes(kind);

/**
 * createCommands({ computer, tasks, gate, personal, storage, folder, own })
 * storage: Electron's safeStorage. folder: where the signed list lies, inside
 * Isaac's data folder. own: { app, data }, the paths nobody may touch.
 * started: a Set of the process numbers that Isaac started. Outside needs it.
 * mayLeave: of logins. What a program prints may come from the clipboard (PWD-8).
 */
function createCommands({
  computer,
  tasks,
  gate,
  personal,
  storage,
  folder,
  own,
  mayLeave,
  started = new Set(),
  home = homedir(),
  disk = realDisk,
  waitMs = patience,
}) {
  const listeners = { progress: new Set(), ended: new Set() };
  const tell = (taskId, text) => {
    // Without a task there is no line to show it on.
    if (taskId && text)
      for (const hear of listeners.progress) hear({ taskId, text });
  };
  let barrier = computer.supports("program.start"); // CMD-10
  const isOn = () => {
    try {
      return barrier && personal.get("commands") === true;
    } catch {
      return false;
    }
  };
  const places = createPlaces({ home, disk });
  const list = createList({ folder, storage });
  const { judge } = createJudge({ places, list, own, isOn });
  const jobs = createJobs({ computer, tasks, started, tell });
  const tools = createTools({ jobs, places });
  const admin = createAdmin({ computer, jobs, places, tasks, waitMs });
  const claude = createClaude({
    computer,
    tasks,
    gate,
    jobs,
    places,
    judge,
    tell,
  });

  // What the gate last heard about a command, so that run() notices a change.
  const said = new Map();
  const beside = new Map(); // key -> null while it runs, then its Result
  const unsure = new Set(); // CMD-14: never twice
  const done = []; // lines for the briefing about jobs that ended beside the work
  const keyOf = ({ program, args, folder, line }) =>
    JSON.stringify([program, args, folder, line ?? null]);

  /** What to start for this command: { program, args, folder, env }. */
  async function plan(command, judged) {
    const { program, args, line } = command;
    const dirs = await places.dirs();
    const reads = Boolean(judged.reads);
    const env = surroundings({ home, dirs, reads, repo: judged.repo });
    if (line)
      return {
        program: "/bin/sh",
        args: ["-c", line],
        folder: command.folder,
        env,
      };
    const name = nameOf(program);
    // The words were checked for exactly this program and this folder.
    if (judged.found)
      return {
        program: judged.found.path,
        args: reads ? hardened(name, args) : args,
        folder: judged.folder,
        env,
      };
    const found = await places.find(
      program.includes("/") ? path.resolve(command.folder, program) : program,
    );
    const folder = judged.folder ?? command.folder;
    return found && { program: found.path, args, folder, env };
  }

  /** The tool's own check (CMD-14): true, false, or null if there is none. */
  async function agrees(command, printed, taskId) {
    if (command.line) return null;
    const name = nameOf(command.program);
    const known = changes(name, command.args);
    if (known?.ends) return true;
    if (!known?.check) return known?.own ? false : null;
    const check = known.check(command.args);
    if (!check) return null;
    const [program, args, test] = check;
    const found = await places.find(program);
    const where = await places.actual(command.folder);
    // npm may ask for its list here, because this shows nobody what it says.
    if (!found || !(program === "npm" || readsOnly(program, args)))
      return false;
    const env = surroundings({
      home,
      dirs: await places.dirs(),
      reads: true,
      repo: (await repository(where, places)) ?? {},
    });
    const look = await jobs.start(
      {
        program: found.path,
        args: hardened(program, args),
        folder: where,
        env,
      },
      { taskId, name: program, reads: true },
    );
    const { code } = await look.ended;
    return code === 0 && test(look.output(), printed);
  }

  async function conclude(command, judged, process, taskId) {
    const { code, signal } = await process.ended.catch(() => ({}));
    const reads = Boolean(judged.reads);
    // The command only got a file with keys, but it may have shown them.
    const output = judged.secret ? "" : process.output();
    const data = {
      output,
      ...(code !== undefined && { code }),
      ...(judged.secret && { hidden: true }),
    };
    const result = (status, message) => ({
      status,
      via: "command",
      from: "output",
      data,
      message,
    });
    if (process.job.stopped)
      return reads
        ? result("failed", "It was stopped.")
        : result(
            "unsure",
            `It was stopped, and part of it may have happened. ${lookFirst}`,
          );
    // Isaac lost sight of it.
    if (code === undefined && !signal)
      return result(
        reads ? "failed" : "unsure",
        `Isaac can’t tell how it ended. ${lookFirst}`,
      );
    if (code !== 0) {
      if (reads && command.program.endsWith("grep") && code === 1)
        return result(
          "done",
          isDeep(command.args)
            ? "Nothing was found. Files whose names say that they hold keys were left out."
            : "Nothing was found.",
        );
      const how =
        code === undefined
          ? `It was ended by ${signal}.`
          : `It ended with the error code ${code}.`;
      return result("failed", reads ? how : `${how} ${lookFirst}`);
    }
    if (reads) return result("done");
    const good = await agrees(command, process.output(), taskId).catch(
      () => false,
    );
    if (good) return result("done");
    if (good === null)
      return {
        ...result(
          "done",
          "The program says it worked. Isaac has no check of its own for it.",
        ),
        data: { ...data, checked: false },
      };
    return result(
      "unsure",
      `The program says it worked, but Isaac couldn’t confirm it. ${lookFirst}`,
    );
  }

  /** Without what it printed, if a password that was just filled in may be in it. */
  async function searched(result, from) {
    const { output, screenStep, ...rest } = result.data;
    const texts = [output, screenStep].filter(Boolean);
    if (await mayLeave({ app: null, at: from, texts })) return result;
    const says =
      "What it printed may hold a password that was just filled in, so it isn’t shown.";
    return {
      ...result,
      data: { ...rest, output: "", hidden: true },
      message: [result.message, says].filter(Boolean).join(" "),
    };
  }

  /** Waits two minutes. After that the job goes on beside the other work. */
  async function follow(process, concluded, { taskId, key }) {
    const began = Date.now();
    const ended = concluded.then((r) => searched(r, began));
    const result = ended.then((r) => {
      if (r.status === "unsure") unsure.add(key);
      return r;
    });
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs, null);
    });
    const early = await Promise.race([result, late]);
    clearTimeout(timer);
    if (early) return early;
    process.job.beside = true;
    beside.set(key, null);
    const name = process.job.name;
    tell(taskId, `“${name}” keeps running beside your other work.`);
    result.then((r) => {
      beside.set(key, r);
      const how =
        { done: "is done", failed: "failed" }[r.status] ??
        "ended, but it isn’t sure if it worked";
      tell(taskId, `“${name}” ${how}.`);
      done.push(`“${name}” ${how}.`);
      if (done.length > 10) done.shift();
      const message = [`“${name}” ${how}.`, r.message]
        .filter(Boolean)
        .join(" ");
      const ended = { ...r, message, ms: Date.now() - began };
      if (taskId) for (const hear of listeners.ended) hear(taskId, ended);
    });
    return running(name);
  }
  // The same command again gives the result too, and starts nothing twice.
  const running = (name) => ({
    status: "running",
    via: "command",
    message: `“${name}” is still running beside the other work. Go on with something else and don’t start it again. You will be told how it ended.`,
  });

  async function start(command, judged, options) {
    const { taskId, epoch, mayStart } = options;
    const name = [nameOf(command.program), command.args[0]]
      .filter((w) => w && !w.startsWith("-") && w.length < 30)
      .join(" ");
    const what = await plan(command, judged);
    if (!what)
      return {
        status: "failed",
        via: "command",
        message: `“${command.program}” isn’t installed.`,
      };
    const label = command.line ? "a script" : name;
    if (judged.kind !== "admin" || nameOf(command.program) === "osascript") {
      const reads = Boolean(judged.reads);
      const process = await jobs.start(what, {
        taskId,
        name: label,
        reads,
        mayStart,
      });
      return follow(
        process,
        conclude(command, judged, process, taskId),
        options,
      );
    }

    const { process, plain, result } = await admin.start(
      { ...command, folder: judged.folder },
      { taskId, epoch, name: label, mayStart, env: what.env },
    );
    if (result) return result;
    return follow(process, conclude(plain, judged, process, taskId), options);
  }

  async function run(command, { taskId, epoch, lasts } = {}) {
    const key = JSON.stringify([taskId ?? null, keyOf(command)]);
    if (beside.has(key)) {
      const result = beside.get(key);
      if (result && result.status !== "unsure") beside.delete(key);
      return result ?? running(nameOf(command.program));
    }
    if (unsure.has(key))
      return refused(
        `This already ran, and it isn’t sure if it worked. ${lookFirst}`,
      );
    const before = said.get(keyOf(command));
    const judged = await judge(command);
    if (judged.kind === "refuse") return refused(judged.says);
    // Nobody was asked, but now somebody has to be.
    if (
      !before ||
      (isFree(before.kind) && !isFree(judged.kind)) ||
      (judged.kind === "admin" &&
        (before.kind !== "admin" || before.folder !== judged.folder))
    )
      return refused("Something about this command changed. Ask for it again.");
    if (lasts === "always" && judged.entry) {
      const print = await fingerprint(
        await repository(judged.entry.folder, places),
        places,
      );
      // Not saved means only that the question comes again.
      if (print) await list.add({ ...judged.entry, print }).catch(() => {});
    }
    if (judged.job) {
      const { process, result } = await claude.work(command, { taskId, epoch });
      return process ? follow(process, result, { taskId, key }) : result;
    }
    // Without a task there is nothing that could be stopped.
    const mayStart = taskId && (() => tasks.mayAct({ taskId, epoch }));
    return start(command, judged, { taskId, epoch, key, mayStart });
  }

  return {
    async judge(command) {
      const judged = await judge(command);
      said.delete(keyOf(command));
      said.set(keyOf(command), judged);
      if (said.size > remembered) said.delete(said.keys().next().value);
      const { kind, says, remember, folder } = judged;
      return { kind, says, remember, ...(kind === "admin" && { folder }) };
    },
    async run(command, options) {
      const from = Date.now();
      try {
        const result = await run(command, options);
        const { message = "" } = result;
        return { ...result, message, ms: Date.now() - from };
      } catch (error) {
        // Then macOS would count the program as a part of Isaac (CMD-10).
        if (error.code === "not_available") barrier = false;
        const ms = Date.now() - from;
        if (error.code === "stopped")
          return { ...refused("This task was stopped or changed."), ms };
        // The answer came too late, but the program may be running.
        if (error.code === "timeout") {
          unsure.add(JSON.stringify([options?.taskId ?? null, keyOf(command)]));
          return {
            ...refused(`Isaac can’t tell if the program started. ${lookFirst}`),
            status: "unsure",
            ms,
          };
        }
        return {
          ...refused("The program couldn’t be started."),
          status:
            error.code === "refused" || error.code === "not_available"
              ? "refused"
              : "failed",
          ms,
        };
      }
    },
    // While the tool is off, nothing is started for this.
    tools: () => tools.list(isOn()),
    /** While macOS asks for the password, typing sounds aren't a "wait". */
    asksPassword: admin.asksPassword,
    brief: (found) => (isOn() ? briefing(found, done) : ""),
    allowed: async () =>
      (await list.read()).map(({ id, folder, kind }) => ({ id, folder, kind })),
    async allow(chosen) {
      const real = await places.disk.real(chosen);
      if (!real || (await places.disk.kind(real)) !== "folder")
        throw Error("This folder isn’t there.");
      const parts = [home, own.app, own.data].filter(Boolean);
      if (parts.some((p) => inside(p, real) || (p !== home && inside(real, p))))
        throw Error(
          "This folder holds too much. Choose the folder of one project.",
        );
      await list.add({ folder: real, kind: "folder" });
    },
    remove: (id) => list.remove(id),
    on(event, listener) {
      if (!Object.hasOwn(listeners, event))
        throw Error(`There is no event ${event}`);
      listeners[event].add(listener);
      return () => listeners[event].delete(listener);
    },
  };
}

module.exports = { createCommands, linuxNote, patience };
