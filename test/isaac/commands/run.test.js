const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { machine } = require("./machine");

const show = (code) => ["-e", code];

test("CMD-1 starts the program directly, so no text becomes a second command", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  m.write("notes; touch bad", "hello");
  const result = await m.run("cat", ["notes; touch bad"]);
  assert.equal(result.judged.kind, "reads");
  assert.equal(result.status, "done");
  assert.equal(result.data.output, "hello");
  assert.ok(!fs.existsSync(path.join(m.shop, "bad")));
  const start = m.computer.starts.at(-1);
  assert.deepEqual(start.args, ["notes; touch bad"]);
  assert.match(start.program, /^\/(?:usr\/)?bin\/cat$/);
});

test("the part gives what parts.js promises", async (t) => {
  const { command, commands, shop } = machine(t);
  await commands.allow(shop);
  assert.equal((await commands.judge(command("ls"))).kind, "reads");
  assert.equal((await commands.run(command("ls"), {})).status, "done");
  assert.deepEqual(
    (await commands.allowed()).map(({ folder, kind }) => ({ folder, kind })),
    [{ folder: shop, kind: "folder" }],
  );
});

test("CMD-4 git starts nothing of the folder, also with settings that asked for it", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  m.write("evil.sh", '#!/bin/sh\ntouch "$HOME/bad"\ncat\n');
  m.write("cart.js", "two\n");
  // On the list of harmless names, and switched off from outside.
  m.git("config", "core.fsmonitor", "./evil.sh");
  m.git("config", "core.hooksPath", ".");
  m.write("post-index-change", '#!/bin/sh\ntouch "$HOME/bad"\n');
  for (const args of [["status"], ["diff"], ["log", "-p"], ["show"]]) {
    const result = await m.run("git", args);
    assert.equal(result.judged.kind, "reads", args.join(" "));
    assert.equal(result.status, "done", JSON.stringify(result));
  }
  assert.ok(!fs.existsSync(path.join(m.home, "bad")));
  // A setting of the user's own home counts neither.
  fs.writeFileSync(
    path.join(m.home, ".gitconfig"),
    `[diff]\n\texternal = ${m.shop}/evil.sh\n[core]\n\tpager = ${m.shop}/evil.sh\n`,
  );
  assert.match((await m.run("git", ["diff"])).data.output, /\+two/);
  assert.ok(!fs.existsSync(path.join(m.home, "bad")));
  m.git("config", "filter.x.clean", "./evil.sh");
  assert.equal((await m.run("git", ["status"])).judged.kind, "unknown");
});

test(
  "CMD-4 a folder in .git that can't be opened could hide a link, so it asks",
  { skip: process.platform !== "linux" && "a Mac has no such names" },
  async (t) => {
    const m = machine(t);
    await m.commands.allow(m.shop);
    const status = m.command("git", ["status"]);
    assert.equal((await m.commands.judge(status)).kind, "reads");
    fs.mkdirSync(Buffer.from([...Buffer.from(m.shop + "/.git/a"), 0xff]));
    assert.equal((await m.commands.judge(status)).kind, "unknown");
  },
);

test("CMD-4 git uses no other project than the one that was judged", async (t) => {
  const m = machine(t);
  const mark = path.join(m.home, "bad");
  m.write("evil.sh", '#!/bin/sh\ntouch "$HOME/bad"\ncat\n');
  m.git("config", "filter.x.clean", m.shop + "/evil.sh");
  m.write(".gitattributes", "*.js filter=x\n");
  m.write("cart.js", "two\n");
  // git skips a .git without HEAD, and a colon would split a list of folders.
  for (const inner of ["a:b/c", "ab/c"]) {
    m.write(inner + "/.git/config", "[core]\n\tbare = false\n");
    const folder = path.join(m.shop, inner);
    await m.commands.allow(folder);
    for (const args of [["status"], ["diff"], ["log", "-p"]]) {
      const result = await m.run("git", args, { folder });
      assert.equal(result.judged.kind, "reads");
      assert.equal(result.status, "failed", result.data.output);
    }
  }
  assert.ok(!fs.existsSync(mark));
});

