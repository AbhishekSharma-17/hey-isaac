// Started programs, for real but without any permission. Skipped where the library is not built.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFile, execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const build = path.join(__dirname, "../../../native/mac/build");
const skip =
  process.platform !== "darwin"
    ? "only on a Mac"
    : !fs.existsSync(path.join(build, "isaac.node")) &&
      "not built, run native/mac/build.sh --library";
const mac = skip ? null : require("../../../app/isaac/mac").load();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** One that has ended keeps its number for a few milliseconds, as "Z". */
const alive = (pid) =>
  /^[^Z]/.test(
    spawnSync("/bin/ps", ["-o", "stat=", "-p", String(pid)]).stdout.toString(),
  );
const state = (pid) =>
  execFileSync("/bin/ps", ["-o", "stat=", "-p", String(pid)]).toString()[0];
async function output(options) {
  const run = await mac.program.start(options);
  const got = { out: "", err: "" };
  run.on((stream, text) => (got[stream] += text));
  return { end: await run.done, ...got };
}
async function numbers(run, count) {
  let text = "";
  run.on((_, t) => (text += t));
  for (let i = 0; i < 200; i++, await sleep(20)) {
    const n = text.split("\n").filter(Boolean).map(Number);
    if (n.length >= count) return n;
  }
  throw new Error(`only got ${JSON.stringify(text)}`);
}
// One child, one that left the group, and one that made itself fully independent.
const TREE = `use POSIX; $|=1; print "$$\\n";
if(!fork){print "$$\\n"; sleep 60; exit}
if(!fork){setpgrp(0,0); print "$$\\n"; sleep 60; exit}
if(!fork){POSIX::setsid(); if(fork){exit} print "$$\\n"; sleep 60; exit}
sleep 60`;

test("output, errors and the end code", { skip }, async () => {
  const r = await output({
    program: "/bin/sh",
    args: ["-c", "echo one; echo two >&2; exit 3"],
  });
  assert.deepEqual(r, { end: { code: 3 }, out: "one\n", err: "two\n" });
});

test(
  "inputs stay text, nothing in them becomes a command",
  { skip },
  async () => {
    const args = ["$(id)", "; rm x", "a b", "", "नमस्ते 🙂", '"'];
    const r = await output({
      program: "/usr/bin/printf",
      args: ["%s|", ...args],
    });
    assert.equal(r.out, args.join("|") + "|");
  },
);

test(
  "folder and environment: what was given, and nothing of Isaac's",
  { skip },
  async () => {
    process.env.ISAAC_TEST_SECRET = "test-1234";
    const own = await output({ program: "/usr/bin/env" });
    assert.match(own.out, /^PATH=/m);
    assert.ok(!own.out.includes("ISAAC_TEST_SECRET"));
    const given = await output({
      program: "/usr/bin/env",
      args: ["sh", "-c", "/bin/pwd; echo $A"],
      folder: "/usr/bin",
      env: { A: "ä=1", PATH: "/bin" },
    });
    assert.equal(given.out, "/usr/bin\nä=1\n");
  },
);

test(
  "input: a talk back and forth, in order, until it is ended",
  { skip },
  async () => {
    const run = await mac.program.start({ program: "/bin/cat", input: true });
    let got = "";
    run.on((_, t) => (got += t));
    // Not waited for on purpose: they must stay in order.
    const sent = ["one\n", "ä 🙂\n", "x".repeat(300_000) + "\n"];
    const answers = sent.map((t) => mac.program.write(run, t));
    const end = mac.program.end(run);
    for (const a of [...answers, end])
      assert.deepEqual(await a, { status: "done" });
    assert.deepEqual(await run.done, { code: 0 });
    assert.equal(got, sent.join(""));
    // Over, so nothing can go in any more. Ending it twice is no mistake.
    await assert.rejects(mac.program.write(run, "x"), {
      code: "not_available",
    });
    assert.deepEqual(await mac.program.end(run), { status: "done" });
  },
);

