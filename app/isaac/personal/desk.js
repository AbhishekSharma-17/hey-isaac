// What the pages may ask for, and nothing else. The pages show what the other
// parts answer and send back what the user chose. They decide nothing.
const { randomUUID } = require("node:crypto");
const { homedir } = require("node:os");
const { sep } = require("node:path");
const { keyKind } = require("./key-kind");
const { lacks } = require("./lacks");
const { receivers } = require("./receivers");
const { longest } = require("./facts");
const { english } = require("./texts");
const { short } = require("./context");
const { longestName, outline } = require("./draft");
const { longestText } = require("./index");
const { loginsDesk } = require("../logins/desk");
const { recordingDesk } = require("../recordings/desk");
const { quoted } = require("../outside/agents");

// The user chooses these on a page. The rest has its own way or none.
const onPages = [
  "models",
  "whenPlanIsUp",
  "decisions",
  "hurry",
  "monthlyLimit",
  "macShortcuts",
  "size",
  "language",
  "speechModel",
  "whenOpened",
  "micSharedWith",
  "theme",
  "mode",
  "quiet",
  "cursor",
  "browser",
  "asks",
  "commands",
  "passwords",
  "outside",
  "keepRequests",
  "isSetUp",
];
const keyPages = {
  anthropic: "https://platform.claude.com/settings/keys",
  elevenlabs: "https://elevenlabs.io/app/settings/api-keys",
  google: "https://aistudio.google.com/apikey",
  openai: "https://platform.openai.com/api-keys",
  openrouter: "https://openrouter.ai/settings/keys",
};
const toolNames = {
  gh: "GitHub",
  vercel: "Vercel",
  railway: "Railway",
  supabase: "Supabase",
  brew: "Homebrew",
  docker: "Docker",
  claude: "Claude Code",
};
const home = homedir();
const fromHome = (folder) =>
  folder.startsWith(home + sep) ? "~" + folder.slice(home.length) : folder;
const shownRuns = 200;
const loginItems =
  "x-apple.systempreferences:com.apple.LoginItems-Settings.extension";
const usage = /^https:\/\/chatgpt\.com\//;

const sample = (c) => ({
  back: c["surface-solid"],
  text: c.text,
  quiet: c["text-3"],
  listen: c["state-listen"],
  act: c["state-act"],
  accent: c.accent,
});
const monthNow = (at) => {
  const day = new Date(at);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
};

/**
 * createDesk({ saved, personal, recordings, brains, ear, commands, access, openPage, … }).
 * Left out: ear, commands, logins, outside or macShortcuts() if this computer has none.
 * outside: { state(), messenger, copy(text), agents }: the door for other programs,
 * the path of hey-isaac, the clipboard, and outside/agents.js.
 * login: whether the computer starts Isaac, see app/login.js.
 * openPage(url) opens the user's browser. chooseFolder() -> a path, or nothing.
 * supports(name): whether this computer can do something of platform.js.
 * appName(id) -> how the user knows this app, or nothing. platform: like Node's.
 * themes: Show's design/themes.json, only for their small pictures.
 */
