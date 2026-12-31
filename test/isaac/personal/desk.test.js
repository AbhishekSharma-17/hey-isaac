// What the pages may ask for, without a window.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readdirSync, readFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { createWorld } = require("./pages-world");
const { createAccess } = require("../../../app/isaac/personal/access");
const { keyKind } = require("../../../app/isaac/personal/key-kind");
const { receivers } = require("../../../app/isaac/personal/receivers");
const { translate, translations } = require("../../../app/isaac/show/i18n");

const world = (t, options) => {
  const made = createWorld(options);
  t.after(() => rmSync(made.folder, { recursive: true, force: true }));
  return made;
};
const companies = (options) =>
  Object.fromEntries(
    receivers({ playbooks: [], ...options }).map((r) => [r.company, r.used]),
  );
const on = (...ids) => ids.map((id) => ({ id, name: id, ready: true }));

test("SAF-10 every company that can get something is named", () => {
  assert.deepEqual(companies({ connections: [] }), {});
  assert.deepEqual(
    companies({
      connections: [...on("anthropic"), { id: "google", ready: false }],
    }),
    { Anthropic: true },
  );
  // Without a choice Isaac may use any of them, and OpenRouter passes on.
  assert.deepEqual(companies({ connections: on("openrouter", "chatgpt") }), {
    OpenRouter: true,
    Anthropic: true,
    Google: true,
    OpenAI: true,
  });
});

test("SAF-10 BRN-16 a decision model that is off gets nothing", () => {
  const model = (connection) => ({ connection, model: "m" });
  const connections = on("anthropic", "google");
  const [fast, deep] = [model("anthropic"), model("anthropic")];
  const decide = model("google");
  for (const models of [
    { fast, deep },
    { decide, fast, deep },
  ]) {
    const of = (decisions) => companies({ connections, models, decisions });
    assert.deepEqual(of(false), { Anthropic: true, Google: false });
    assert.deepEqual(of(true), { Anthropic: true, Google: true });
  }
});

test("SAF-10 chosen models count wherever they are chosen", () => {
  const use = (connection, model) => ({ connection, model });
  const connections = [
    ...on("openrouter", "google"),
    { id: "server-1", name: "LM Studio", ready: true },
  ];
  const all = use("openrouter", "qwen/qwen3-vl");
  assert.deepEqual(
    companies({
      connections,
      models: { decide: all, fast: all, deep: use("openrouter", "~x-ai/grok") },
      whenPlanIsUp: { fast: use("openrouter", "newcomer/one") },
      playbooks: [{ models: { deep: use("server-1", "gemma") } }],
    }),
    {
      OpenRouter: true,
      Alibaba: true,
      xAI: true,
      newcomer: true,
      Google: false,
      "LM Studio": true,
    },
  );
});

test("SAF-10 whoever gets the voice is named, and a service for speech only if it is used", () => {
  const connections = [
    ...on("anthropic", "openrouter"),
    { id: "elevenlabs", name: "ElevenLabs", ready: true, speechOnly: true },
  ];
  const hears = (speech) =>
    Object.fromEntries(
      receivers({
        playbooks: [],
        connections,
        models: speech && { speech },
      })
        .filter((r) => r.hears || r.company === "ElevenLabs")
        .map((r) => [r.company, [r.hears, r.used, r.isServer]]),
    );
  assert.deepEqual(hears(), { ElevenLabs: [false, false, false] });
  assert.deepEqual(hears({ connection: "elevenlabs", model: "scribe_v3" }), {
    ElevenLabs: [true, true, false],
  });
  // OpenRouter passes the sound on.
  assert.deepEqual(
    hears({ connection: "openrouter", model: "openai/whisper-1" }),
    {
      OpenRouter: [true, true, false],
      OpenAI: [true, true, false],
      ElevenLabs: [false, false, false],
    },
  );
});

test("a key is recognised without sending it anywhere", () => {
  const rest = "0123456789abcdef";
  assert.equal(keyKind(" sk-ant-" + rest), "anthropic");
  assert.equal(keyKind("sk-or-v1-" + rest), "openrouter");
  assert.equal(keyKind("sk-proj-" + rest), "openai");
  assert.equal(keyKind("AIza" + rest), "google");
  assert.equal(keyKind("sk-" + rest), undefined);
  assert.equal(keyKind(rest), undefined);
});

test("SET-3 a key that can't be checked is kept, a wrong new one is not", async (t) => {
  const { desk, brains } = world(t);
  const key = "sk-ant-" + "0123456789abcdef";
  brains.next("models", { fails: "offline" });
  assert.deepEqual(await desk.connectKey(key, "anthropic"), {
    id: "anthropic",
    name: "Anthropic",
    ready: true,
    works: false,
    message: "Pretend: offline",
  });
  assert.ok((await brains.connections()).some((c) => c.ready));
  await desk.disconnect("anthropic");
  brains.next("models", { fails: "bad_key" });
  await assert.rejects(desk.connectKey(key, "anthropic"), /bad_key/);
  assert.ok(!(await brains.connections()).some((c) => c.ready));
});