test("input: nothing hangs", { skip }, async () => {
  const without = await mac.program.start({
    program: "/bin/sleep",
    args: ["20"],
  });
  await assert.rejects(mac.program.write(without, "x"), {
    code: "bad_request",
  });
  await mac.program.stop(without);

  // It never reads. What doesn't fit is not half sent and then forgotten.
  const deaf = await mac.program.start({
    program: "/bin/sleep",
    args: ["20"],
    input: true,
  });
  const t = Date.now();
  const r = await mac.program.write(deaf, "x".repeat(1_000_000));
  assert.deepEqual([r.status, r.code], ["unsure", "timeout"]);
  assert.ok(Date.now() - t < 6000, `${Date.now() - t} ms`);
  await assert.rejects(mac.program.end(deaf), { code: "not_available" });
  await assert.rejects(mac.program.write(deaf, "x"), { code: "not_available" });
  await mac.program.stop(deaf);

  // It ends while text is on its way.
  const short = await mac.program.start({
    program: "/bin/sh",
    args: ["-c", "sleep 0.3"],
    input: true,
  });
  const late = await mac.program
    .write(short, "x".repeat(1_000_000))
    .catch((e) => e);
  assert.notEqual(late.status, "done");
  assert.deepEqual(await short.done, { code: 0 });
});

test("input: a stop reaches a text on its way", { skip }, async () => {
  const run = await mac.program.start({
    program: "/usr/bin/perl",
    args: ["-e", "sleep 2; local $/; print length(<STDIN>)"],
    input: true,
  });
  const text = mac.program.write(run, "x".repeat(300_000));
  const next = mac.program.write(run, "y").catch((e) => e);
  const end = mac.program.end(run).catch((e) => e);
  await sleep(300);
  await mac.releaseAll();
  const { status, code } = await text;
  assert.deepEqual([status, code], ["unsure", "stopped"]);
  assert.deepEqual(
    [(await next).code, (await end).code],
    ["not_available", "stopped"],
  );
  await mac.program.stop(run);

  await assert.rejects(mac.program.write(run, "a\ud83d"), {
    code: "bad_request",
  });
});

test("input: no program works on half a text", { skip }, async () => {
  const run = await mac.program.start({
    program: "/usr/bin/perl",
    args: ["-e", "sleep 6; local $/; print length(<STDIN>)"],
    input: true,
  });
  let got = "";
  run.on((_, t) => (got += t));
  // The first fits just so, the second comes too late.
  const first = mac.program.write(run, "x".repeat(65_536));
  const second = mac.program.write(run, "y").catch((e) => e);
  const end = mac.program.end(run).catch((e) => e);
  assert.deepEqual(await first, { status: "done" });
  assert.equal((await second).code, "timeout");
  assert.equal((await end).code, "not_available");
  await sleep(2000);
  assert.equal(got, "");
  await mac.program.stop(run);
});

test("input: ending waits for a slow text", { skip }, async () => {
  const run = await mac.program.start({
    program: "/usr/bin/perl",
    args: ["-e", "sleep 4; local $/; print length(<STDIN>)"],
    input: true,
  });
  let got = "";
  run.on((_, t) => (got += t));
  const text = mac.program.write(run, "x".repeat(300_000));
  assert.deepEqual(await mac.program.end(run), { status: "done" });
  assert.deepEqual(await text, { status: "done" });
  await run.done;
  assert.equal(got, "300000");
});

test("output waits while JavaScript is busy", { skip }, async () => {
  const run = await mac.program.start({
    program: "/usr/bin/perl",
    args: ["-e", 'print "x" x 1_000_000 for 1..200'],
    input: true,
  });
  let size = 0;
  run.on((_, t) => (size += t.length));
  const before = process.memoryUsage().rss;
  for (const t = Date.now(); Date.now() - t < 1500;);
  const more = (process.memoryUsage().rss - before) / 1e6;
  assert.ok(more < 60, `${more} MB more`);
  await run.done;
  assert.equal(size, 200_000_000);
});

test("with input, long output is not cut", { skip }, async () => {
  const run = await mac.program.start({
    program: "/usr/bin/perl",
    args: ["-e", 'print "x" x 6_000_000'],
    input: true,
  });
  let size = 0;
  run.on((_, t) => (size += t.length));
  await run.done;
  assert.equal(size, 6_000_000);
});