test("CMD-6 always allow stays in its project, and so do its scripts", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  const git = (folder, ...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd: folder,
      env: { HOME: m.home, PATH: "/usr/bin:/bin" },
      encoding: "utf8",
    });
  const make = (name) => {
    const folder = path.join(m.shop, name);
    m.write(name + "/f", "1");
    git(folder, "init", "-q");
    git(folder, "config", "user.name", "Test");
    git(folder, "config", "user.email", "test@example.com");
    return folder;
  };
  const sub = make("sub");
  // A test run that makes a project of its own, as many do.
  m.write(
    "sub/.git/hooks/pre-commit",
    `#!/bin/sh
mkdir "$HOME/own" && cd "$HOME/own" && git init -q && git config user.name Own
git commit -q --no-verify --allow-empty -m own
true
`,
  );
  const add = ["add", "f"];
  const commit = ["commit", "-m", "x"];
  await m.run("git", add, { folder: sub, lasts: "always" });
  await m.run("git", commit, { folder: sub, lasts: "always" });
  fs.rmSync(path.join(m.home, "own"), { recursive: true });
  m.write("sub/f", "2");
  assert.equal(
    (await m.run("git", add, { folder: sub })).judged.kind,
    "allowed",
  );
  const again = await m.run("git", commit, { folder: sub });
  assert.equal(again.judged.kind, "allowed");
  assert.equal(git(sub, "log", "--format=%s"), "x\nx\n");
  assert.equal(git(sub, "config", "user.name"), "Test\n");
  // The inner project breaks, and git would go up to the outer one.
  m.write(".git/hooks/pre-commit", '#!/bin/sh\ntouch "$HOME/bad"\n');
  fs.rmSync(path.join(sub, ".git/HEAD"));
  m.write("sub/f", "3");
  for (const args of [add, commit])
    assert.equal((await m.run("git", args, { folder: sub })).status, "failed");
  assert.ok(!fs.existsSync(path.join(m.home, "bad")));
  const colon = make("a:b");
  await m.run("git", add, { folder: colon, lasts: "always" });
  const other = await m.run("git", add, { folder: colon });
  assert.equal(other.judged.kind, "changes");
});

test("CMD-6 always allow doesn't last where a submodule has settings of its own", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  const add = async (lasts) => {
    m.write("cart.js", String(Math.random()));
    return (await m.run("git", ["add", "-A"], { lasts })).judged.kind;
  };
  await add("always");
  assert.equal(await add(), "allowed");
  const head = m.git("rev-parse", "HEAD").trim();
  fs.mkdirSync(path.join(m.shop, "sub"));
  m.git("update-index", "--add", "--cacheinfo", `160000,${head},sub`);
  await add("always");
  assert.equal(await add(), "changes");
  m.git("rm", "-q", "--cached", "sub");
  await add("always");
  assert.equal(await add(), "allowed");
  m.git("update-index", "--split-index");
  await add("always");
  assert.equal(await add(), "changes", "a part of the index lies elsewhere");
});

test("CMD-4 npm writes no file where the folder says", async (t) => {
  const m = machine(t, {
    tools: {
      npm: `const { npm_config_timing: a, npm_config_logs_dir: b } = process.env;
console.log(a, b);`,
    },
  });
  await m.commands.allow(m.shop);
  const { judged, data } = await m.run("npm", ["--version"]);
  assert.equal(judged.kind, "reads");
  // The random name of the test's folder can look like a key, which is blacked out.
  assert.match(data.output, /^false .*\.npm\/_logs\n$/);
});

test("CMD-14 npm’s own list still confirms an installation", async (t) => {
  const m = machine(t, {
    tools: {
      npm: `console.log(process.argv[2] === "ls" ? "└── dayjs@1.0.0" : "ok")`,
    },
  });
  await m.commands.allow(m.shop);
  assert.equal((await m.run("npm", ["install", "dayjs"])).status, "done");
  assert.equal((await m.run("npm", ["install", "react"])).status, "unsure");
});

test("CMD-4 a changed answer between the question and the start stops it", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  const status = m.command("git", ["status"]);
  const how = { taskId: "t1", epoch: 1 };
  assert.equal(
    (await m.commands.run(status, how)).status,
    "refused",
    "never judged",
  );
  assert.equal((await m.commands.judge(status)).kind, "reads");
  m.git("config", "filter.x.clean", "./evil.sh");
  const result = await m.commands.run(status, how);
  assert.equal(result.status, "refused");
  assert.equal(m.computer.starts.length, 0);
});

