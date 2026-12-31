// Neighbours for the pages: pretend services, made-up models and a few runs.
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const {
  createPersonal,
  openSaved,
} = require("../../../app/isaac/personal/index");
const { createDesk } = require("../../../app/isaac/personal/desk");
const { part } = require("../../../app/isaac/parts");
const { createRecordings } = require("../../../app/isaac/recordings");
const { english } = require("../../../app/isaac/personal/texts");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");
const { cipher, task, final } = require("./setup-parts");

const names = {
  anthropic: "Anthropic",
  google: "Google",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  elevenlabs: "ElevenLabs",
  chatgpt: "ChatGPT plan",
};
const speechModels = {
  elevenlabs: [
    { id: "scribe_v3", name: "Scribe v3", usdPerHour: 0.2 },
    { id: "scribe_v2", name: "Scribe v2", usdPerHour: 0.2 },
  ],
  openai: [{ id: "whisper-1", name: "whisper-1", usdPerHour: 0.36 }],
  openrouter: [
    {
      id: "maker/live",
      name: "maker/live",
      usdPerHour: 0.22,
      isByTime: true,
    },
  ],
  "server-1": [],
};
const offered = {
  ...speechModels,
  openrouter: [
    {
      ...speechModels.openrouter[0],
      name: "Maker: Live",
      live: "elevenlabs_scribe",
    },
    { id: "maker/other", name: "Maker: Other", usdPerHour: 0 },
    { id: "maker/hears", name: "Maker: Hears" },
  ],
  "server-1": [{ id: "whisper-large-v3", name: "whisper-large-v3" }],
};
const models = [
  ["anthropic/claude-haiku-4.5", "Claude Haiku 4.5", true, []],
  ["google/gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", true, ["decides"]],
  ["openai/gpt-oss-20b", "GPT-OSS 20B", false, []],
  ["anthropic/claude-sonnet-5.6", "Claude Sonnet 5.6", true, ["strongest"]],
  ...Array.from({ length: 90 }, (_, i) => [
    `maker/model-${i}`,
    `Model ${i}`,
    i % 2 === 0,
    [],
  ]),
].map(([id, name, sees, marks]) => ({ id, name, sees, marks }));

/**
 * createWorld({ platform, ready, vault }): ready: the ids of connected services.
 * vault: the state of the saved logins, on a computer that can fill them in.
 */
