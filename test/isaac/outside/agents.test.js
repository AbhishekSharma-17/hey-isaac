// The buttons that connect Claude Code and Codex with Isaac, in front of pretend ones.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createAgents } = require("../../../app/isaac/outside/agents");
const { computer } = require("../pretend/computer");

const messenger = "/Applications/Isaac Dev.app/Contents/Resources/hey-isaac";
const files = { claude: "/opt/x y/claude", codex: "/opt/homebrew/bin/codex" };
/** claude: what Claude Code already has under the name isaac. program: what every program says and gives. */
function setup(t, { claude, program, ...more } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const others = { shop: { command: "/x/shop" } };
  if (claude)
    fs.writeFileSync(
      path.join(home, ".claude.json"),
      JSON.stringify({ mcpServers: { ...others, isaac: claude } }),
    );
  const mac = computer({ program });
  const listeners = new Set();
  const agents = createAgents({
    computer: mac,
    home,
    find: async (name) => files[name],
    messenger,
    onOwn: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ...more,
  });
  const starts = () =>
    mac.calls.filter(([f]) => f === "program.start").map(([, s]) => s);
  /** Shows the commands, and clicks. */
  const click = async (id, how) =>
    agents.change(id, how, (await agents.look(id))[how]);
  const knock = (...args) => listeners.forEach((listener) => listener(args));
  const guide = path.join(home, ".claude/skills/isaac/SKILL.md");
  return { agents, click, guide, home, knock, listeners, mac, starts };
}
const own = { command: messenger, args: ["mcp"] };
const addLine = `"/opt/x y/claude" mcp add --scope user isaac -- "${messenger}" mcp`;
const removeLine = `"/opt/x y/claude" mcp remove --scope user isaac`;
const typed = ({ program, args }) => [program, ...args].join(" ");
const bare = (line) => line.replaceAll('"', "");

test("OUT-2 the button shows the exact command first, and starts nothing before the click", async (t) => {
  const { agents, guide, mac, starts } = setup(t);
  const { state, connect } = await agents.look("claude");
  assert.equal(state, "none");
  assert.deepEqual(connect, [addLine], "with the full path of what runs");
  assert.equal(mac.calls.length, 0);
  assert.ok(!fs.existsSync(guide));
  const old = await agents.change("claude", "connect", ["else"]);
  assert.deepEqual(old, { ok: false, isOld: true }, "only what the user saw");
  assert.equal((await agents.change("claude", "state", undefined)).isOld, true);
  assert.equal(mac.calls.length, 0);
  const done = await agents.change("claude", "connect", connect);
  assert.deepEqual(done, { ok: true, hasGuide: true });
  assert.deepEqual(starts().map(typed), connect.map(bare));
});

test("OUT-2 the button repairs an Isaac that is already there", async (t) => {
  const command = "/Old/Isaac.app/Contents/Resources/hey-isaac";
  const w = setup(t, { claude: { command, args: ["mcp"] } });
  const { state, points, connect } = await w.agents.look("claude");
  assert.deepEqual([state, points], ["moved", command]);
  assert.deepEqual(connect, [removeLine, addLine]);
  assert.equal(w.mac.calls.length, 0);
  assert.deepEqual(await w.click("claude", "connect"), {
    ok: true,
    hasGuide: true,
  });
  assert.deepEqual(w.starts().map(typed), connect.map(bare));
  assert.ok(fs.existsSync(w.guide), "the half that was missing");
});

test("OUT-2 the button says so if isaac is something else, without its keys", async (t) => {
  const key = "sk-" + "ant-api03-" + "abcdefgh12345678";
  for (const [claude, points] of [
    [{ command: "/x/other", args: ["--token", key] }, "/x/other"],
    [{ command: "/x/hey-isaac", args: ["--other"] }, "/x/hey-isaac"],
    [
      { type: "http", url: `https://example.com/${key}?key=${key}` },
      "https://example.com",
    ],
    [{ type: "http", url: "no address" }, ""],
    ["odd", ""],
  ]) {
    const seen = await setup(t, { claude }).agents.look("claude");
    assert.deepEqual([seen.state, seen.points], ["other", points]);
    assert.equal(seen.connect.length, 2);
  }
  // A file that nobody can read is Claude Code's to complain about.
  const broken = setup(t);
  fs.writeFileSync(path.join(broken.home, ".claude.json"), "{");
  assert.equal((await broken.agents.look("claude")).state, "none");
});

test("OUT-2 Codex says itself what it has, and its own command changes that", async (t) => {
  const has = (transport, more) => ({
    out: JSON.stringify({ name: "isaac", transport, ...more }),
    code: 0,
  });
  const other = { type: "stdio", command: "/x/other", args: ["mcp"] };
  for (const [program, state] of [
    [{ out: "Error: No MCP server named 'isaac' found.", code: 1 }, "none"],
    [{ out: "not what we know", code: 0 }, "none"],
    [has({ type: "stdio", ...own }), "connected"],
    [has({ type: "stdio", ...own }, { enabled: false }), "none"],
    [has({ ...own, command: "/Old/hey-isaac" }), "moved"],
    [has(other), "other"],
    [has({ type: "streamable_http", url: "https://example.com/x" }), "other"],
  ]) {
    const w = setup(t, { program });
    assert.equal((await w.agents.look("codex")).state, state);
    assert.deepEqual(w.starts().map(typed), [
      `${files.codex} mcp get isaac --json`,
    ]);
  }
  const w = setup(t, { program: has(other) });
  const { connect, disconnect } = await w.agents.look("codex");
  assert.deepEqual(connect, [
    `${files.codex} mcp add isaac -- "${messenger}" mcp`,
  ]);
  assert.deepEqual(disconnect, [`${files.codex} mcp remove isaac`]);
  assert.equal((await w.click("codex", "connect")).ok, true);
  assert.equal((await w.click("codex", "disconnect")).ok, true);
  const changes = w
    .starts()
    .map(typed)
    .filter((c) => !/ get /.test(c));
  assert.deepEqual(changes, [...connect, ...disconnect].map(bare));
  assert.ok(!fs.existsSync(w.guide), "that one is for Claude Code");
});