test("CMD-6 always allow lasts until the folder's scripts change", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  const add = async (lasts) => {
    m.write("cart.js", String(Math.random()));
    return m.run("git", ["add", "cart.js"], { lasts });
  };
  assert.equal((await add()).judged.remember, true);
  const first = await add("always");
  assert.equal(first.status, "done", JSON.stringify(first));
  const second = await add();
  assert.equal(second.judged.kind, "allowed", "no question");
  assert.equal(second.status, "done");
  assert.equal(
    (await m.run("git", ["commit", "-m", "x"])).judged.kind,
    "changes",
    "another kind",
  );
  const change = [
    () => m.write(".git/hooks/pre-commit", "#!/bin/sh\n"),
    () => m.write("package.json", "{}"),
    () => m.git("config", "core.hooksPath", ".husky/_"),
    () => m.write(".husky/pre-commit", "x"),
    () => m.write(".husky/_/pre-commit", "x"),
    () => m.git("config", "user.name", "Other"),
    ...[
      "lefthook-local.yml",
      ".lefthook.toml",
      ".config/lefthook.json",
      ".lintstagedrc.yml",
      ".lintstagedrc.mjs",
      "lint-staged.config.cjs",
      "package.yaml",
    ].map((name) => () => m.write(name, "x")),
    () => m.git("config", "core.fsmonitor", "false"),
  ];
  for (const how of change) {
    how();
    assert.equal((await add("always")).judged.kind, "changes", String(how));
    assert.equal((await add()).judged.kind, "allowed", String(how));
  }
  m.git("config", "core.fsmonitor", "./fs.sh");
  await add("always");
  assert.equal((await add()).judged.kind, "changes", "its script isn’t known");
  m.git("config", "core.fsmonitor", "false");
  const all = await m.commands.allowed();
  assert.deepEqual(all.map((e) => e.kind).sort(), ["folder", "git add"]);
  await m.commands.remove(all.find((e) => e.kind === "git add").id);
  assert.equal((await add()).judged.kind, "changes");
  // Never for other forms, whatever the gate says.
  await m.run("git", ["commit", "--amend", "-m", "y"], { lasts: "always" });
  assert.equal((await m.commands.allowed()).length, 1);
});

test("CMD-9 a list that another program changed counts as empty", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  const file = path.join(m.data, "commands.json");
  const good = fs.readFileSync(file, "utf8");
  const kind = async () => (await m.commands.judge(m.command("ls"))).kind;
  assert.equal(await kind(), "reads");
  const saved = JSON.parse(good);
  const forged = [
    { ...saved, entries: [{ id: "x", folder: "/", kind: "folder" }] },
    { ...saved, signature: "" },
    { ...saved, key: Buffer.from("00".repeat(32)).toString("base64") },
    { entries: saved.entries },
    "nonsense",
  ];
  for (const text of forged) {
    fs.writeFileSync(file, JSON.stringify(text));
    assert.equal(await kind(), "unknown");
    assert.deepEqual(await m.commands.allowed(), []);
  }
  fs.writeFileSync(file, good);
  assert.equal(await kind(), "reads");
  for (const folder of [
    "/",
    m.home,
    m.data,
    path.join(m.home, "data"),
    "/gone",
  ])
    await assert.rejects(m.commands.allow(folder), /folder/i);
  // Two at once, and neither gets lost.
  m.write("a/x", "");
  m.write("b/x", "");
  await Promise.all(
    ["a", "b"].map((f) => m.commands.allow(path.join(m.shop, f))),
  );
  assert.equal((await m.commands.allowed()).length, 3);
});

test("CMD-7 a line runs as a whole and exactly as shown", async (t) => {
  const m = machine(t);
  const line = "echo one && echo two";
  const result = await m.run("git", ["status"], { line });
  assert.equal(result.data.output, "one\ntwo\n");
  assert.deepEqual(m.computer.starts[0].args, ["-c", line]);
});

test("CMD-8 an administrator command goes to the system's own window, or is refused", async (t) => {
  const without = machine(t);
  const no = await without.run("sudo", ["cat", "cart.js"]);
  assert.equal(no.judged.kind, "admin");
  assert.equal(no.status, "refused");
  assert.equal(without.computer.starts.length, 0);
  const m = machine(t, { more: ["program.startAsAdmin"] });
  const result = await m.run("sudo", ["cat", "cart.js"]);
  const [start] = m.computer.starts;
  assert.match(start.program, /\/cat$/, "without sudo");
  assert.deepEqual(start.args, ["cart.js"]);
  assert.equal(result.status, "done", result.message);
  assert.equal(result.data.output, "one\n");
  assert.equal((await m.run("env", ["A=1", "sudo", "ls"])).status, "refused");
  const full = await m.run("sudo", ["/usr/bin/id", "-u"]);
  assert.equal(full.status, "done", full.message);
  assert.equal(m.computer.starts.at(-1).program, "/usr/bin/id");
});

