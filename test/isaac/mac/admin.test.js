// Nothing here opens macOS's password window: a pretend helper says what the real one says.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { startAsAdmin } = require("../../../app/isaac/mac/admin");

const mac = path.join(__dirname, "../../../native/mac");
const helper = path.join(mac, "build/isaac-admin");

/** play({ say, end, mark, heard }) is the helper. */
const computer = (play) => {
  const seen = { starts: [], written: [], stopped: 0 };
  return {
    seen,
    start: async (options) => {
      seen.starts.push(options);
      const listeners = [];
      let end;
      const done = new Promise((resolve) => (end = resolve));
      const say = (...a) => listeners.forEach((f) => f(...a));
      seen.end = end;
      setImmediate(() => play({ say, end, mark: options.args[0], seen }));
      return { id: 1, pid: 2, done, on: (f) => listeners.push(f) };
    },
    write: async (run, text) => {
      seen.written.push(text);
      seen.heard?.();
    },
    stop: async () => {
      seen.stopped++;
      seen.end({ signal: "SIGTERM" });
    },
  };
};
const want = {
  program: "/bin/cat",
  args: ["a b", "$x"],
  folder: "/tmp",
  mayStart: () => true,
};

test("CMD-8 it answers after the password, and loses no output", async () => {
  const m = computer(({ say, end, mark, seen }) => {
    seen.heard = async () => {
      say("err", `${mark} started\n`);
      say("out", "one");
      await new Promise(setImmediate);
      say("out", "two");
      end({ code: 3 });
    };
    say("err", `noise\n${mark} rea`);
    say("err", "dy\n");
  });
  const run = await startAsAdmin(m, want);
  let out = "";
  run.on((stream, text) => (out += stream + ":" + text + " "));
  assert.deepEqual(await run.done, { code: 3 });
  assert.equal(out, "out:one out:two ");
  assert.deepEqual(m.seen.written, ["go\n"]);
  const [{ admin, input, program, args, folder }] = m.seen.starts;
  assert.deepEqual(
    [admin, input, program, args.slice(1), folder],
    [true, true, undefined, ["/tmp", "/bin/cat", "a b", "$x"], "/tmp"],
  );
  assert.equal(run.id, 1);
});

test("CMD-8 a closed window is cancelled, everything else an error", async () => {
  const cases = [
    [(mark) => `${mark} cancelled\n`, "cancelled"],
    [(mark) => `${mark} refused\n`, "refused"],
    [(mark) => `${mark} failed -60007\n`, "not_available"],
    [() => "other ready\n", "not_available"], // not our mark
  ];
  for (const [line, code] of cases) {
    const m = computer(({ say, end, mark }) => {
      say("err", line(mark));
      end({ code: 1 });
    });
    await assert.rejects(startAsAdmin(m, want), { code });
    assert.deepEqual(m.seen.written, []);
  }
  for (const wrong of [{ program: "cat" }, { mayStart: undefined }]) {
    const none = computer(() => {});
    await assert.rejects(startAsAdmin(none, { ...want, ...wrong }), {
      code: "bad_request",
    });
    assert.equal(none.seen.starts.length, 0);
  }
});

test("CMD-13 a stop while the window is open closes it, and nothing runs", async () => {
  for (const isAfterPassword of [false, true]) {
    let may = true;
    const m = computer(({ say, mark }) => {
      may = false;
      if (isAfterPassword) say("err", `${mark} ready\n`);
    });
    await assert.rejects(startAsAdmin(m, { ...want, mayStart: () => may }), {
      code: "stopped",
    });
    assert.deepEqual([m.seen.written, m.seen.stopped], [[], 1]);
  }
});

