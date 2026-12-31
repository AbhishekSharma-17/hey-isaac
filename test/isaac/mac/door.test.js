// The door and the real messenger. Who calls is pretended here, except in the last test.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { openDoor } = require("../../../app/isaac/mac/door");
const { createAgents } = require("../../../app/isaac/outside/agents");
const built = path.join(__dirname, "../../../native/mac/build/hey-isaac");
const skip =
  process.platform !== "darwin"
    ? "only on a Mac"
    : !fs.existsSync(built) && "not built, run native/mac/build.sh --library";
const caller = { app: "Demo", path: "/Applications/Demo.app", pid: 5 };

/** The door of a pretend app, with its messenger where the real app has it. */
async function setup(t, onCall, { open = openDoor, ...more } = {}) {
  const name = `Isaac door test ${process.pid}`;
  const folder = path.join(os.homedir(), "Library/Application Support", name);
  const bundle = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-door-"));
  const messenger = path.join(bundle, "Contents/Resources/hey-isaac");
  fs.mkdirSync(path.dirname(messenger), { recursive: true });
  fs.copyFileSync(built, messenger);
  fs.writeFileSync(
    path.join(bundle, "Contents/Info.plist"),
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleDisplayName</key><string>${name}</string></dict></plist>`,
  );
  const close = await open({
    folder,
    messenger,
    onCall,
    ask: async () => caller,
    ...more,
  });
  t.after(() => {
    close();
    for (const f of [folder, bundle]) fs.rmSync(f, { recursive: true });
  });
  const place = path.join(folder, "door/hey");
  return {
    place,
    close,
    messenger,
    async run(args, input) {
      const p = spawn(messenger, args);
      let out = "";
      for (const stream of [p.stdout, p.stderr])
        stream.setEncoding("utf8").on("data", (d) => (out += d));
      if (input !== null) p.stdin.end(input);
      const [code] = await once(p, "close");
      return { code, out };
    },
  };
}

test(
  "OUT-1 hey-isaac brings its words and gives the answer and the code back",
  { skip },
  async (t) => {
    const seen = [];
    const { run, place } = await setup(t, (c) => {
      seen.push([c.args, c.caller]);
      c.write("Fertig: ä 🙂\n");
      c.write("x".repeat(300_000) + "\n");
      c.end(5);
    });
    const { code, out } = await run(["--json", "Öffne den „Shop“\nbitte"], "");
    assert.equal(code, 5);
    assert.equal(out, "Fertig: ä 🙂\n" + "x".repeat(300_000) + "\n");
    assert.deepEqual(seen, [[["--json", "Öffne den „Shop“\nbitte"], caller]]);
    assert.equal(fs.statSync(place).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(place)).mode & 0o777, 0o700);
  },
);

test(
  "a command goes on although its input is empty, and notices when it is broken off",
  { skip },
  async (t) => {
    let gone = false;
    const { run } = await setup(t, (c) => {
      c.onEnd(() => (gone = true));
      setTimeout(() => (c.write(String(gone)), c.end(0)), 300);
    });
    assert.deepEqual(await run(["x"], ""), { code: 0, out: "false" });
  },
);

test(
  "OUT-2 mcp: the input arrives in order, its end too",
  { skip },
  async (t) => {
    const { run } = await setup(t, (c) => {
      let all = "";
      c.onText((text) => (all += text));
      c.onEnd(() => {
        c.write(all);
        c.end(0);
      });
    });
    const long = "ä🙂".repeat(50_000);
    assert.deepEqual(await run(["mcp"], long), { code: 0, out: long });
  },
);

test(
  "without a clear caller or clear words, nothing gets in",
  { skip },
  async (t) => {
    let calls = 0;
    let known = false;
    const { run, place, close } = await setup(t, () => calls++, {
      ask: async () => {
        if (!known) throw Error("nobody knows");
        return caller;
      },
    });
    assert.deepEqual(await run(["x"], ""), { code: 3, out: "Refused.\n" });
    known = true;
    for (const words of ['{"a":1}\n', "[1]\n", "no\n", "x".repeat(1_100_000)]) {
      const s = net.connect(place);
      s.on("error", () => {});
      s.on("data", () => {});
      s.write(words);
      await once(s, "close");
    }
    assert.equal(calls, 0);
    close();
    const { code, out } = await run(["x"], "");
    assert.equal(code, 1);
    assert.match(out, /Isaac isn’t open/);
  },
);

test("a door that can't be kept private is closed again", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-door-"));
  t.after(() => fs.rmSync(folder, { recursive: true }));
  const { chmodSync } = fs;
  t.mock.method(fs, "chmodSync", (file, ...rest) => {
    if (file.endsWith("hey")) throw Error("not allowed");
    return chmodSync(file, ...rest);
  });
  await assert.rejects(openDoor({ folder }), /not allowed/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(!fs.existsSync(path.join(folder, "door/hey")));
});

test(
  "a refused caller that goes on sending neither fills the memory nor keeps its place",
  { skip },
  async (t) => {
    const { place } = await setup(t, (c) => c.end(0));
    for (const words of ["no\n", '["x"]\n']) {
      const s = net.connect({ path: place, allowHalfOpen: true });
      s.on("error", () => {});
      s.on("data", () => {});
      s.write(words);
      const more = setInterval(() => s.write("x".repeat(500_000)), 5);
      // once() would end with the error that comes before.
      await new Promise((resolve) => s.on("close", resolve));
      clearInterval(more);
    }
  },
);

test("streams that don't wait lose nothing", { skip }, async (t) => {
  const { messenger } = await setup(t, (c) => {
    let all = "";
    c.onText((text) => (all += text));
    c.onEnd(() => {
      c.write(all + "x".repeat(400_000));
      c.end(4);
    });
  });
  // Python can hand over such streams. The input stays empty for a moment, the output is read late.
  const code = `
import os, subprocess, sys, time
ir, iw = os.pipe(); r, w = os.pipe()
for f in (ir, w): os.set_blocking(f, False)
p = subprocess.Popen([sys.argv[1], "mcp"], stdin=ir, stdout=w)
os.close(ir); os.close(w); time.sleep(0.3); os.write(iw, b"hello"); os.close(iw); time.sleep(0.5)
n = 0
while True:
    d = os.read(r, 1000000)
    if not d: break
    n += len(d)
print(n, p.wait())`;
  const p = spawn("/usr/bin/python3", ["-c", code, messenger]);
  let out = "";
  p.stdout.on("data", (d) => (out += d));
  await once(p, "close");
  assert.equal(out.trim(), "400005 4");
});

test(
  "OUT-9 what Isaac may have started itself is refused by the library",
  { skip },
  async (t) => {
    const mac = require("../../../app/isaac/mac").load();
    let calls = 0;
    const own = [];
    // This test is Isaac here, and it calls itself.
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-own-"));
    t.after(() => fs.rmSync(folder, { recursive: true }));
    const close = await mac.door({
      folder,
      messenger: process.execPath,
      onCall: () => calls++,
      onOwn: (args) => own.push(args),
    });
    t.after(close);
    const s = net.connect(path.join(folder, "door/hey"));
    let said = "";
    s.on("data", (d) => (said += d));
    s.write('["x"]\n');
    await once(s, "end");
    s.destroy();
    assert.match(said, /"end":3/);
    assert.equal(calls, 0);
    assert.deepEqual(own, [["x"]]);
  },
);

test(
  "OUT-2 an agent that is tested comes up to the door, and no further",
  { skip },
  async (t) => {
    const mac = require("../../../app/isaac/mac").load();
    const listeners = new Set();
    let calls = 0;
    const { messenger } = await setup(t, null, {
      ask: null,
      open: (door) =>
        mac.door({
          ...door,
          onCall: () => calls++,
          onOwn: (args) => listeners.forEach((listener) => listener(args)),
        }),
    });
    // A pretend Codex: it knows the entry, and starts that when it is asked for its servers.
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-agent-"));
    t.after(() => fs.rmSync(home, { recursive: true }));
    const codex = path.join(home, "codex");
    const entry = JSON.stringify({
      transport: { command: messenger, args: ["mcp"] },
    });
    const write = (server) =>
      fs.writeFileSync(
        codex,
        `#!/bin/sh
if [ "$1" = mcp ]; then echo '${entry}'; exit; fi
read a; read b; read c
"${server}" mcp </dev/null
echo '{"id":2,"result":{}}'
`,
        { mode: 0o755 },
      );
    const agents = createAgents({
      computer: mac,
      home,
      find: async () => codex,
      messenger,
      onOwn: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      limitMs: 10_000,
    });
    write(messenger);
    assert.deepEqual(await agents.test("codex"), { ok: true });
    write("/not/there");
    assert.deepEqual(await agents.test("codex"), { ok: false, said: "" });
    assert.equal(calls, 0);
  },
);