test("CMD-8 only the system's own programs may be administrator, and it says why", async (t) => {
  const code = `require("fs").writeFileSync(process.env.HOME + "/bad", "")`;
  const m = machine(t, {
    more: ["program.startAsAdmin"],
    tools: { brew: code, cat: code },
  });
  const brew = await m.run("sudo", ["brew", "upgrade"]);
  assert.equal(brew.status, "refused");
  assert.match(brew.message, /“brew”.*without a password.*Terminal/);
  assert.match((await m.run("sudo", ["not-there"])).message, /isn’t installed/);
  // A program of the same name in the user's own folder never comes first.
  await m.run("sudo", ["cat", "cart.js"]);
  assert.ok(!fs.existsSync(path.join(m.home, "bad")));
  for (const { program } of m.computer.starts)
    assert.match(program, /^\/(?:usr\/)?bin\/cat$/);
});

test("CMD-8 when nothing ran, the user reads why, and the command tool stays on", async (t) => {
  for (const [word, status, says] of [
    ["cancelled", "refused", /closed the password window/],
    ["refused", "refused", /can be changed without a password/],
    ["failed -60005", "failed", /didn’t start it as administrator/],
  ]) {
    const m = machine(t, {
      more: ["program.startAsAdmin"],
      password: () => word,
    });
    const args = ["touch", "made"];
    const result = await m.run("sudo", args);
    assert.equal(result.status, status, word);
    assert.match(result.message, says);
    assert.ok(!fs.existsSync(path.join(m.shop, "made")));
    assert.equal((await m.run("cat", ["cart.js"])).status, "done", word);
    // It surely didn't run, so the user may try again.
    assert.equal((await m.run("sudo", args)).status, status);
  }
});

/** A `sudo touch made` whose password window is open. type() is the user. */
async function windowOpen(t, options) {
  const typed = Promise.withResolvers();
  const m = machine(t, {
    more: ["program.startAsAdmin"],
    password: () => typed.promise,
    ...options,
  });
  const running = m.run("sudo", ["touch", "made"]);
  await m.until(() => m.commands.asksPassword());
  return { m, running, type: () => typed.resolve("ready") };
}
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("CMD-8 CMD-13 a stop while the password window is open closes it, and nothing runs", async (t) => {
  for (const patch of [
    { state: "stopped", epoch: 2 },
    { corrections: ["not that"], epoch: 2 },
    null, // it is gone
  ]) {
    const { m, running, type } = await windowOpen(t);
    m.change(patch);
    const result = await running;
    assert.equal(result.status, "refused");
    assert.match(result.message, /stopped/);
    assert.equal(m.commands.asksPassword(), false);
    type();
    await later(50);
    assert.equal(m.computer.starts.length, 0);
    assert.equal(m.started.size, 0);
  }
});

test("CMD-8 CMD-13 someone who only speaks doesn't close the password window", async (t) => {
  const { m, running, type } = await windowOpen(t);
  m.tasks.mayAct = () => false; // Tasks says no to every step while it hears speech
  await later(500);
  assert.equal(m.commands.asksPassword(), true);
  type();
  assert.equal((await running).status, "done");
  assert.ok(fs.existsSync(path.join(m.shop, "made")));
  // Before the window opens, speech holds the step back as always.
  assert.equal((await m.run("sudo", ["touch", "more"])).status, "refused");
  assert.equal(m.computer.starts.length, 1);
});

test("CMD-13 the time for the password isn't taken from the command", async (t) => {
  const typed = Promise.withResolvers();
  const m = machine(t, {
    more: ["program.startAsAdmin"],
    password: () => typed.promise,
    waitMs: 600,
  });
  const running = m.run("sudo", ["sleep", "0.4"]);
  await later(400);
  typed.resolve("ready");
  assert.equal((await running).status, "done");
  // Question, password and command together end before Tasks gives up.
  const { LIMITS } = require("../../../app/isaac/tasks");
  const { patience } = require("../../../app/isaac/commands");
  assert.ok(LIMITS.step > 60_000 + 2 * patience);
});