test("CMD-8 a pause keeps the window and the password, and nothing starts", async () => {
  let isPaused = true;
  const m = computer(({ say, end, mark, seen }) => {
    seen.heard = () => {
      say("err", `${mark} started\n`);
      end({ code: 0 });
    };
    say("err", `${mark} ready\n`);
  });
  const go = startAsAdmin(m, {
    ...want,
    mayStart: () => !isPaused,
    mayWait: () => true,
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual([m.seen.written, m.seen.stopped], [[], 0]);
  isPaused = false;
  assert.deepEqual(await (await go).done, { code: 0 });
  // A stop during the pause still takes the window away.
  let may = true;
  const other = computer(({ say, mark }) => say("err", `${mark} ready\n`));
  setTimeout(() => (may = false), 300);
  await assert.rejects(
    startAsAdmin(other, {
      ...want,
      mayStart: () => false,
      mayWait: () => may,
    }),
    { code: "stopped" },
  );
  assert.deepEqual([other.seen.written, other.seen.stopped], [[], 1]);
});

test("CMD-8 a helper that ends during a pause ends the waiting", async () => {
  const m = computer(({ say, end, mark }) => {
    say("err", `${mark} ready\n`);
    setTimeout(() => end({ signal: "SIGKILL" }), 100);
  });
  await assert.rejects(
    startAsAdmin(m, { ...want, mayStart: () => false, mayWait: () => true }),
    { code: "not_available" },
  );
  assert.deepEqual(m.seen.written, []);
});

test("CMD-8 if nobody can tell whether “go” arrived, the helper is ended", async () => {
  const m = computer(({ say, mark }) => say("err", `${mark} ready\n`));
  m.write = async () => ({ status: "unsure" });
  await assert.rejects(startAsAdmin(m, want), { code: "timeout" });
  assert.equal(m.seen.stopped, 1);
});

test("CMD-8 a helper that ends without a word after “go” leaves it open if it ran", async () => {
  const m = computer(({ say, end, mark, seen }) => {
    seen.heard = () => end({ signal: "SIGKILL" });
    say("err", `${mark} ready\n`);
  });
  await assert.rejects(startAsAdmin(m, want), { code: "timeout" });
});

test(
  "CMD-8 what can be changed without a password never gets to the window",
  { skip: !fs.existsSync(helper) && "native/mac/build.sh first" },
  (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-admin-"));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const own = path.join(folder, "pmset");
    fs.copyFileSync("/usr/bin/true", own);
    for (const program of [own, path.join(folder, "gone")]) {
      const r = spawnSync(helper, ["m", "/", program], { timeout: 5000 });
      assert.deepEqual([r.status, String(r.stderr)], [1, "m refused\n"]);
    }
  },
);

test(
  "CMD-8 the shell line changes no word, and tells the code",
  { skip: process.platform !== "darwin" && "macOS only" },
  () => {
    const source = fs.readFileSync(
      path.join(mac, "isaac-admin/main.swift"),
      "utf8",
    );
    const line = source.match(/let line = #"(.*)"#\n/)[1];
    const me = [process.getuid(), process.getgid()].map(String);
    const go = (folder, program, args, ids = me) =>
      spawnSync(
        "/bin/zsh",
        ["-fc", line, "isaac", ...ids, folder, program, program].concat(args),
        {
          encoding: "utf8",
          input: "MARK\nnot for the command",
          timeout: 5000,
          env: { ...process.env, m: "old" },
        },
      ).stdout;
    const words = ["a b", "$x `id`", "'\"*?", "", "-n", "x\ny", "~", "=ls"];
    const node = `process.stdin.on("data", () => console.log("input")); console.error(JSON.stringify(process.argv.slice(1)), process.env.PATH); process.exitCode = 7`;
    assert.equal(
      go("/usr", process.execPath, ["-e", node, "--", ...words]),
      `${JSON.stringify(words)} /usr/bin:/bin:/usr/sbin:/sbin\n\nMARK 7\n`,
    );
    assert.equal(go("/usr", "/bin/pwd", []), "/usr\n\nMARK 0\n");
    // The command can't learn the mark, or it could pretend its own end.
    assert.ok(!go("/", "/usr/bin/env", []).includes("m=MARK"));
    assert.match(go("/gone", "/bin/pwd", []), /no such file.*\n\nMARK 1\n$/);
    // Without the administrator's number the shell stops, and nothing runs.
    if (process.getuid() !== 0)
      assert.match(
        go("/", "/bin/pwd", [], ["0", "0"]),
        /^\S+ failed to change group ID: [\w ]+\n$/,
      );
  },
);
