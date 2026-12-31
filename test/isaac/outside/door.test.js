const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { claudeCode } = require("../../../app/isaac/outside/claude-code");
const { serve } = require("../../../app/isaac/outside/door");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");

const caller = {
  app: "Demo",
  path: "/Applications/Demo.app",
  signedBy: "TEAM1",
  pid: 5,
  parents: [{ pid: 1, path: "/sbin/launchd" }],
  runner: false,
};
/** One call of the messenger: { out(), code, say(text) }. */
function call(args, answers) {
  const outside = pretend("outside", answers);
  let out = "";
  let hear = () => {};
  let leave;
  let finish;
  const code = new Promise((resolve) => (finish = resolve));
  serve(
    {
      caller,
      args,
      onText: (f) => (hear = f),
      onEnd: (f) => (leave = f),
      write: (text) => (out += text),
      end: finish,
    },
    outside,
  );
  return {
    calls: outside.calls,
    code,
    leave: () => leave(),
    out: () => out,
    say: (t) => hear(t),
  };
}

test("OUT-1 hey-isaac hands over the request, waits, and ends with a clear code", async () => {
  const done = { taskId: "t1", state: "done", result: "Total 42" };
  const running = { taskId: "t1", state: "running" };
  const a = call(["Open the shop"], { do: running, status: done });
  assert.equal(await a.code, 0);
  assert.equal(a.out(), "Done.\nTotal 42\n");
  const [, { signal, ...given }] = a.calls[0];
  assert.deepEqual(given, {
    ...{ text: "Open the shop", taskId: undefined, wait: true, caller },
  });
  assert.equal(signal.aborted, false);
  const json = call(["--json", "Open the shop"], { do: done });
  await json.code;
  assert.deepEqual(JSON.parse(json.out()), done);
  const ends = [
    [
      ["x"],
      { do: { taskId: "t1", state: "failed", failedStep: 2 } },
      1,
      /Not done\.\nStep 2/,
    ],
    [["x"], { do: { state: "refused" } }, 3, /^Refused\.\n$/],
    [
      ["x"],
      { do: { state: "refused", reason: "another question is open" } },
      3,
      /^Refused: another question is open\. Try again later\.\n$/,
    ],
    [["--no-wait", "x"], { do: running }, 5, /Its id is t1/],
    [
      ["status", "t1", "--no-wait"],
      { status: { taskId: "t1", state: "waiting_for_person" } },
      5,
      /person/,
    ],
    [
      ["stop", "t1"],
      { stop: { taskId: "t1", state: "stopped" } },
      4,
      /Stopped/,
    ],
    [[], {}, 2, /Use:/],
    [["two", "words"], {}, 2, /Use:/],
    [["--run"], {}, 2, /Use:/],
    [["status"], {}, 2, /Use:/],
  ];
  for (const [args, answers, code, text] of ends) {
    const c = call(args, answers);
    assert.equal(await c.code, code, args.join(" "));
    assert.match(c.out(), text);
  }
  const broken = call(["x"], {
    do: () => {
      throw Error("secret");
    },
  });
  assert.equal(await broken.code, 1);
  assert.doesNotMatch(broken.out(), /secret/);
});

test("OUT-8 a messenger that leaves tells it, on the command line and over MCP", async () => {
  for (const args of [["x"], ["mcp"]]) {
    const c = call(args, { do: () => new Promise(() => {}) });
    if (args[0] === "mcp")
      c.say(
        JSON.stringify({
          ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
          params: { name: "isaac_do", arguments: { task: "x" } },
        }) + "\n",
      );
    while (!c.calls.length) await new Promise(setImmediate);
    const { signal } = c.calls[0][1];
    assert.equal(signal.aborted, false);
    c.leave();
    assert.equal(signal.aborted, true);
  }
});