function createWorld({ platform = "darwin", ready = [], vault, ...more } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "isaac-pages-"));
  const connected = new Map(ready.map((id) => [id, names[id]]));
  const addresses = new Map(); // of the user's own servers
  const allowed = new Map([
    ["a1", { id: "a1", folder: "~/Projects/website", kind: "folder" }],
    ["a2", { id: "a2", folder: "~/Projects/website", kind: "git commit" }],
  ]);
  const access = { control: false, screen: false, mic: false };
  // Whether the computer starts Isaac. mayStart: what the user allows in its settings.
  const login = { asked: false, mayStart: true, available: true };
  let list = [];
  const tasks = pretend("tasks", {
    list: () => list,
    offer: "handled",
    start: (request, playbookId, ready) =>
      ready && task({ id: "run", request, playbookId }),
  });
  const brains = pretend("brains", {
    connections: () => [
      ...[...connected].map(([id, name]) => ({
        id,
        name,
        ready: true,
        ...(addresses.has(id) && { address: addresses.get(id) }),
        ...(id === "elevenlabs" && { speechOnly: true }),
        ...(id === "chatgpt" && {
          usagePage: "https://chatgpt.com/codex/settings/usage",
        }),
      })),
      ...Object.entries(names)
        .filter(([id]) => !connected.has(id))
        .map(([id, name]) => ({
          id,
          name,
          ready: false,
          ...(id === "elevenlabs" && { speechOnly: true }),
        })),
    ],
    writer: { service: "OpenRouter", model: "anthropic/claude-sonnet-5.6" },
    write: () =>
      JSON.stringify({
        name: "Monthly invoice",
        purpose: "Makes the invoice of a month and saves it.",
        steps: [{ id: "2", effect: "none" }],
        asks: [{ id: "3", label: "Month" }],
      }),
    connect({ id = "server-1", name = names[id], address }) {
      connected.set(id, name);
      if (address) addresses.set(id, address);
      return { id, name, ready: true, ...(address && { address }) };
    },
    disconnect: (id) => void connected.delete(id),
    signIn: () => void connected.set("chatgpt", names.chatgpt),
    signOut() {
      connected.delete("chatgpt");
      return { revoked: true };
    },
    uses: () =>
      connected.has("openrouter")
        ? { fast: { connection: "openrouter", model: "x/claude-haiku-5.5" } }
        : {},
    models: () => models,
    speechModels: (id) => speechModels[id] ?? null,
    listSpeech: (id) => offered[id],
    test: { result: "ready", message: "Ready. It answered in 0.8 seconds." },
    cost: ({ playbookId, taskId }) =>
      taskId === "r2"
        ? { usd: 0, unknown: 2, planCalls: 0 }
        : taskId
          ? { usd: 0.034, unknown: 0, planCalls: 0 }
          : playbookId === "general"
            ? { usd: 3.1, unknown: 2, planCalls: 0 }
            : playbookId
              ? { usd: 1.28, unknown: 0, planCalls: 0 }
              : { usd: 4.38, unknown: 2, planCalls: 0 },
  });
  const heard = [
    {
      id: "whisper-base",
      name: "Whisper base",
      sizeMb: 60,
      memoryMb: 230,
      languages: ["en"],
      good: "Built in. English, and simple requests in many other languages.",
      state: "ready",
    },
    {
      id: "qwen3-asr-0.6b",
      name: "Qwen3-ASR 0.6B",
      sizeMb: 850,
      memoryMb: 1000,
      languages: ["en"],
      good: "Best for English.",
      state: "none",
      available: false,
    },
    {
      id: "nemotron-3.5-asr-0.6b",
      name: "Nemotron 3.5 ASR 0.6B",
      sizeMb: 751,
      memoryMb: 900,
      languages: ["hi", "en"],
      good: "Best for Hindi, and for Hindi and English mixed.",
      state: "none",
    },
  ];
  const nemotron = heard[2];
  const ear = pretend("ear", {
    models: () => heard,
    async download(id) {
      if (id === "whisper-base") return void (heard[0].state = "ready");
      nemotron.state = "loading";
      nemotron.percent = 43;
      await more.loaded;
      nemotron.state = "ready";
    },
    remove: (id) => void (heard.find((m) => m.id === id).state = "none"),
    test: { seconds: 0.6, verdict: "Runs well on this computer" },
    testService: { seconds: 0.7 },
    // As the real one: saved only if the keys arrived.
    async record(action, keys, playbookId) {
      if (keys === "ctrl+f9")
        return { keys, received: false, reason: "not_received" };
      const all = personal.get("shortcuts");
      const one = { action, keys, ...(playbookId && { playbookId }) };
      await personal.set("shortcuts", [...all, one]);
      return { keys, received: true };
    },
  });
  const commands = pretend("commands", {
    tools: [
      { name: "gh", path: "/x/gh", version: "2.80", signedIn: true },
      { name: "git", path: "/x/git", version: "2.51" },
      { name: "vercel", path: "/x/vercel", version: "48.2", signedIn: false },
      { name: "claude", path: "/x/claude", version: "2.2", signedIn: true },
    ],
    allowed: () => [...allowed.values()],
    allow: (path) =>
      void allowed.set(path, { id: path, folder: path, kind: "folder" }),
    remove: (id) => void allowed.delete(id),
  });
  // Other programs: the door, and the agents that can be connected with it.
  const messenger = "/Applications/Isaac.app/Contents/Resources/hey-isaac";
  const agents = {
    states: { claude: "none", codex: "none" },
    points: undefined,
    answers: [], // of the next clicks, before it works
    test: { ok: true },
    ran: [],
    copied: [],
  };
  const look = async (id) => {
    const state = agents.states[id];
    const add = {
      claude: `mcp add --scope user isaac -- ${messenger} mcp`,
      codex: `mcp add isaac -- ${messenger} mcp`,
    }[id];
    const remove =
      id === "claude" ? "mcp remove --scope user isaac" : "mcp remove isaac";
    const isThere = id === "claude" && state !== "none";
    return {
      id,
      name: { claude: "Claude Code", codex: "Codex" }[id],
      state,
      ...(state !== "missing" && {
        points: agents.points,
        connect: [...(isThere ? [remove] : []), add].map(
          (c) => `/x/${id} ${c}`,
        ),
        disconnect: [`/x/${id} ${remove}`],
      }),
    };
  };
  const outside = {
    messenger,
    state: async () => (personal.get("outside") ? "open" : "off"),
    copy: async (text) => void agents.copied.push(text),
    agents: {
      list: () => Promise.all(["claude", "codex"].map(look)),
      async change(id, how, seen) {
        const now = (await look(id))[how];
        if (String(now) !== String(seen)) return { ok: false, isOld: true };
        const answer = agents.answers.shift() ?? { ok: true, hasGuide: true };
        if (answer.ok) {
          agents.ran.push(...now);
          agents.states[id] = how === "connect" ? "connected" : "none";
        }
        return answer;
      },
      test: async () => agents.test,
    },
  };
  const logins =
    vault &&
    pretend("logins", {
      state: () => vault,
      window: (which) => which === "setup" && void (vault.place = "own"),
      lock: () => void (vault.locked = true),
    });
  const saved = openSaved({ folder, cipher });
  const personal = part("personal", createPersonal({ saved, tasks, brains }));
  const opened = [];
  const mac = computer({ watches: platform === "darwin" });
  const sign = {
    show: async (act) => void (sign.act = act),
    hide: () => (sign.act = null),
  };
  const recordings = part(
    "recordings",
    createRecordings({
      computer: mac,
      tasks,
      personal,
      brains,
      show: pretend("show"),
      sign,
      own: ["Isaac"],
      mayLeave: async () => true,
      note: () => {},
      openPage: () => {},
      tr: english,
    }),
  );
  const desk = createDesk({
    saved,
    personal,
    recordings,
    brains,
    ear,
    commands,
    logins,
    outside,
    platform,
    access: {
      list: () =>
        platform === "darwin"
          ? Object.entries(access).map(([id, on]) => ({ id, on }))
          : [],
      ask: async (id) => void (access[id] = true),
    },
    login: {
      status: () => ({
        available: login.available,
        enabled: login.asked && login.mayStart,
        waits: login.asked && !login.mayStart,
        error: "",
      }),
      set: (on) => void (login.asked = on),
    },
    openPage: async (url) => void opened.push(url),
    chooseFolder: async () => "~/Projects/shop",
    macShortcuts:
      platform === "darwin"
        ? async () => ["Resize pictures", "Start focus"]
        : undefined,
    appName: (id) => ({ "com.example.chess": "Chess" })[id],
    ...more,
  });
  const set = (next) => {
    list = next;
    tasks.tell("change", next);
  };

  /** Two playbooks, facts, runs and answers, as after a few weeks. */
  async function fill() {
    const say = async (text) =>
      personal.remember(
        await personal.propose(final("remember that " + text)),
        "c" + text,
      );
    await say("the accountant is Priya");
    await say("my editor is Zed");
    const [general] = personal.playbooks();
    await personal.save({ ...general, instructions: "Keep my mails short." });
    const { playbook } = await personal.save({
      id: "new",
      name: "Weekly invoices",
      instructions:
        "Goal: Save all new invoices.\nSteps:\n1. Open Mail and search for “invoice”.\n2. Save each PDF in Finance.\nRules: Never reply to a supplier.\nDone when: No new invoice is left.",
      usesGeneral: true,
      apps: ["Mail", "Finder"],
      models: {
        deep: {
          connection: "openrouter",
          model: "anthropic/claude-sonnet-5.6",
        },
      },
      facts: [],
      recordings: [],
    });
    await personal.save({
      ...playbook,
      id: "new",
      name: "Friday report",
      apps: undefined,
      models: undefined,
    });
    await personal.open(playbook.id);
    await say("invoices from Acme come as a link");
    await say("the folder is Finance/2026/Suppliers");
    await personal.open("general");
    for (const [id, playbookId, state] of [
      ["r1", playbook.id, "done"],
      ["r2", "general", "failed"],
      ["r3", playbook.id, "stopped"],
    ]) {
      set([task({ id, playbookId, state: "running" })]);
      set([task({ id, playbookId, state })]);
      await new Promise(setImmediate);
    }
    await personal.set("picturesOfApps", {
      "com.example.chess": "yes",
      "com.example.draw": "no",
    });
    await personal.set("monthlyLimit", 20);
    await personal.set("commands", true);
    await personal.set("outside", true);
    await personal.set("macShortcuts", ["Resize pictures"]);
    await personal.set("shortcuts", [
      { action: "open", keys: "ctrl+alt+i" },
      { action: "talk", keys: "rightOption" },
      { action: "playbook", keys: "ctrl+alt+w", playbookId: playbook.id },
    ]);
    const step = (label) => ({
      id: label,
      label,
      needs: [],
      status: "done",
      irreversible: false,
    });
    set([
      task({
        id: "list",
        request: "Rename the photos from the trip",
        state: "done",
        steps: [step("Open the folder Trip"), step("Rename the 24 photos")],
      }),
    ]);
    return playbook;
  }
  return {
    folder,
    personal,
    saved,
    tasks,
    recordings,
    mac,
    sign,
    brains,
    ear,
    commands,
    logins,
    agents,
    login,
    desk,
    opened,
    fill,
    set,
  };
}

module.exports = { createWorld };