test("a removed service leaves no choice of its models behind", async (t) => {
  const { desk, personal, fill } = world(t, {
    ready: ["openrouter", "google"],
  });
  await fill();
  const mine = (connection) => ({ connection, model: "m" });
  await desk.set("models", { fast: mine("openrouter"), deep: mine("google") });
  await desk.set("whenPlanIsUp", { fast: mine("openrouter") });
  const [, , book] = personal.playbooks();
  await desk.disconnect("openrouter");
  assert.deepEqual(personal.get("models"), { deep: mine("google") });
  assert.deepEqual(personal.get("whenPlanIsUp"), {});
  const { models, ...rest } = book;
  assert.ok(models);
  assert.deepEqual(personal.playbooks()[2], rest, "only its models");
});

test("signing out of ChatGPT leaves no role without a service", async (t) => {
  const { desk, personal } = world(t, { ready: ["chatgpt", "google"] });
  await desk.set("models", { fast: { connection: "chatgpt", model: "m" } });
  await desk.signOut();
  assert.deepEqual(personal.get("models"), {});
});

test("a refused key leaves nothing behind, and an earlier one stays", async (t) => {
  const { desk, brains } = world(t, { ready: ["anthropic"] });
  brains.next("connect", { fails: "bad_key" });
  await assert.rejects(
    desk.connectKey("sk-ant-" + "0123456789abcdef", "anthropic"),
  );
  const lines = await brains.connections();
  assert.ok(lines.find((c) => c.id === "anthropic").ready);
});

test("BRN-12 a key that can't be tried replaces a working one only if the user says so", async (t) => {
  const { desk, brains } = world(t, { ready: ["anthropic"] });
  const key = "sk-ant-" + "0123456789abcdef";
  brains.next("connect", { fails: "offline" });
  assert.deepEqual(await desk.connectKey(key, "anthropic"), {
    id: "anthropic",
    kept: true,
    message: "Pretend: offline",
  });
  const line = await desk.connectKey(key, "anthropic", true);
  assert.equal(line.ready, true);
  const [, given] = brains.calls.findLast(([f]) => f === "connect");
  assert.deepEqual(given, { id: "anthropic", key, anyway: true });
});

test("a service that refuses its key today keeps its place in the list", async (t) => {
  const { desk, brains } = world(t, { ready: ["anthropic"] });
  brains.next("models", { fails: "bad_key" });
  const line = await desk.connectKey(
    "sk-ant-" + "0123456789abcdef",
    "anthropic",
  );
  assert.equal(line.works, false);
  assert.ok(!brains.calls.some(([f]) => f === "disconnect"));
});

test("a new server that refuses isn't kept, and says why", async (t) => {
  const { desk, brains } = world(t);
  const server = { name: "LM Studio", address: "http://127.0.0.1:1234/v1" };
  brains.next("models", { fails: "bad_key" });
  await assert.rejects(desk.connectServer(server), /LM Studio needs a key/);
  assert.ok(brains.calls.some(([f]) => f === "disconnect"));
  brains.next("models", { fails: "bad_key" });
  await assert.rejects(
    desk.connectServer({ ...server, key: "abc" }),
    (e) => !/earlier/.test(e.message),
  );
});

test("BRN-3 a server is edited in place, and an address that can't be tried only if the user says so", async (t) => {
  const { desk, brains } = world(t);
  const server = { name: "LM Studio", address: "http://127.0.0.1:1234/v1" };
  const { id } = await desk.connectServer(server);
  const moved = { id, name: "Studio", address: "http://127.0.0.1:9999/v1" };
  brains.next("connect", { fails: "offline" });
  assert.deepEqual(await desk.connectServer(moved), {
    id,
    kept: true,
    message: "Pretend: offline",
  });
  const line = await desk.connectServer({ ...moved, anyway: true });
  assert.equal(line.name, "Studio");
  const [, given] = brains.calls.findLast(([f]) => f === "connect");
  assert.deepEqual(given, { ...moved, anyway: true });
});

test("SAF-10 Claude Code counts as Anthropic when commands are on", async (t) => {
  const { desk, commands } = world(t, { ready: ["google"] });
  const names = async () => (await desk.companies()).map((c) => c.company);
  const tools = [{ name: "claude", path: "/x/claude" }];
  assert.deepEqual(await names(), ["Google"]);
  await desk.set("commands", true);
  commands.next("tools", { answer: tools });
  assert.deepEqual(await names(), ["Google", "Anthropic"]);
  commands.next("tools", { answer: [] });
  assert.deepEqual(await names(), ["Google"], "it isn't installed");
  commands.next("tools", { fails: "late" });
  assert.deepEqual(await names(), ["Google", "Anthropic"], "nobody knows");
});