test("OUT-2 speaks MCP with three tools", async () => {
  const c = call(["mcp"], {
    do: { taskId: "t1", state: "done" },
    status: { state: "refused" },
    stop: { taskId: "t1", state: "stopped" },
  });
  const ask = async (method, params) => {
    const before = c.out().length;
    const line =
      JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n";
    c.say(line.slice(0, 9));
    c.say(line.slice(9));
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    return JSON.parse(c.out().slice(before) || "null");
  };
  const { result } = await ask("initialize", { protocolVersion: "2025-03-26" });
  assert.equal(result.protocolVersion, "2025-03-26");
  const before = c.out();
  c.say('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal(c.out(), before, "a notification gets no answer");
  const { result: list } = await ask("tools/list");
  assert.deepEqual(
    list.tools.map((t) => t.name),
    ["isaac_do", "isaac_status", "isaac_stop"],
  );
  const done = await ask("tools/call", {
    name: "isaac_do",
    arguments: { task: "Click Pay" },
  });
  assert.deepEqual(JSON.parse(done.result.content[0].text), {
    taskId: "t1",
    state: "done",
  });
  const [action, { signal, ...given }] = c.calls[0];
  assert.deepEqual(
    [action, given],
    ["do", { text: "Click Pay", wait: true, caller }],
  );
  assert.equal(signal.aborted, false);
  const status = await ask("tools/call", {
    name: "isaac_status",
    arguments: { taskId: "t2" },
  });
  assert.equal(status.result.isError, true);
  await ask("tools/call", { name: "isaac_stop", arguments: { taskId: "t1" } });
  assert.equal(c.calls.at(-1)[0], "stop");
  assert.equal(
    (await ask("tools/call", { name: "answer", arguments: {} })).error.code,
    -32602,
  );
  assert.equal(
    (await ask("tools/call", { name: "isaac_do", arguments: {} })).error.code,
    -32602,
  );
  assert.equal((await ask("resources/list")).error.code, -32601);
  c.say("{\n");
  assert.match(c.out(), /Parse error/);
});

/** The button in front of a pretend Claude Code. program: what it says and gives. */
const messenger = "/Applications/Isaac Dev.app/Contents/Resources/hey-isaac";
/** entry: what Claude Code already has under the name isaac. */
function button(t, { entry, program, ...more } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const others = { shop: { command: "/x/shop" } };
  if (entry)
    fs.writeFileSync(
      path.join(home, ".claude.json"),
      JSON.stringify({ mcpServers: { ...others, isaac: entry } }),
    );
  const mac = computer({ program });
  const link = () =>
    claudeCode({
      computer: mac,
      home,
      claude: "/opt/x y/claude",
      messenger,
      ...more,
    });
  const starts = () =>
    mac.calls.filter(([f]) => f === "program.start").map(([, s]) => s);
  const guide = path.join(home, ".claude/skills/isaac/SKILL.md");
  return { guide, home, link, mac, starts };
}
const addLine = `"/opt/x y/claude" mcp add --scope user isaac -- "${messenger}" mcp`;
const removeLine = `"/opt/x y/claude" mcp remove --scope user isaac`;
const typed = ({ program, args }) => [program, ...args].join(" ");
const bare = (line) => line.replaceAll('"', "");

test("OUT-2 the button shows the exact command first, and starts nothing before the click", async (t) => {
  const { guide, link, mac, starts } = button(t);
  const { add, replaces, shown } = await link();
  assert.deepEqual(shown, [addLine], "with the full path of what runs");
  assert.equal(replaces, null);
  assert.equal(mac.calls.length, 0);
  assert.ok(!fs.existsSync(guide));
  assert.deepEqual(await add(), { ok: true, hasGuide: true });
  assert.deepEqual(starts().map(typed), shown.map(bare));
});

test("OUT-2 the button repairs an Isaac that is already there", async (t) => {
  const entry = { command: "/Old/Isaac.app/Contents/Resources/hey-isaac" };
  const w = button(t, { entry: { ...entry, args: ["mcp"] } });
  const { add, replaces, shown } = await w.link();
  assert.deepEqual(shown, [removeLine, addLine]);
  assert.deepEqual(replaces, { isIsaac: true, points: entry.command });
  assert.equal(w.mac.calls.length, 0);
  assert.deepEqual(await add(), { ok: true, hasGuide: true });
  assert.deepEqual(w.starts().map(typed), shown.map(bare));
  assert.ok(fs.existsSync(w.guide), "the half that was missing");
  for (const { args } of w.starts()) assert.ok(args.includes("isaac"));
});

test("OUT-2 the button says so if isaac is something else, without its keys", async (t) => {
  const key = "sk-" + "ant-api03-" + "abcdefgh12345678";
  for (const [entry, points] of [
    [{ command: "/x/other", args: ["--token", key] }, "/x/other"],
    [{ command: "/x/hey-isaac", args: ["--other"] }, "/x/hey-isaac"],
    [
      { type: "http", url: `https://example.com/${key}?key=${key}` },
      "https://example.com",
    ],
    [{ type: "http", url: "no address" }, ""],
    ["odd", ""],
  ]) {
    const { replaces, shown } = await button(t, { entry }).link();
    assert.deepEqual(replaces, { isIsaac: false, points });
    assert.equal(shown.length, 2);
  }
  // A file that nobody can read is Claude Code's to complain about.
  const broken = button(t);
  fs.writeFileSync(path.join(broken.home, ".claude.json"), "{");
  assert.equal((await broken.link()).replaces, null);
});

test("OUT-2 if removing fails, nothing is added", async (t) => {
  const program = { code: 1, out: "No such server\n" };
  const w = button(t, { entry: { command: "/x/hey-isaac" }, program });
  const { ok, said } = await (await w.link()).add();
  assert.deepEqual([ok, said], [false, "No such server"]);
  assert.equal(w.starts().length, 1);
});

test("OUT-2 a claude that hangs is ended", async (t) => {
  const program = { done: new Promise(() => {}) };
  const w = button(t, { program, limitMs: 20 });
  assert.equal((await (await w.link()).add()).ok, false);
  assert.ok(w.mac.calls.some(([f]) => f === "program.stop"));
  assert.ok(!fs.existsSync(w.guide));
});

test("OUT-3 the button also saves the guide, but never over one that is there", async (t) => {
  const { guide, link } = button(t);
  const add = async () => (await link()).add();
  await add();
  assert.match(fs.readFileSync(guide, "utf8"), /^---\nname: isaac\n/);
  assert.deepEqual(fs.readdirSync(path.dirname(guide)), ["SKILL.md"]);
  fs.writeFileSync(guide, "my own");
  assert.deepEqual(await add(), { ok: true, hasGuide: true });
  assert.equal(fs.readFileSync(guide, "utf8"), "my own");
  // Empty, or a link to nothing: there is no guide yet.
  for (const spoil of [
    () => fs.writeFileSync(guide, "\n"),
    () => (fs.rmSync(guide), fs.symlinkSync("/not/there", guide)),
  ]) {
    spoil();
    assert.deepEqual(await add(), { ok: true, hasGuide: true });
    assert.match(fs.readFileSync(guide, "utf8"), /name: isaac/);
  }
  // A folder of that name, or a file where the folder should be.
  fs.rmSync(guide);
  fs.mkdirSync(guide);
  assert.deepEqual(await add(), { ok: true, hasGuide: false });
  const other = button(t);
  fs.writeFileSync(path.join(other.home, ".claude"), "");
  const { ok, hasGuide } = await (await other.link()).add();
  assert.deepEqual([ok, hasGuide], [true, false]);
});

test("OUT-2 if Claude Code refuses, its reason comes back and no guide is saved", async (t) => {
  const { guide, link } = button(t, {
    program: { code: 1, out: "\nIt is broken\n" },
  });
  assert.deepEqual(await (await link()).add(), {
    ok: false,
    said: "It is broken",
  });
  assert.ok(!fs.existsSync(guide));
});

test("OUT-3 the skill says when to call Isaac, how, and what comes back", () => {
  const file = path.join(
    __dirname,
    "../../../app/isaac/outside/skill/SKILL.md",
  );
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^---\nname: isaac\ndescription: .+\n---\n/);
  for (const word of [
    "isaac_do",
    "isaac_status",
    "isaac_stop",
    "hey-isaac",
    "waiting_for_person",
    "refused",
    "failedStep",
  ])
    assert.ok(text.includes(word), word);
});

test("OUT-4 the code for the messenger holds no key, no model and no way to the computer", () => {
  const text = fs.readFileSync(
    require.resolve("../../../app/isaac/outside/door"),
    "utf8",
  );
  assert.doesNotMatch(text, /require\(/);
});
