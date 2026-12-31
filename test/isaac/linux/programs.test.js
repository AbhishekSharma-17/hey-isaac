// Started programs, for real, with what everything of them does. No screen needed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const { createTurns } = require("../../../app/isaac/linux");
const { createPrograms } = require("../../../app/isaac/linux/programs");
const { processOf } = require("../../../app/isaac/linux/family");

const skip = process.platform !== "linux" && "only on Linux";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const env = { PATH: "/usr/bin:/bin" };
function setUp(t) {
  const programs = createPrograms();
  const turns = createTurns({ letGo() {} });
  t.after(() => programs.endAll());
  const run = (name) => (one, more) =>
    turns.run("program." + name, (call) => programs[name](call, one, more));
  return {
    halt: turns.halt,
    owns: programs.owns,
    ...Object.fromEntries(
      ["start", "write", "end", "freeze", "resume", "stop"].map((name) => [
        name,
        run(name),
      ]),
    ),
  };
}
const shell = (script, more) => ({
  ...{ program: "/bin/sh", args: ["-c", script], env, ...more },
});
/** Everything it says, and how it ended. */
async function whole(run) {
  const said = { out: "", err: "" };
  run.on((stream, text) => (said[stream] += text));
  return { ...(await run.done), ...said };
}
async function numbers(run, count) {
  let text = "";
  run.on((_, more) => (text += more));
  for (let n = 0; n < 200; n++, await sleep(20)) {
    const found = text.split("\n").filter(Boolean).map(Number);
    if (found.length >= count) return found;
  }
  throw Error(`only got ${JSON.stringify(text)}`);
}
const isAlive = (pid) => {
  const one = processOf(pid);
  return !!one && !one.isDead;
};
// One child, one in a group of its own, and one that left everybody.
const tree = `echo $$
sh -c 'echo $$; sleep 60' &
setsid sh -c 'echo $$; sleep 60' &
(setsid sh -c 'echo $$; sleep 60' &)
sleep 60`;

test("CMD-1 PLT-2 what a program says and how it ends", { skip }, async (t) => {
  const { start } = setUp(t);
  const said = await whole(
    await start(shell("echo one; echo two >&2; exit 3")),
  );
  assert.deepEqual(said, { code: 3, out: "one\n", err: "two\n" });
});

test("PLT-2 inputs stay text, no shell reads them", { skip }, async (t) => {
  const { start } = setUp(t);
  const args = ["$(id)", "; rm x", "a b", "", "नमस्ते 🙂", '"'];
  const run = await start({
    program: "/usr/bin/printf",
    args: ["%s|", ...args],
    env,
  });
  assert.equal((await whole(run)).out, args.join("|") + "|");
});

test(
  "PLT-2 a program gets only the environment it is given",
  { skip },
  async (t) => {
    process.env.ISAAC_TEST_SECRET = "hidden";
    t.after(() => delete process.env.ISAAC_TEST_SECRET);
    const { start } = setUp(t);
    const given = { program: "/usr/bin/env" };
    const { out } = await whole(await start({ ...given, env: { A: "1" } }));
    assert.match(out, /^A=1$/m);
    const names = (text) => text.match(/^\w+/gm).toSorted();
    assert.deepEqual(names(out), ["A", "ISAAC_RUN"]);
    assert.doesNotMatch((await whole(await start(given))).out, /hidden/);
  },
);

test(
  "PLT-2 what can’t be started is refused before anything runs",
  { skip },
  async (t) => {
    const { start, halt } = setUp(t);
    const refused = (given, code) =>
      assert.rejects(Promise.resolve(start(given)), { code });
    await refused({ program: "sh" }, "bad_request");
    await refused({ program: "/bin/sh", args: ["a\0b"] }, "bad_request");
    await refused(shell("true", { folder: "/not/there" }), "not_found");
    await refused({ program: "/etc/hostname" }, "not_found");
    await refused({ program: process.execPath, env }, "refused");
    const late = createTurns({ letGo() {} });
    const programs = createPrograms();
    await assert.rejects(
      late.run("program.start", (call) => {
        late.halt();
        return programs.start(call, shell("true"));
      }),
      { code: "stopped" },
    );
    halt();
  },
);

test(
  "CTL-1 PLT-2 stop ends a program with all its children",
  { skip },
  async (t) => {
    const { start, stop } = setUp(t);
    const run = await start(shell(tree));
    const all = await numbers(run, 4);
    assert.ok(all.every(isAlive));
    const { status, running } = await stop(run);
    assert.deepEqual({ status, running }, { status: "done", running: 0 });
    assert.deepEqual(all.filter(isAlive), []);
  },
);