function createDesk({
  saved: { files, library },
  personal,
  recordings,
  brains,
  ear,
  commands,
  logins,
  outside,
  access,
  login,
  openPage,
  chooseFolder,
  macShortcuts,
  appName = () => undefined,
  themes = {},
  memoryGb = 16,
  supports = () => true,
  platform = process.platform,
  tr = english,
  now = Date.now,
}) {
  let draft = null; // a finished list, until it is saved or put away
  personal.on("change", (key, value) => {
    if (key === "draft") draft = value;
  });
  const must = (done) => {
    if (done?.error) throw Error(done.error);
    return done;
  };
  const set = async (key, value) => must(await personal.set(key, value));

  /**
   * -> the connection. kept: the new key or address couldn't be tried, so what
   * was there stays until the user wants the new one anyway.
   */
  async function connect(connection, anyway) {
    const { id } = connection;
    const had = !!id && (await isReady(id));
    try {
      const line = await brains.connect({
        ...connection,
        ...(anyway && { anyway }),
      });
      return await checked(line, had);
    } catch (error) {
      // Only the services' own reasons have a code.
      if (!had || !error.code || error.code === "bad_key") throw error;
      return { id, kept: true, message: error.message };
    }
  }
  async function connectKey(key, id, anyway) {
    const from = keyKind(key);
    if (from && from !== id) {
      const all = await brains.connections();
      const name = (c) => all.find((x) => x.id === c)?.name ?? c;
      throw Error(
        tr("This is a key from {other}, not from {name}. It wasn’t sent.", {
          other: name(from),
          name: name(id),
        }),
      );
    }
    return connect({ id, key }, anyway);
  }
  const isReady = async (id) =>
    (await brains.connections()).some((c) => c.id === id && c.ready);
  /** Asks for the list of models. It costs nothing and shows if the key works. */
  async function checked(line, hadOne) {
    try {
      const found = await brains.models(line.id);
      return { ...line, works: true, models: found.length };
    } catch (error) {
      // A connection from before stays, even if the service refuses it today.
      if (error.code === "bad_key" && !hadOne) {
        await brains.disconnect(line.id);
        throw error;
      }
      return { ...line, works: false, message: error.message };
    }
  }

  /** Coding work goes to the user's own Claude Code, if commands are on. */
  async function usesClaudeCode() {
    if (!commands || !personal.get("commands")) return false;
    const tools = await commands.tools().catch(() => null);
    return !tools || tools.some((t) => t.name === "claude");
  }
  /** The agents that can be connected, while the door is open for them. */
  async function openAgents() {
    if ((await outside?.state()) !== "open")
      throw Error(tr("Turn on “Let other programs ask Isaac” first."));
    return outside.agents;
  }
  /** What any other agent needs to find Isaac, as most of them write it. */
  const mcpText = () =>
    JSON.stringify(
      { mcpServers: { isaac: { command: outside.messenger, args: ["mcp"] } } },
      null,
      2,
    ).replace(/\[\s+"mcp"\s+\]/, '["mcp"]');
  /** A role can't use a service that is gone. It goes back to automatic. */
  async function forgetChoices(id) {
    const without = (choice) =>
      Object.fromEntries(
        Object.entries(choice).filter(([, c]) => c.connection !== id),
      );
    const uses = (choice) =>
      Object.values(choice ?? {}).some((c) => c.connection === id);
    for (const key of ["models", "whenPlanIsUp"])
      if (uses(personal.get(key))) await set(key, without(personal.get(key)));
    for (const { models, ...book } of personal.playbooks()) {
      if (!uses(models)) continue;
      const left = without(models);
      must(
        await personal.save({
          ...book,
          ...(Object.keys(left).length && { models: left }),
        }),
      );
    }
  }

  const desk = {
    /** Everything a page needs to begin. */
    start: async () => ({
      platform,
      settings: Object.fromEntries(onPages.map((k) => [k, personal.get(k)])),
      limits: { fact: longest, short, text: longestText, name: longestName },
      outline,
      themes: Object.entries(themes).map(([id, { label, light, dark }]) => ({
        id,
        label,
        light: sample(light),
        dark: sample(dark),
      })),
      memoryGb,
      has: {
        ear: Boolean(ear),
        commands: Boolean(commands),
        passwords: Boolean(logins),
        outside: Boolean(outside),
        macShortcuts: Boolean(macShortcuts),
      },
      problems: files.problems.map(({ name, restored }) => ({
        what: name.includes("/recordings/")
          ? "recording"
          : name.startsWith("playbooks/")
            ? "playbook"
            : "settings",
        restored,
      })),
    }),
    async set(key, value) {
      if (!onPages.includes(key))
        throw Error(tr("This can’t be changed here."));
      await set(key, value);
    },

    // ---- AI services
    connections: () => brains.connections(),
    connectKey,
    async connectServer({ id, name, address, key, anyway }) {
      const server = { ...(id && { id }), name, address, ...(key && { key }) };
      try {
        return await connect(server, anyway);
      } catch (error) {
        if (key || error.code !== "bad_key") throw error;
        throw Error(tr("{name} needs a key.", { name }));
      }
    },
    async disconnect(id) {
      await brains.disconnect(id);
      await forgetChoices(id);
    },
    async signIn() {
      await brains.signIn();
    },
    async signOut() {
      const { revoked } = (await brains.signOut()) ?? {};
      await forgetChoices("chatgpt");
      return { revoked: revoked !== false };
    },
    async openKeyPage(id) {
      if (Object.hasOwn(keyPages, id)) await openPage(keyPages[id]);
    },
    async openUsage() {
      const page = (await brains.connections()).find(
        (c) => c.id === "chatgpt",
      )?.usagePage;
      if (usage.test(page)) await openPage(page);
    },
    uses: () => brains.uses(),
    models: (id) => brains.models(id),
    async testKey(id) {
      return { models: (await brains.models(id)).length };
    },
    testModel: ({ connection, model }, role) =>
      brains.test(connection, model, role),

    // ---- Costs and history
    async costs() {
      const month = monthNow(now());
      const books = personal.playbooks();
      const [all, ...each] = await Promise.all([
        brains.cost({ month }),
        ...books.map((b) => brains.cost({ month, playbookId: b.id })),
      ]);
      return {
        month,
        all,
        playbooks: books
          .map(({ id, name }, i) => ({ id, name, ...each[i] }))
          .filter((b) => b.usd || b.unknown || b.planCalls),
      };
    },
    history: async (id) =>
      personal
        .playbooks()
        .filter((b) => !id || b.id === id)
        .flatMap((b) =>
          library.runs(b.id).map((run) => ({ ...run, playbook: b.name })),
        )
        .sort((a, b) => b.at - a.at)
        .slice(0, shownRuns),

    // ---- Playbooks and facts
    playbooks: async () => ({
      list: personal.playbooks(),
      active: personal.active().id,
      draft,
    }),
    /** The page sends its form. Facts and recordings have their own ways. */
    async savePlaybook({ id, name, instructions, usesGeneral, models, apps }) {
      const { playbook } = must(
        await personal.save({
          id,
          name,
          instructions,
          usesGeneral,
          ...(models && Object.keys(models).length && { models }),
          ...(apps && { apps }),
          facts: [],
          recordings: [],
        }),
      );
      if (id === "new") draft = null;
      return playbook;
    },
    async dropDraft() {
      draft = null;
    },
    async openPlaybook(id) {
      await personal.open(id);
    },
    runPlaybook: async (id) => must(await personal.run(id)),
    /** Typed into the field for facts and saved with a click: the user's own “remember…”. */
    async addFact(text, scope) {
      const at = now();
      const final = {
        utteranceId: "typed-" + randomUUID(),
        text: /^\s*remember\b/i.test(text) ? text : "Remember that " + text,
        startedAt: at,
        endedAt: at,
        source: "typed",
      };
      const found = await personal.propose(final, scope);
      if (!found)
        throw Error(
          tr("Write it as a fact, such as “The accountant is Priya”."),
        );
      const done = await personal.remember(found, randomUUID());
      must(done);
      return { warning: found.warning };
    },
    async forget(scope, factId, lossId) {
      const done = must(await personal.forget(scope, factId, lossId));
      const { draft, isOn } = recordings.state();
      if (scope === "everything" && done.loss && (draft || isOn))
        done.loss.lines.push(tr("The recording that isn’t saved yet"));
      return done;
    },
    removePlaybook: async (id, lossId) =>
      must(await personal.remove(id, lossId)),
    ...recordingDesk({
      recordings,
      isShut: library.isShut,
      // The runs stay with the playbook they were for, also if a recording moves.
      lastRuns: () =>
        Object.fromEntries(
          personal
            .playbooks()
            .flatMap((b) => library.runs(b.id))
            .filter((run) => run.recording)
            .sort((a, b) => a.at - b.at)
            .map((run) => [run.recording, run.at]),
        ),
      must,
    }),
    ...loginsDesk({ logins, tr }),

    // ---- Voice and shortcuts
    async speech() {
      return ear ? ear.models() : [];
    },
    testSpeech: (id) => ear.test(id),
    /** It is used as soon as it is there. */
    async downloadSpeech(id) {
      await ear.download(id);
      await set("speechModel", id);
    },
    stopSpeech: (id) => ear.cancel(id),
    async removeSpeech(id) {
      if (personal.get("speechModel") === id) {
        const others = (await ear.models()).filter((m) => m.id !== id);
        const next = others.find((m) => m.state === "ready");
        if (next) await set("speechModel", next.id);
      }
      await ear.remove(id);
    },
    /** Those that can read a recording. models: with their price, or none if nobody knows. */
    async speechServices() {
      const all = await brains.connections();
      const each = await Promise.all(
        all.map(async ({ id, name, ready }) => ({
          id,
          name,
          ready,
          models: await brains.speechModels(id),
        })),
      );
      return each.filter((s) => s.models);
    },
    speechList: (id) => brains.listSpeech(id),
    testService: (use) => ear.testService(use),
    shortcuts: async () => personal.get("shortcuts"),
    /** Ear waits until the keys really arrive, and saves them then. */
    record: (action, keys, playbookId) => ear.record(action, keys, playbookId),
    async removeShortcut(keys) {
      const left = personal.get("shortcuts").filter((s) => s.keys !== keys);
      await set("shortcuts", left);
    },

    // ---- Start with the computer. Only the system knows if it's on
    login: async () => login?.status() ?? { available: false },
    startAtLogin: async (on) => login.set(on),
    openLoginItems: () => openPage(loginItems),

    // ---- Commands
    async commands() {
      // What “Always allow” in a question covers (hands/lasting.js)
      const always = personal.get("alwaysAllowed");
      if (!commands) return { tools: [], allowed: [], shortcuts: [], always };
      const [tools, allowed, shortcuts] = await Promise.all([
        personal.get("commands") ? commands.tools() : [],
        commands.allowed(),
        macShortcuts?.() ?? [],
      ]);
      return {
        tools: tools.map((t) => ({ ...t, name: toolNames[t.name] ?? t.name })),
        allowed: allowed.map((a) => ({ ...a, folder: fromHome(a.folder) })),
        shortcuts,
        always,
      };
    },
    async allowFolder() {
      const folder = await chooseFolder();
      if (folder) await commands.allow(folder);
    },
    removeAllowed: (id) => commands.remove(id),
    /** Isaac asks again the next time. */
    async askAgain({ kind, app, site }) {
      const isIt = (a) => a.kind === kind && a.app === app && a.site === site;
      const left = personal.get("alwaysAllowed").filter((a) => !isIt(a));
      await set("alwaysAllowed", left);
    },

    // ---- Other programs
    async outside() {
      const state = outside ? await outside.state() : "none";
      if (state !== "open") return { state };
      return {
        state,
        agents: await outside.agents.list().catch(() => []),
        config: mcpText(),
        example: `${quoted(outside.messenger)} "do this"`,
      };
    },
    /** how: "connect" or "disconnect". seen: the commands that the user saw. Only exactly those run. */
    async changeAgent(id, how, seen) {
      const done = await (await openAgents()).change(id, how, seen);
      if (done.isOld)
        throw Error(tr("Something changed. Close this and open it again."));
      return done;
    },
    testAgent: async (id) => (await openAgents()).test(id),
    async copyForAgents() {
      await openAgents();
      await outside.copy(mcpText());
    },

    // ---- Privacy
    async companies() {
      return receivers({
        connections: await brains.connections(),
        models: personal.get("models"),
        whenPlanIsUp: personal.get("whenPlanIsUp"),
        decisions: personal.get("decisions"),
        playbooks: personal.playbooks(),
        hasClaudeCode: await usesClaudeCode(),
      });
    },
    async pictures() {
      const answers = Object.entries(personal.get("picturesOfApps"));
      return Promise.all(
        answers.map(async ([id, answer]) => ({
          id,
          answer,
          name: (await appName(id)) || null,
        })),
      );
    },
    /** Isaac asks again the next time it needs a picture of this app. */
    async takeBack(id) {
      const { [id]: _, ...rest } = personal.get("picturesOfApps");
      await set("picturesOfApps", rest);
    },
    access: async () => access.list(),
    lacks: async () =>
      lacks({
        supports,
        hears: (await desk.speech()).some((m) => m.state === "ready"),
        platform,
        tr,
      }),
    async askAccess(id) {
      await access.ask(id);
    },
  };
  return desk;
}

module.exports = { createDesk };
