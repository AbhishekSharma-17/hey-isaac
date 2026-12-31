// Builds program.c with this computer's compiler and talks to it. ISAAC_SANITIZE=1 builds it with the address
// and undefined-behaviour sanitizers.
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");

const native = path.join(__dirname, "../../../native/logins");
const compiler = process.env.CC || "cc";
const sanitize = process.env.ISAAC_SANITIZE === "1";
const skip =
  process.platform === "win32"
    ? "the logins file is for the Mac and Linux"
    : spawnSync(compiler, ["--version"]).status !== 0 &&
      "no C compiler here, so the logins file is not tested";

const results = [
  "ok",
  "no_file",
  "refused",
  "wrong_key",
  "no_slot",
  "exists",
  "changed",
  "busy",
  "full",
  "bad_input",
  "failed",
  "unsure",
];

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-logins-"));
process.on("exit", () =>
  fs.rmSync(temporary, { recursive: true, force: true }),
);
let folders = 0;
/** The name of a store's folder that isn't there yet. */
const newFolder = () => {
  const data = path.join(temporary, String(folders++));
  fs.mkdirSync(data);
  return path.join(data, "logins");
};

/** Programs that a failed test left running would keep the test run from ending. */
const running = new Set();
let over = false;
if (process.env.NODE_TEST_CONTEXT)
  after(() => {
    over = true;
    running.forEach((child) => child.kill("SIGKILL"));
  });

const built = {};
/** "plain" is the code as the app gets it, "hooked" can fail on purpose. */
function build(kind) {
  if (built[kind]) return built[kind];
  const out = path.join(temporary, kind);
  const hooked = kind === "hooked";
  const run = spawnSync(
    compiler,
    [
      ...["-std=c11", "-O2", "-g", "-Wall", "-Wextra", "-Werror"],
      ...(sanitize
        ? ["-fsanitize=address,undefined", "-fno-sanitize-recover=all"]
        : []),
      ...(hooked ? ["-DHOOKS"] : []),
      path.join(__dirname, "program.c"),
      ...["body.c", "monocypher.c", ...(hooked ? [] : ["store.c"])].map((f) =>
        path.join(native, f),
      ),
      ...(process.platform === "darwin" ? ["-framework", "Security"] : []),
      ...["-o", out],
    ],
    { encoding: "utf8" },
  );
  if (run.status !== 0) throw Error("does not compile:\n" + run.stderr);
  return (built[kind] = out);
}

const hex = (value) =>
  value === undefined || value === null
    ? "-"
    : Buffer.from(typeof value === "number" ? String(value) : value).toString(
        "hex",
      );

/** One running program. Orders wait for each other. */
function start(kind = "plain") {
  if (over) throw Error("the tests are over");
  const child = spawn(build(kind), { stdio: ["pipe", "pipe", "pipe"] });
  running.add(child);
  const waiting = [];
  let text = "";
  let errors = "";
  child.stdin.on("error", () => {});
  child.stderr.on("data", (d) => (errors += d));
  child.stdout.on("data", (d) => {
    text += d.toString("latin1");
    for (let end; (end = text.indexOf("\n")) >= 0;) {
      const [code, ...rest] = text.slice(0, end).split(" ");
      text = text.slice(end + 1);
      waiting.shift().resolve([Number(code), ...rest]);
    }
  });
  const ended = new Promise((resolve) =>
    child.on("close", (code, signal) => {
      running.delete(child);
      for (const { reject } of waiting.splice(0))
        reject(
          Object.assign(Error(`ended with ${code ?? signal}\n${errors}`), {
            code,
            errors,
          }),
        );
      resolve({ code, signal, errors });
    }),
  );
  // One order at a time: the program reads whole lines only.
  let last = Promise.resolve();
  const raw = (what, ...parts) =>
    (last = last
      .catch(() => {})
      .then(
        () =>
          new Promise((resolve, reject) => {
            if (child.exitCode !== null || child.signalCode)
              return reject(Error("has ended"));
            waiting.push({ resolve, reject });
            child.stdin.write([what, ...parts.map(hex)].join(" ") + "\n");
          }),
      ));
  const bytes = (word) => Buffer.from(word === "-" ? "" : word, "hex");
  const ask = async (what, ...parts) => {
    const [code, ...rest] = await raw(what, ...parts);
    return [results[code] ?? code, ...rest.map(bytes)];
  };
  const end = async () => {
    child.stdin.end();
    const how = await ended;
    // The sanitizers speak only through this.
    if (how.code !== 0) throw Error(`ended with ${how.code}\n${how.errors}`);
  };
  return { raw, ask, end, ended, kill: () => child.kill("SIGKILL") };
}

/** Runs `job` with a program of its own, which must end without a complaint. */
const using = (kind, job) => async () => {
  const program = start(kind);
  try {
    if (kind === "hooked") await program.raw("cost", 8);
    await job(program);
    await program.end();
  } finally {
    program.kill();
  }
};

module.exports = { skip, sanitize, native, start, using, newFolder };