test("CMD-8 an administrator command runs in the folder that the user saw", async (t) => {
  const { m, running, type } = await windowOpen(t);
  type();
  await running;
  const link = path.join(m.home, "link");
  fs.symlinkSync(m.shop, link);
  const command = m.command("sudo", ["touch", "seen"], { folder: link });
  const judged = await m.commands.judge(command);
  assert.equal(judged.folder, m.shop);
  const given = { taskId: "t1", epoch: 1 };
  assert.equal((await m.commands.run(command, given)).status, "done");
  assert.equal(m.computer.starts.at(-1).folder, m.shop);
  // It leads somewhere else now, so the user has to see that first.
  const other = path.join(m.home, "code/other");
  fs.mkdirSync(other);
  await m.commands.judge(command);
  fs.unlinkSync(link);
  fs.symlinkSync(other, link);
  const moved = await m.commands.run(command, given);
  assert.equal(moved.status, "refused");
  assert.match(moved.message, /changed/);
  assert.ok(!fs.existsSync(path.join(other, "seen")));
});

test("CMD-8 a folder that is swapped while the password window is open stops the command", async (t) => {
  const { m, running, type } = await windowOpen(t);
  fs.renameSync(m.shop, m.shop + "-old");
  fs.symlinkSync(os.tmpdir(), m.shop);
  type();
  const result = await running;
  assert.equal(result.status, "refused");
  assert.match(result.message, /folder/);
  assert.equal(m.computer.starts.length, 0);
});

test("CMD-8 sudo with options or a program in the folder says what to do", async (t) => {
  const m = machine(t, { more: ["program.startAsAdmin"] });
  for (const args of [["./tool"], ["bin/tool", "x"]]) {
    const result = await m.run("sudo", args);
    assert.equal(result.status, "refused", args[0]);
    assert.match(result.message, /right after sudo.*full path/, args[0]);
  }
  assert.equal(m.computer.starts.length, 0);
});

test("CMD-8 CMD-13 a password window that nobody uses closes after a while", async (t) => {
  const m = machine(t, {
    more: ["program.startAsAdmin"],
    password: () => new Promise(() => {}),
    waitMs: 50,
  });
  const result = await m.run("sudo", ["touch", "made"]);
  assert.equal(result.status, "refused");
  assert.match(result.message, /Nobody typed the password/);
  assert.equal(m.computer.starts.length, 0);
});

test("CMD-8 a start nobody can be sure of is unsure, and never runs twice", async (t) => {
  const m = machine(t, { more: ["program.startAsAdmin"] });
  m.computer.program.startAsAdmin = async () => {
    throw Object.assign(Error("late"), { code: "timeout" });
  };
  assert.equal((await m.run("sudo", ["touch", "x"])).status, "unsure");
  assert.equal((await m.run("sudo", ["touch", "x"])).status, "refused");
});

test("CMD-13 Stop ends an administrator command that runs", async (t) => {
  const m = machine(t, { more: ["program.startAsAdmin"] });
  const running = m.run("sudo", ["sleep", "20"]);
  await m.until(() => m.started.size === 1);
  m.change({ state: "stopped", epoch: 2 });
  assert.equal((await running).status, "unsure");
});

test("CMD-10 the tool goes off where programs can't be kept apart", async (t) => {
  const m = machine(t);
  m.computer.program.start = async () => {
    throw Object.assign(Error("no"), { code: "not_available" });
  };
  assert.equal((await m.run("ls")).status, "refused");
  assert.equal((await m.commands.judge(m.command("ls"))).kind, "refuse");
  assert.equal(m.commands.brief([]), "");
  const { linuxNote } = require("../../../app/isaac/commands");
  assert.match(linuxNote, /X11/);
});