test("the pages open only the known addresses", async (t) => {
  const { desk, opened, brains } = world(t, { ready: ["chatgpt"] });
  await desk.openKeyPage("google");
  await desk.openKeyPage("constructor");
  await desk.openUsage();
  brains.next("connections", {
    answer: [{ id: "chatgpt", usagePage: "https://example.com/chatgpt.com/" }],
  });
  await desk.openUsage();
  assert.deepEqual(opened, [
    "https://aistudio.google.com/apikey",
    "https://chatgpt.com/codex/settings/usage",
  ]);
});

test("without Ear and Commands the pages still have something to show", async (t) => {
  const { desk } = world(t, {
    ear: undefined,
    commands: undefined,
    platform: "linux",
  });
  assert.deepEqual(await desk.speech(), []);
  assert.deepEqual(await desk.commands(), {
    tools: [],
    allowed: [],
    shortcuts: [],
    always: [],
  });
  assert.deepEqual(await desk.access(), []);
});

test("SET-2 the Mac asks for one permission at a time, and none is ever reset", async () => {
  const asked = [];
  let mic = "not-determined";
  const system = {
    isTrustedAccessibilityClient: (ask) => (
      ask && asked.push("control"),
      false
    ),
    getMediaAccessStatus: (kind) => (kind === "screen" ? "denied" : mic),
    askForMediaAccess: async (kind) => (asked.push(kind), (mic = "denied")),
  };
  const openPage = async (url) => void asked.push(url.split("?")[1]);
  const mac = createAccess({ system, openPage, platform: "darwin" });
  assert.deepEqual(mac.list(), [
    { id: "control", on: false },
    { id: "screen", on: false },
    { id: "mic", on: false },
  ]);
  assert.deepEqual(asked, [], "looking asks nothing");
  await mac.ask("mic");
  await mac.ask("mic");
  await mac.ask("screen");
  await mac.ask("control");
  await mac.ask("other");
  assert.deepEqual(asked, [
    "microphone",
    "Privacy_Microphone",
    "Privacy_ScreenCapture",
    "control",
    "Privacy_Accessibility",
  ]);
  const linux = createAccess({ system, openPage, platform: "linux" });
  assert.deepEqual(linux.list(), []);
  await linux.ask("mic");
  assert.equal(asked.length, 5);
  const code = readFileSync(
    join(__dirname, "../../../app/isaac/personal/access.js"),
    "utf8",
  );
  assert.doesNotMatch(code, /tccutil/);
});

test("SET-6 the pages are in English and can be translated", (t) => {
  const folder = join(__dirname, "../../../app/isaac/personal/pages");
  const other =
    /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  for (const file of readdirSync(folder))
    assert.doesNotMatch(readFileSync(join(folder, file), "utf8"), other, file);
  translations.xx = { "Saved, but not checked yet. {why}": "xx {why}" };
  t.after(() => delete translations.xx);
  const text = "Saved, but not checked yet. {why}";
  assert.equal(translate("xx", text, { why: "a" }), "xx a");
});

test("CAL-6 who was set up before gets Listen only with a microphone that is allowed", () => {
  const access = (platform, status) =>
    createAccess({
      system: {
        isTrustedAccessibilityClient: () => true,
        getMediaAccessStatus: () => status,
      },
      platform,
    });
  for (const [platform, status, whenOpened, mayListen] of [
    ["darwin", "granted", "listen", true],
    ["darwin", "denied", "type", false],
    ["darwin", "not-determined", "type", false],
    ["linux", "granted", "type", true], // nobody can tell
  ]) {
    const mac = access(platform, status);
    assert.equal(mac.whenOpened(), whenOpened);
    assert.equal(mac.mayListen(), mayListen);
  }
});

test("OUT-2 the desk names other agents only while the door is open, and changes one only as the user saw it", async (t) => {
  const { desk, agents } = world(t);
  assert.deepEqual(await desk.outside(), { state: "off" });
  for (const call of [
    () => desk.changeAgent("codex", "connect", []),
    () => desk.testAgent("codex"),
    () => desk.copyForAgents(),
  ])
    await assert.rejects(call, /Turn on/);
  await desk.set("outside", true);
  const found = await desk.outside();
  assert.equal(found.state, "open");
  assert.match(found.example, /hey-isaac "do this"$/);
  assert.match(found.config, /"args": \["mcp"\]/);
  const { isaac } = JSON.parse(found.config).mcpServers;
  assert.match(isaac.command, /hey-isaac$/);
  await desk.copyForAgents();
  assert.deepEqual(agents.copied, [found.config]);
  const [, codex] = found.agents;
  // Only what the user saw.
  await assert.rejects(
    desk.changeAgent("codex", "connect", ["else"]),
    /changed/,
  );
  assert.deepEqual(agents.ran, []);
  await desk.changeAgent("codex", "connect", codex.connect);
  assert.deepEqual(agents.ran, codex.connect);
  assert.deepEqual(await desk.testAgent("codex"), { ok: true });
  const without = world(t, { outside: undefined }).desk;
  assert.equal((await without.start()).has.outside, false);
  assert.deepEqual(await without.outside(), { state: "none" });
});