test(
  "owns: what Isaac started, also without parents, and nobody else",
  { skip },
  async () => {
    const run = await mac.program.start({
      program: "/usr/bin/perl",
      args: ["-e", TREE],
    });
    const family = await numbers(run, 4);
    for (const pid of family)
      assert.deepEqual(await mac.program.owns(pid), { ours: true }, `${pid}`);
    assert.deepEqual(await mac.program.owns(process.pid), { ours: true });
    // The one that started this test, and one that runs all the time.
    const finder = Number(
      execFileSync("/usr/bin/pgrep", ["-x", "Finder"]).toString(),
    );
    assert.deepEqual(await mac.program.owns(finder), { ours: false });
    // Here it shares macOS's mark with this test, so nobody can tell.
    assert.deepEqual(await mac.program.owns(process.ppid), { ours: null });
    await mac.program.stop(run);
    // It is gone, so nobody can tell.
    assert.deepEqual(await mac.program.owns(family[0]), { ours: null });
    await assert.rejects(mac.program.owns(0), { code: "bad_request" });
  },
);

test("letters cut in two between readings stay whole", { skip }, async () => {
  const r = await output({
    program: "/usr/bin/perl",
    args: [
      "-e",
      '$|=1; print "\\xc3"; select(undef,undef,undef,0.2); print "\\xa4\\n"',
    ],
  });
  assert.equal(r.out, "ä\n");
});

test(
  "endless output is cut and does not fill the memory",
  { skip },
  async () => {
    const run = await mac.program.start({ program: "/usr/bin/yes" });
    let size = 0;
    let last = "";
    run.on((_, t) => {
      size += t.length;
      last = t;
    });
    await sleep(1200);
    assert.ok(size > 3e6 && size < 4.2e6, `${size}`);
    assert.match(last, /left out/);
    assert.equal((await mac.program.stop(run)).status, "done");
    assert.deepEqual(await run.done, { signal: 15 });
  },
);

test(
  "a frozen program has not ended, and goes on afterwards",
  { skip },
  async () => {
    const run = await mac.program.start({
      program: "/bin/sh",
      args: ["-c", "while :; do echo x; sleep 0.05; done"],
    });
    let n = 0;
    let ended = false;
    run.on(() => n++);
    run.done.then(() => (ended = true));
    await sleep(300);
    await mac.program.freeze(run);
    await sleep(200);
    const before = n;
    await sleep(900);
    assert.deepEqual([n, ended], [before, false]);
    await mac.program.resume(run);
    await sleep(900);
    assert.ok(n > before + 5, `${n - before} lines after it went on`);
    await mac.program.stop(run);
    assert.deepEqual(await run.done, { signal: 15 });
  },
);

test(
  "macOS holds the program responsible for itself, not Isaac",
  { skip },
  async () => {
    // The program asks macOS who answers for it. For a normal child that is the app that started it.
    const script = `import ctypes,os
f=ctypes.CDLL(None).responsibility_get_pid_responsible_for_pid
print(f(os.getpid())==os.getpid())`;
    if (!fs.existsSync("/opt/homebrew/bin/python3")) return;
    const r = await output({
      program: "/opt/homebrew/bin/python3",
      args: ["-I", "-c", script],
    });
    assert.equal(r.out.trim(), "True");
    const normal = execFileSync("/opt/homebrew/bin/python3", [
      "-I",
      "-c",
      script,
    ]);
    assert.equal(normal.toString().trim(), "False");
  },
);

test(
  "freeze, resume and stop reach everything it started",
  { skip },
  async () => {
    const run = await mac.program.start({
      program: "/usr/bin/perl",
      args: ["-e", TREE],
    });
    const pids = await numbers(run, 4);
    const frozen = await mac.program.freeze(run);
    assert.deepEqual([frozen.status, frozen.frozen], ["done", 4]);
    assert.deepEqual(pids.map(state), ["T", "T", "T", "T"]);
    assert.equal((await mac.program.resume(run)).resumed, 4);
    assert.deepEqual(pids.map(state), ["S", "S", "S", "S"]);
    await mac.program.freeze(run); // stop must also work on a frozen one
    const stopped = await mac.program.stop(run);
    assert.deepEqual([stopped.status, stopped.running], ["done", 0]);
    assert.deepEqual(pids.map(alive), [false, false, false, false]);
    assert.deepEqual(await mac.program.stop(run), {
      status: "done",
      stopped: 0,
      running: 0,
    });
  },
);