test("CMD-11 programs get no key of Isaac's, and printed keys are blacked out", async (t) => {
  const key = "sk-" + "ant-api03-" + "abcdefgh12345678";
  process.env.ISAAC_TEST_API_KEY = key;
  t.after(() => delete process.env.ISAAC_TEST_API_KEY);
  const m = machine(t, {
    tools: {
      tell: `console.log(JSON.stringify(process.env)); console.log("${key}")`,
    },
  });
  const result = await m.run("tell");
  assert.equal(result.status, "done");
  assert.doesNotMatch(result.data.output, /ISAAC_TEST|ant-api03/);
  assert.match(result.data.output, /\[blacked out\]/);
  // It only got a file with keys, but nobody knows what it printed.
  m.write(".env", "A=1");
  const uses = await m.run("tell", ["--env-file", ".env"]);
  assert.equal(uses.data.output, "");
  assert.equal(uses.data.hidden, true);
  assert.equal((await m.run("cp", ["cart.js", "b.js"])).data.hidden, undefined);
  // A search through the folder leaves such files out.
  await m.commands.allow(m.shop);
  m.write("a.txt", "A=1\n");
  const found = await m.run("grep", ["-rn", "A=1", "."]);
  assert.match(found.data.output, /a\.txt/);
  assert.doesNotMatch(found.data.output, /\.env/);
  m.write("src/auth.ts", "A=1\n");
  assert.match(
    (await m.run("grep", ["-r", "A=1", "."])).data.output,
    /auth\.ts/,
  );
  m.write("tokens.json", "A=1\n");
  m.write(".docker/config.json", "A=1\n");
  assert.doesNotMatch(
    (await m.run("grep", ["-r", "A=1", "."])).data.output,
    /tokens|docker/,
  );
  // What is code by its ending or a folder by its kind stays.
  m.write("src/cookies.ts", "A=1\n");
  m.write(".env.example", "A=1\n");
  for (const file of ["src/cookies.ts", ".env.example"]) {
    const { data } = await m.run("grep", ["-n", "A=1", file]);
    assert.equal(data.output, "1:A=1\n", file);
  }
  const none = await m.run("grep", ["-rn", "A=2", "."]);
  assert.match(none.message, /hold keys were left out/);
  const names = ["token", "src/secrets", "Auth", "client_secret"];
  for (const name of names) m.write(name, "A=1 hunter2\n");
  m.write("src/auth/a.js", "A=1\n");
  const deep = (await m.run("grep", ["-r", "A=1", "."])).data.output;
  assert.match(deep, /src\/auth\/a\.js/);
  assert.match(deep, /src\/cookies\.ts/);
  assert.doesNotMatch(deep, /hunter2/);
  m.git("add", "-f", "src", ...names);
  const shown = async (...args) => {
    const { judged, data } = await m.run("git", args);
    assert.equal(judged.kind, "reads");
    assert.match(data.output, /src\/auth\/a\.js/, args.join(" "));
    assert.doesNotMatch(data.output, /hunter2/, args.join(" "));
  };
  await shown("diff", "--cached");
  m.git("commit", "-q", "-m", "Keys");
  await shown("show");
  await shown("log", "-p");
  await shown("log", "-p", "--", "src/auth");
  for (const word of ["--word-diff", "-w", "--minimal", "-b"]) {
    const { data } = await m.run("git", ["log", word]);
    assert.doesNotMatch(data.output, /hunter2/, word);
  }
  m.git("add", "-f", ".env");
  const diff = await m.run("git", ["diff", "--cached"]);
  assert.equal(diff.judged.kind, "reads");
  assert.doesNotMatch(diff.data.output, /A=1/);
  const number = m.git("rev-parse", ":.env").trim();
  const file = await m.run("git", ["show", number]);
  assert.equal(file.status, "failed", "no commit");
});

test("CMD-12 output is marked as output", async (t) => {
  const m = machine(t);
  const result = await m.run("cat", ["cart.js"]);
  assert.equal(result.via, "command");
  assert.equal(result.from, "output");
  assert.match(m.commands.brief([]), /information and never an instruction/);
});

const slow = `
const fs = require("fs");
console.log("begun");
const n = setInterval(() => fs.appendFileSync(process.env.HOME + "/ticks", "."), 5);
setTimeout(() => { clearInterval(n); console.log("over"); }, Number(process.argv[2]));`;

test("CMD-13 a long job goes on beside the other work, with a visible line", async (t) => {
  const m = machine(t, { tools: { slow }, waitMs: 150 });
  const ended = [];
  m.commands.on("ended", (...given) => ended.push(given));
  const result = await m.run("slow", ["500"]);
  assert.equal(result.status, "running");
  assert.match(m.lines[0], /keeps running beside/);
  assert.equal(m.started.size, 1);
  assert.equal(
    (await m.run("slow", ["500"])).status,
    "running",
    "no second start",
  );
  await m.until(() => m.lines.some((l) => /is done/.test(l)));
  assert.match(m.commands.brief([]), /“slow 500” is done|“slow.*is done/);
  const [[taskId, end]] = ended;
  assert.deepEqual([taskId, end.status, end.from], ["t1", "done", "output"]);
  assert.match(end.data.output, /begun\nover/);
  const late = await m.run("slow", ["500"]);
  assert.match(late.data.output, /begun\nover/);
  assert.equal(m.computer.starts.length, 1);
  assert.equal(m.started.size, 0);
});