test("OUT-2 an agent that isn't installed has no buttons, and others have no way in", async (t) => {
  const { agents, mac } = setup(t, { find: async () => undefined });
  assert.deepEqual(await agents.list(), [
    { id: "claude", name: "Claude Code", state: "missing" },
    { id: "codex", name: "Codex", state: "missing" },
  ]);
  assert.equal((await agents.change("codex", "connect")).isOld, true);
  assert.deepEqual(await agents.test("codex"), { ok: false });
  await assert.rejects(agents.look("constructor"), /No such agent/);
  assert.equal(mac.calls.length, 0);
});

test("OUT-2 if removing fails, nothing is added", async (t) => {
  const program = { code: 1, out: "No such server\n" };
  const w = setup(t, { claude: { command: "/x/hey-isaac" }, program });
  const { ok, said } = await w.click("claude", "connect");
  assert.deepEqual([ok, said], [false, "No such server"]);
  assert.equal(w.starts().length, 1);
  assert.ok(!fs.existsSync(w.guide));
});

test("OUT-2 a claude that hangs is ended", async (t) => {
  const program = { done: new Promise(() => {}) };
  const w = setup(t, { program, limitMs: 20 });
  assert.equal((await w.click("claude", "connect")).ok, false);
  assert.ok(w.mac.calls.some(([f]) => f === "program.stop"));
  assert.ok(!fs.existsSync(w.guide));
});

test("OUT-2 the test works only if the agent's messenger came to Isaac's door", async (t) => {
  for (const [knocks, answer] of [
    [["mcp"], { ok: true }],
    [["do this"], { ok: false, said: "Failed to connect" }],
    [null, { ok: false, said: "Failed to connect" }],
  ]) {
    const { promise, resolve } = Promise.withResolvers();
    const program = {
      out: "isaac:\n  Status: Failed to connect\n",
      done: promise,
    };
    const w = setup(t, { claude: own, program });
    const result = w.agents.test("claude");
    while (!w.starts().length) await new Promise(setImmediate);
    if (knocks) w.knock(...knocks);
    resolve({ code: 0 });
    assert.deepEqual(await result, answer);
    assert.deepEqual(w.starts().map(typed), ["/opt/x y/claude mcp get isaac"]);
    assert.equal(w.listeners.size, 0);
  }
  // Before it is connected there is nothing to start.
  const without = setup(t);
  assert.deepEqual(await without.agents.test("claude"), { ok: false });
  assert.equal(without.starts().length, 0);
});

test("OUT-2 Codex is asked to start its servers, without an AI, and then to end", async (t) => {
  const w = setup(t, {
    program: { out: JSON.stringify({ transport: own }), code: 0 },
  });
  w.mac.next(
    "program.start",
    {},
    {
      answer: {
        id: 7,
        pid: 7,
        done: Promise.resolve({ code: 0 }),
        on(listener) {
          w.knock("mcp");
          listener("out", '{"id":1,"result":{}}\n');
          assert.ok(!w.mac.calls.some(([f]) => f === "program.end"));
          listener("out", '{"id":2,"result":{}}\n');
        },
      },
    },
  );
  assert.deepEqual(await w.agents.test("codex"), { ok: true });
  assert.equal(typed(w.starts()[1]), `${files.codex} app-server`);
  assert.equal(w.starts()[1].input, true);
  const [, , said] = w.mac.calls.find(([f]) => f === "program.write");
  assert.deepEqual(
    said
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line).method),
    ["initialize", "initialized", "mcpServerStatus/list"],
  );
  assert.ok(w.mac.calls.some(([f]) => f === "program.end"));
});

test("OUT-3 connecting also saves the guide, but never over one that is there", async (t) => {
  const { click, guide } = setup(t);
  const add = () => click("claude", "connect");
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
  const other = setup(t);
  fs.writeFileSync(path.join(other.home, ".claude"), "");
  const { ok, hasGuide } = await other.click("claude", "connect");
  assert.deepEqual([ok, hasGuide], [true, false]);
});

test("OUT-3 disconnecting takes away only the guide that Isaac saved", async (t) => {
  const w = setup(t, { claude: own });
  await w.click("claude", "connect");
  const { disconnect } = await w.agents.look("claude");
  assert.deepEqual(disconnect, [removeLine]);
  assert.equal((await w.click("claude", "disconnect")).ok, true);
  assert.ok(!fs.existsSync(path.dirname(w.guide)));
  assert.equal((await w.click("claude", "disconnect")).ok, true, "none there");
  await w.click("claude", "connect");
  fs.appendFileSync(w.guide, "mine");
  await w.click("claude", "disconnect");
  assert.ok(fs.existsSync(w.guide));
});
