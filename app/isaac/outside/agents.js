// The buttons in Settings that connect Claude Code and Codex with Isaac, repair
// what is there, take it away and test it (OUT-2). Each agent changes its own
// settings with its own command, so everything else in them stays. The user sees
// the exact commands first.
const fs = require("node:fs/promises");
const path = require("node:path");
const { lastLine } = require("../commands/jobs");
const { blackOut } = require("../commands/secrets");

/** A word as it must be typed in Terminal. */
const quoted = (word) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word);

const ours = path.join(__dirname, "skill", "SKILL.md");
const guideIn = (home) =>
  path.join(home, ".claude", "skills", "isaac", "SKILL.md");

/** The skill for Claude Code (OUT-3). The user may have changed theirs, so it stays. */
async function saveGuide(home) {
  const file = guideIn(home);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const there = await fs.readFile(file, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return ""; // also a link to nothing
    });
    if (there.trim()) return true;
    // In one step, so that half a guide never counts as one.
    await fs.copyFile(ours, file + ".new");
    await fs.rename(file + ".new", file);
    return true;
  } catch {
    return false;
  }
}
/** Only if it is still exactly the one that Isaac saved. */
async function removeGuide(home) {
  try {
    const [there, own] = await Promise.all([
      fs.readFile(guideIn(home), "utf8"),
      fs.readFile(ours, "utf8"),
    ]);
    if (there !== own) return;
    await fs.rm(guideIn(home));
    await fs.rmdir(path.dirname(guideIn(home))); // fails if there is more in it
  } catch {
    // Without its guide, or with a changed one, there is nothing to do.
  }
}

const agents = {
  claude: {
    name: "Claude Code",
    /** Only this one entry of its file is looked at, and nothing is started to find it. */
    async entry({ home }) {
      const text = await fs.readFile(path.join(home, ".claude.json"), "utf8");
      return JSON.parse(text).mcpServers?.isaac;
    },
    // It doesn't replace an entry, so that one goes first.
    connect: (messenger, isThere) => [
      ...(isThere ? agents.claude.disconnect() : []),
      ["mcp", "add", "--scope", "user", "isaac", "--", messenger, "mcp"],
    ],
    disconnect: () => [["mcp", "remove", "--scope", "user", "isaac"]],
    connected: saveGuide,
    disconnected: removeGuide,
    // Starts the server isaac, says how that went, and ends.
    test: { args: ["mcp", "get", "isaac"] },
    reason: (said) => /^\s*Status:\s*(.+)$/m.exec(said)?.[1],
  },
  codex: {
    name: "Codex",
    async entry({ run }) {
      const { ok, out } = await run(["mcp", "get", "isaac", "--json"], 5_000);
      if (!ok) return null;
      const { enabled, transport } = JSON.parse(out);
      return enabled !== false && transport;
    },
    connect: (messenger) => [["mcp", "add", "isaac", "--", messenger, "mcp"]],
    disconnect: () => [["mcp", "remove", "isaac"]],
    // Nothing in `codex mcp` starts a server. This does, without an AI.
    test: {
      args: ["app-server"],
      says: [
        {
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "isaac", version: "1" } },
        },
        { method: "initialized" },
        { id: 2, method: "mcpServerStatus/list", params: {} },
      ],
      isAnswered: (said) => /^\{"id":2,/m.test(said),
    },
  },
};

/** { isIsaac, points }, without its options or the end of its address, which may hold a key. */
function described({ args, command, url }) {
  const points = command ?? (URL.canParse(url) ? new URL(url).origin : "");
  return {
    isIsaac:
      path.basename(String(command)) === "hey-isaac" && args?.[0] === "mcp",
    points: blackOut(points).slice(0, 200),
  };
}

/**
 * createAgents({ computer, home, find, messenger, onOwn })
 * find(name) -> the path of this program, or nothing. messenger: the full path of
 * `hey-isaac`. onOwn(listener) tells the words of each call that the door refused
 * because Isaac itself started the caller. It gives what ends that.
 */