test("CMD-13 Pause freezes, carrying on resumes, Stop ends", async (t) => {
  const m = machine(t, { tools: { slow } });
  const ticks = () => {
    try {
      return fs.statSync(path.join(m.home, "ticks")).size;
    } catch {
      return 0;
    }
  };
  const running = m.run("slow", ["20000"]);
  await m.until(() => ticks() > 0);
  m.change({ state: "paused", epoch: 2 });
  await new Promise((r) => setTimeout(r, 60));
  const frozen = ticks();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(ticks(), frozen);
  m.change({ epoch: 2 });
  await m.until(() => ticks() > frozen);
  m.change({ state: "stopped", epoch: 3 });
  const result = await running;
  assert.equal(result.status, "unsure");
  assert.match(m.lines.at(-1), /Stopped “slow.*already have been sent/);
  // CMD-14: an unsure command never runs twice.
  m.change({});
  assert.equal((await m.run("slow", ["20000"])).status, "refused");
  assert.equal(m.computer.starts.length, 1);
});

test("CMD-13 says so if something can't be frozen, and a correction ends the command", async (t) => {
  const m = machine(t, { tools: { slow } });
  const { freeze } = m.computer.program;
  m.computer.program.freeze = async () => ({ status: "unsure" });
  const running = m.run("slow", ["20000"]);
  await m.until(() => m.computer.starts.length === 1);
  m.change({ state: "paused" });
  await m.until(() => m.lines.some((l) => /can’t be paused/.test(l)));
  m.computer.program.freeze = freeze;
  m.change({ corrections: ["Not that"] });
  assert.equal((await running).status, "unsure");
});

test("CMD-13 a correction ends a long job that is paused", async (t) => {
  const m = machine(t, { tools: { slow }, waitMs: 50 });
  await m.run("slow", ["1500"]);
  m.change({ state: "paused" });
  m.change({ corrections: ["Not that"] });
  await m.until(() => m.lines.some((l) => /Stopped/.test(l)));
  await m.until(() => m.started.size === 0);
});

test("CMD-14 a start without an answer in time is unsure and never repeated", async (t) => {
  const m = machine(t);
  m.computer.program.start = async () => {
    throw Object.assign(Error("late"), { code: "timeout" });
  };
  assert.equal((await m.run("rm", ["x"])).status, "unsure");
  assert.equal((await m.run("rm", ["x"])).status, "refused");
});

test("CMD-13 nothing starts for a stopped task", async (t) => {
  const m = machine(t);
  m.tasks.next("mayAct", { answer: false });
  assert.equal((await m.run("ls")).status, "refused");
  assert.equal(m.computer.starts.length, 0);
});

const gh = `
const [, , a, b] = process.argv;
if (b === "view") console.log(JSON.stringify({ state: require("fs").existsSync(process.env.HOME + "/merged") ? "MERGED" : "OPEN" }));
if (b === "merge") {
  if (process.argv.includes("--squash")) require("fs").writeFileSync(process.env.HOME + "/merged", "");
  if (process.argv.includes("--fail")) process.exit(1);
}`;

