// The button in Settings that adds Isaac to Claude Code, or repairs what is
// there (OUT-2). The user sees the exact commands first.
const fs = require("node:fs/promises");
const path = require("node:path");
const { lastLine } = require("../commands/jobs");
const { blackOut } = require("../commands/secrets");

/** A word as it must be typed in Terminal. */
const quoted = (word) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word);

/** The skill for Claude Code (OUT-3). The user may have changed theirs, so it stays. */
async function saveGuide(home) {
  const folder = path.join(home, ".claude", "skills", "isaac");
  const file = path.join(folder, "SKILL.md");
  try {
    await fs.mkdir(folder, { recursive: true });
    const there = await fs.readFile(file, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return ""; // also a link to nothing
    });
    if (there.trim()) return true;
    // In one step, so that half a guide never counts as one.
    await fs.copyFile(path.join(__dirname, "skill", "SKILL.md"), file + ".new");
    await fs.rename(file + ".new", file);
    return true;
  } catch {
    return false;
  }
}

/**
 * What Claude Code has under the name isaac, or null. Only this one entry of
 * its file is looked at, and nothing is started to find it.
 */
async function entryOf(home) {
  let entry;
  try {
    const text = await fs.readFile(path.join(home, ".claude.json"), "utf8");
    entry = JSON.parse(text).mcpServers?.isaac;
  } catch {
    // Not there or not readable. Then Claude Code itself says what is wrong.
  }
  if (!entry) return null;
  const { args, command, url } = entry;
  // Never its options or the end of its address, which may hold a key.
  const points = command ?? (URL.canParse(url) ? new URL(url).origin : "");
  return {
    isIsaac:
      path.basename(String(command)) === "hey-isaac" && args?.[0] === "mcp",
    points: blackOut(points).slice(0, 200),
  };
}

/**
 * claudeCode({ computer, home, claude, messenger }): claude is the path that
 * commands.tools() found, messenger the full path of `hey-isaac`. Gives
 * { shown, replaces, add() }: the commands, what they take away, and the click.
 */
async function claudeCode({
  computer,
  home,
  claude,
  messenger,
  limitMs = 30_000,
}) {
  const own = ["--scope", "user", "isaac"];
  const replaces = await entryOf(home);
  const commands = [
    ...(replaces ? [["mcp", "remove", ...own]] : []),
    ["mcp", "add", ...own, "--", messenger, "mcp"],
  ];

  async function run(args) {
    const run = await computer.program.start({
      program: claude,
      args,
      folder: home,
      env: {
        HOME: home,
        PATH: `${path.dirname(claude)}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
      },
    });
    let said = "";
    run.on((_, text) => (said += text));
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, limitMs, {});
    });
    const { code } = await Promise.race([run.done, late]);
    clearTimeout(timer);
    if (code === undefined) await computer.program.stop(run).catch(() => {});
    return { ok: code === 0, said: lastLine(said) };
  }

  return {
    shown: commands.map((args) => [claude, ...args].map(quoted).join(" ")),
    replaces,
    /** After the user's click: { ok, hasGuide }, or { ok: false, said } with its reason. */
    async add() {
      for (const args of commands) {
        const { ok, said } = await run(args);
        if (!ok) return { ok, said };
      }
      return { ok: true, hasGuide: await saveGuide(home) };
    },
  };
}

module.exports = { claudeCode, quoted };