test(
  "stop also ends one that refuses, and children left behind",
  { skip },
  async () => {
    const deaf = await mac.program.start({
      program: "/usr/bin/perl",
      args: [
        "-e",
        '$SIG{TERM}="IGNORE"; $|=1; print "$$\\n"; sleep 60 while 1',
      ],
    });
    const [pid] = await numbers(deaf, 1);
    assert.equal((await mac.program.stop(deaf)).status, "done");
    assert.equal(alive(pid), false);
    const gone = await mac.program.start({
      program: "/usr/bin/perl",
      args: [
        "-e",
        'use POSIX; $|=1; if(!fork){POSIX::setsid(); print "$$\\n"; sleep 60; exit} sleep 0.2; exit 0',
      ],
    });
    const [child] = await numbers(gone, 1);
    assert.deepEqual(await gone.done, { code: 0 });
    assert.equal(alive(child), true);
    assert.equal((await mac.program.stop(gone)).status, "done");
    assert.equal(alive(child), false);
    // The usual way to become a service: leave, become independent, leave again. The first program still runs.
    const service = await mac.program.start({
      program: "/usr/bin/perl",
      args: [
        "-e",
        'use POSIX; $|=1; if(!fork){POSIX::setsid(); if(fork){exit} print "$$\\n"; sleep 60; exit} sleep 60',
      ],
    });
    const [last] = await numbers(service, 1);
    assert.equal((await mac.program.stop(service)).status, "done");
    assert.equal(alive(last), false);
  },
);

test("wrong inputs start nothing", { skip }, async () => {
  const no = (o, code) => assert.rejects(mac.program.start(o), { code });
  await no({ program: "ls" }, "bad_request");
  await no({ program: "/bin/nothing-here" }, "not_found");
  await no({ program: "/bin" }, "not_found");
  await no({ program: "/bin/ls", folder: "/nothing-here" }, "not_found");
  await no({ program: "/bin/ls", args: ["a\0b"] }, "bad_request");
  await no({ program: "/bin/ls", env: { "A=B": "x" } }, "bad_request");
});

test("a start after the stop switch works", { skip }, async () => {
  await mac.releaseAll();
  assert.equal((await output({ program: "/usr/bin/true" })).end.code, 0);
});

test(
  "a start that was too late never runs, and nothing outlives Isaac",
  { skip },
  async () => {
    // Its own Node, because it ends itself.
    const mark = `${process.pid}.${Date.now() % 100000}`;
    const script = `
    const native = require(${JSON.stringify(path.join(build, "isaac.node"))});
    let good = 0, answers = 0;
    setTimeout(() => {}, 5000); // the library alone does not keep Node running
    native.start((j) => {
      const m = JSON.parse(j);
      if (!m.id || m.event) return;
      if (m.result?.pid) good++;
      if (++answers < 60) return;
      setTimeout(() => {
        const { stdout } = require("node:child_process").spawnSync("/usr/bin/pgrep", ["-f", "^/bin/sleep ${mark}"]);
        console.log(JSON.stringify({ good, running: stdout.toString().split("\\n").filter(Boolean).length }));
        process.exit(0);
      }, 300);
    });
    for (let i = 0; i < 60; i++)
      native.send(JSON.stringify({ id: i + 1, name: "program.start", limitMs: 1 + i, args: { program: "/bin/sleep", args: ["${mark}"] } }));`;
    const { stdout } = await promisify(execFile)(process.execPath, [
      "-e",
      script,
    ]);
    const { good, running } = JSON.parse(stdout);
    assert.equal(running, good);
    assert.ok(good > 0, "none was started at all");
    await sleep(200);
    await assert.rejects(
      promisify(execFile)("/usr/bin/pgrep", ["-f", `^/bin/sleep ${mark}`]),
      { code: 1 },
    );
  },
);

test(
  "a program that has ended can be stopped again, and nobody else is hit",
  { skip },
  async () => {
    const run = await mac.program.start({ program: "/usr/bin/true" });
    await run.done;
    await sleep(300);
    assert.equal((await mac.program.stop(run)).stopped, 0);
    assert.equal((await mac.program.freeze(run)).status, "done");
    await assert.rejects(mac.program.stop({ id: 99999 }), {
      code: "not_found",
    });
  },
);