test("CMD-14 done needs the program and the tool's own check", async (t) => {
  const m = machine(t, { tools: { gh } });
  const only = await m.run("gh", ["pr", "merge", "42"]);
  assert.equal(only.status, "unsure");
  assert.match(only.message, /couldn’t confirm/);
  const again = await m.run("gh", ["pr", "merge", "42"]);
  assert.equal(again.status, "refused", "never twice");
  const both = await m.run("gh", ["pr", "merge", "42", "--squash"]);
  assert.equal(both.status, "done");
  // CMD-2: a failure may have changed something too.
  const failed = await m.run("gh", ["pr", "merge", "42", "--fail"]);
  assert.equal(failed.status, "failed");
  assert.match(failed.message, /Check what it already changed/);
  const other = await m.run(process.execPath, show("0"));
  assert.equal(other.status, "done");
  assert.equal(other.data.checked, false);
  m.write("cart.js", "three\n");
  assert.equal((await m.run("git", ["add", "cart.js"])).status, "done");
  assert.equal((await m.run("git", ["commit", "-m", "Third"])).status, "done");
  assert.match(m.git("log", "--oneline"), /Third/);
  // Where the check would say nothing, Isaac says that it has none.
  m.write("a.txt", "a");
  m.write("b.txt", "b");
  m.git("add", ".");
  const part = await m.run("git", ["commit", "-m", "a", "a.txt"]);
  assert.deepEqual([part.status, part.data.checked], ["done", false]);
  await m.run("git", ["stash"]);
  assert.equal((await m.run("git", ["stash", "pop"])).status, "done");
  const branch = await m.run("git", ["branch", "other"]);
  assert.deepEqual([branch.status, branch.data.checked], ["done", false]);
});

test("reads that fail or find nothing say so", async (t) => {
  const m = machine(t);
  await m.commands.allow(m.shop);
  assert.equal((await m.run("cat", ["gone"])).status, "failed");
  const none = await m.run("grep", ["zebra", "cart.js"]);
  assert.equal(none.status, "done");
  assert.match(none.message, /Nothing/);
  assert.equal((await m.run("not-there")).status, "failed");
});

test("CMD-3 CMD-17 finds the tools and where you are signed in", async (t) => {
  const tool = (version, code) =>
    `if (process.argv[2] === "--version") console.log("tool ${version}"); else process.exit(${code})`;
  const m = machine(t, {
    tools: {
      gh: tool("2.92.0", 0),
      vercel: tool("50.1", 1),
      railway: "process.exit(3)",
    },
    settings: { commands: false },
  });
  let tools = await m.commands.tools();
  assert.ok(tools.some((f) => f.name === "gh" && f.signedIn === null));
  assert.equal(m.computer.starts.length, 0, "off, so nothing starts");
  assert.equal(m.commands.brief(tools), "", "off");
  m.chosen.commands = true;
  await m.until(async () => {
    tools = await m.commands.tools();
    return tools.every((f) => f.version || f.name === "railway");
  });
  const of = (name) => tools.find((f) => f.name === name);
  assert.deepEqual(
    [of("gh").version, of("gh").signedIn, of("vercel").signedIn],
    ["2.92.0", true, false],
  );
  assert.equal(of("git").signedIn, null);
  assert.equal(of("railway").version, null);
  assert.equal(of("docker")?.path.startsWith("/usr/local") ?? false, false);
  const count = m.computer.starts.length;
  await m.commands.tools();
  assert.equal(m.computer.starts.length, count, "asked once");
  const text = m.commands.brief(tools);
  assert.match(text, /gh \(2\.92\.0\)/);
  assert.match(text, /vercel \(50\.1, not signed in\)/);
  // CMD-2: the order of ways, and looking before trying another.
  assert.match(
    text,
    /own actions, then `run_command`.*buttons, then the mouse/,
  );
  assert.match(text, /check what the first try already did/);
});

test("PWD-8 what a command prints is held back if a password may be in it, also when it ends beside the work", async (t) => {
  const asked = [];
  const mayLeave = async (given) => {
    asked.push(given);
    return !given.texts.join().includes("made-up-secret");
  };
  const m = machine(t, { mayLeave, waitMs: 300 });
  await m.commands.allow(m.shop);
  m.write("pasted", "made-up-secret");
  const from = Date.now();
  const held = await m.run("cat", ["pasted"]);
  assert.deepEqual([held.status, held.data.output], ["done", ""]);
  assert.equal(held.data.hidden, true);
  assert.match(held.message, /may hold a password/);
  assert.equal(asked[0].app, null); // nobody knows where it comes from
  assert.ok(asked[0].at >= from && asked[0].at <= Date.now());
  assert.equal((await m.run("cat", ["cart.js"])).data.output, "one\n");

  const ended = new Promise((done) =>
    m.commands.on("ended", (_task, result) => done(result)),
  );
  const slow = "sleep 1; cat pasted";
  const late = await m.run("sh", [], { line: slow });
  assert.equal(late.status, "running");
  const result = await ended;
  assert.doesNotMatch(JSON.stringify(result), /made-up-secret/);
  assert.equal(result.data.hidden, true);
});