function createAgents({
  computer,
  home,
  find,
  messenger,
  onOwn,
  limitMs = 30_000,
}) {
  const { program } = computer;

  const start = (file, args, more) =>
    program.start({
      program: file,
      args,
      folder: home,
      env: {
        HOME: home,
        PATH: `${path.dirname(file)}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
      },
      ...more,
    });
  /** Its code, once it is over. One that takes too long is stopped and has none. */
  async function ended(run, ms = limitMs) {
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, ms, {});
    });
    const { code } = await Promise.race([run.done, late]);
    clearTimeout(timer);
    if (code === undefined) await program.stop(run).catch(() => {});
    return code;
  }
  async function run(file, args, ms) {
    const run = await start(file, args);
    let [said, out] = ["", ""];
    run.on((stream, text) => {
      said += text;
      if (stream === "out") out += text;
    });
    return { ok: (await ended(run, ms)) === 0, said: lastLine(said), out };
  }

  /**
   * How an agent stands with Isaac. state: "missing" (not installed), "none",
   * "connected", "moved" (to another copy of Isaac) or "other" (something else
   * has the name isaac). connect and disconnect: the words of the commands.
   */
  async function stand(id) {
    if (!Object.hasOwn(agents, id)) throw Error("No such agent");
    const agent = agents[id];
    const file = await find(id);
    if (!file) return { state: "missing" };
    // Not there or not readable. Then the agent itself says what is wrong.
    const entry = await Promise.resolve(
      agent.entry({ home, run: (args, ms) => run(file, args, ms) }),
    ).catch(() => null);
    const { isIsaac, points } = entry ? described(entry) : {};
    return {
      file,
      points,
      state: !entry
        ? "none"
        : !isIsaac
          ? "other"
          : entry.command === messenger
            ? "connected"
            : "moved",
      connect: agent.connect(messenger, Boolean(entry)),
      disconnect: agent.disconnect(),
    };
  }
  const shown = (file, commands) =>
    commands.map((args) => [file, ...args].map(quoted).join(" "));

  async function look(id) {
    const { file, state, points, connect, disconnect } = await stand(id);
    return {
      id,
      name: agents[id].name,
      state,
      ...(file && {
        points,
        connect: shown(file, connect),
        disconnect: shown(file, disconnect),
      }),
    };
  }

  return {
    list: () => Promise.all(Object.keys(agents).map(look)),
    look,
    /**
     * After the user's click. how: "connect" or "disconnect". seen: the commands
     * they saw, and only exactly those run. { ok, hasGuide }, or { ok: false, said }
     * with the agent's reason. isOld: they saw something else.
     */
    async change(id, how, seen) {
      const { file, ...now } = await stand(id);
      const commands = ["connect", "disconnect"].includes(how) && now[how];
      if (
        !commands ||
        JSON.stringify(shown(file, commands)) !== JSON.stringify(seen)
      )
        return { ok: false, isOld: true };
      for (const args of commands) {
        const { ok, said } = await run(file, args);
        if (!ok) return { ok, said };
      }
      const after = await agents[id][how + "ed"]?.(home);
      return { ok: true, hasGuide: after ?? true };
    },
    /**
     * Lets the agent start its server isaac, and waits for that at Isaac's door.
     * The door still refuses it, because Isaac started it (OUT-9). But it has
     * come the whole way then. { ok }, or { ok: false, said }.
     */
    async test(id) {
      const { file, state } = await stand(id);
      if (state !== "connected") return { ok: false };
      const { test, reason } = agents[id];
      let hasArrived = false;
      // An agent that a task of Isaac starts in the same seconds would count too.
      const off = onOwn(([word]) => {
        if (word === "mcp") hasArrived = true;
      });
      try {
        const run = await start(file, test.args, { input: Boolean(test.says) });
        let said = "";
        run.on((_, text) => {
          said += text;
          if (test.isAnswered?.(said)) program.end(run).catch(() => {});
        });
        if (test.says)
          await program.write(
            run,
            test.says.map((line) => JSON.stringify(line) + "\n").join(""),
          );
        await ended(run); // so that a late knock never counts for the next test
        return hasArrived
          ? { ok: true }
          : { ok: false, said: blackOut(reason?.(said) ?? "") };
      } finally {
        off();
      }
    },
  };
}

module.exports = { createAgents, quoted };