test(
  "CTL-1 PLT-2 one that ignores the friendly request ends too",
  { skip },
  async (t) => {
    const { start, stop } = setUp(t);
    const run = await start(
      shell("trap '' TERM; echo $$; while :; do sleep 1; done"),
    );
    const [pid] = await numbers(run, 1);
    assert.equal((await stop(run)).status, "done");
    assert.ok(!isAlive(pid));
  },
);

test(
  "CTL-1 PLT-2 freeze holds all of them, and resume lets them go on",
  { skip },
  async (t) => {
    const { start, freeze, resume } = setUp(t);
    const run = await start(shell(tree));
    const all = await numbers(run, 4);
    const held = () => all.filter((pid) => processOf(pid)?.isHeld).length;
    assert.equal((await freeze(run)).status, "done");
    assert.equal(held(), 4);
    assert.equal((await resume(run)).status, "done");
    for (let n = 0; held() && n < 50; n++) await sleep(10);
    assert.equal(held(), 0);
  },
);

test(
  "CMD-10 PLT-2 Isaac knows the programs it started, at any distance",
  { skip },
  async (t) => {
    const { start, stop, owns } = setUp(t);
    const run = await start(shell(tree));
    const all = await numbers(run, 4);
    for (const pid of [process.pid, ...all])
      assert.deepEqual(await owns(pid), { ours: true }, String(pid));
    const stranger = spawn("/bin/sleep", ["60"]);
    t.after(() => stranger.kill());
    await sleep(50); // until it is /bin/sleep and no longer a copy of this process
    assert.deepEqual(await owns(stranger.pid), { ours: false });
    await stop(run);
    assert.deepEqual(await owns(all[0]), { ours: null }, "it is gone");
  },
);

test(
  "CMD-10 PLT-2 a number that is used again is not the old program",
  { skip },
  () => {
    const { send } = require("../../../app/isaac/linux/family");
    const stranger = spawn("/bin/sleep", ["60"]);
    const now = processOf(stranger.pid);
    assert.equal(send("SIGKILL", { ...now, key: `${now.pid}:1` }), false);
    assert.ok(isAlive(stranger.pid));
    assert.equal(send("SIGKILL", now), true);
  },
);

test(
  "PLT-2 a program with input reads text after text until its end",
  { skip },
  async (t) => {
    const { start, write, end } = setUp(t);
    const run = await start({ program: "/bin/cat", env, input: true });
    const said = whole(run);
    await Promise.all([write(run, "one\n"), write(run, "zwei 🙂\n")]);
    assert.equal((await end(run)).status, "done");
    assert.deepEqual(await said, { code: 0, out: "one\nzwei 🙂\n", err: "" });
    await assert.rejects(write(run, "late"), { code: "not_available" });
    await assert.rejects(write({ id: 99 }, "x"), { code: "not_found" });
  },
);

test("CTL-1 PLT-2 no text goes in after a stop", { skip }, async (t) => {
  const programs = createPrograms();
  t.after(() => programs.endAll());
  const turns = createTurns({ letGo() {} });
  const run = await turns.run("program.start", (call) =>
    programs.start(call, { program: "/bin/cat", env, input: true }),
  );
  await assert.rejects(
    turns.run("program.write", (call) => {
      turns.halt();
      return programs.write(call, run, "x");
    }),
    { code: "stopped" },
  );
});

test(
  "PLT-2 too much output is cut and the program still ends",
  { skip },
  async (t) => {
    const { start } = setUp(t);
    const run = await start(shell("head -c 9000000 /dev/zero | tr '\\0' x"));
    const { out, code } = await whole(run);
    assert.equal(code, 0);
    assert.ok(out.length < 4_200_000);
    assert.match(out, /the rest of the output was left out/);
  },
);

test("PLT-2 /proc is read right for a name with brackets", { skip }, (t) => {
  const folder = fs.mkdtempSync(require("node:os").tmpdir() + "/isaac-");
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const file = `${folder}/a) S 1 (b`;
  fs.copyFileSync("/bin/sleep", file);
  const child = spawn(file, ["60"]);
  t.after(() => child.kill());
  const group = execFileSync("ps", ["-o", "ppid=", "-p", String(child.pid)]);
  assert.equal(processOf(child.pid).parent, Number(group));
  assert.equal(processOf(child.pid).parent, process.pid);
});
