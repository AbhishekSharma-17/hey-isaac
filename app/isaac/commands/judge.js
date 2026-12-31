// Sorts a command (CMD-4 to CMD-11). Only what is on the list of reading.js,
// word for word, runs without a question. Everything that this file can't read
// with certainty ends in "unknown", which asks.
const path = require("node:path");
const { fingerprint, readable, repository } = require("./git");
const { changes, isHarmless } = require("./known");
const { never } = require("./never");
const { isShell, nameOf, pieces } = require("./pieces");
const { inside, systemDirs, turnsBack } = require("./places");
const { isBasic, readsOnly } = require("./reading");
const { blackOut, holdsKeys, isKeyName, secretIn } = require("./secrets");

// Letters that a person can't see, and that could make a command look harmless.
const hidden = /[^\P{Cc}\n\t]|[^\P{Cf}\u200c\u200d]/u;
const line = (text) => blackOut(text).replace(/\s+/g, " ").trim().slice(0, 200);

/** Coding work for Claude Code: its only option is the job itself (CMD-15). */
const claudeWords =
  /^(?:agents?|auth|auto-mode|config|doctor|gateway|help|install|mcp|plugins?|project|setup-token|ultrareview|update|upgrade)$/;
const isJob = ({ program, args, line }) =>
  !line &&
  program === "claude" &&
  args.length === 1 &&
  !args[0].startsWith("-") &&
  !claudeWords.test(args[0].trim()) &&
  args[0].trim() !== "";

/** Claude Code started in another way could skip its own questions. */
function wrongClaude(list, command) {
  if (isJob(command)) return false;
  return list.some(
    ({ name, args, maybe }) =>
      /^claude(?:-code)?(?:@.*)?$/.test(name) &&
      !(maybe && !args.length) &&
      !/^(?:--version|-v|--help|doctor|update|auth (?:status|login|logout).*|mcp (?:list|get|add|remove).*)$/.test(
        args.join(" "),
      ),
  );
}

/** createJudge({ places, list, own, isOn }) */
function createJudge({ places, list, own, isOn }) {
  const { disk, actual, find } = places;
  const answer = (kind, says, more) => ({
    kind,
    says,
    remember: false,
    ...more,
  });

  /** The program that this name stands for, if nothing could have swapped it. */
  async function trusted(program, name, folders) {
    const found = await find(name, isBasic(name) ? systemDirs : undefined);
    if (!found) return null;
    if (program !== name && program !== found.path) return null;
    // Volta lets a folder say which program really starts.
    if (found.path.includes("/.volta/")) return null;
    return folders.some((f) => inside(found.real, f)) ? null : found;
  }

  /** { why } it can't read here without a question, or { repo } for git. */
  async function lookInto(name, reads, folder, folders) {
    if (reads.command === "--version") return {};
    for (const word of reads.paths) {
      // git gives a colon at the start a meaning of its own.
      if (name === "git" && word.startsWith(":"))
        return { why: "Isaac can’t tell which files this shows." };
      if (turnsBack(word))
        return { why: "Isaac can’t tell where this path leads." };
      const file = await actual(path.resolve(folder, word));
      if (holdsKeys(word) || holdsKeys(file))
        return { why: "This may show a file that holds keys." };
      // Folders and branches are often called that too. git also shows a file
      // that is gone by now.
      const kind = isKeyName(file) && (await disk.kind(file));
      if (kind === "file" || (kind === null && reads.named?.includes(word)))
        return { why: "This may show a file that holds keys." };
      if (!folders.some((f) => inside(file, f)))
        return {
          why: "This reads something outside the folders you allowed.",
          mild: true,
        };
    }
    if (name === "git" || name === "gh")
      return readable(folder, folders, places);
    // These read their settings by running them.
    if (name === "vercel" || name === "railway")
      for (const file of (await disk.list(folder)) ?? [])
        if (new RegExp(`^${name}\\.[cm]?[jt]s$`, "i").test(file))
          return { why: `This folder has a ${file}, which would be started.` };
    return {};
  }

  /** `git add` or `git commit` that the user always allows here (CMD-6). */
  async function always(entries, args, folder) {
    const kind = "git " + args[0];
    const entry = entries.find((e) => e.kind === kind && e.folder === folder);
    if (!entry) return { kind };
    const repo = await repository(folder, places);
    const print = await fingerprint(repo, places);
    return { kind, repo, allowed: print !== null && print === entry.print };
  }

  /** One program without a shell: may it run without a question? */
  async function alone(command, name, secret) {
    const { program, args } = command;
    const entries = await list.read();
    const folders = entries
      .filter((e) => e.kind === "folder")
      .map((e) => e.folder);
    const folder = await actual(command.folder);
    const here =
      folders.some((f) => inside(folder, f)) &&
      (await disk.kind(folder)) === "folder";
    const plain = program === name || path.basename(program) === name;
    const found = plain && (await trusted(program, name, folders));
    if (isJob(command))
      return here
        ? answer(
            "changes",
            "Gives this job to Claude Code, which asks before each change.",
            { job: true },
          )
        : answer("refuse", "Allow this folder in Settings first.");
    const reads = plain && readsOnly(name, args);
    if (reads) {
      const seen = !found
        ? { why: "Isaac can’t tell which program this name stands for." }
        : await lookInto(name, reads, folder, folders);
      // mild: nothing else is wrong with it than the place
      const { why, repo, mild } =
        here || (seen.why && !seen.mild)
          ? seen
          : { why: "This isn’t in a folder you allowed.", mild: true };
      return why
        ? answer("unknown", why, { secret, mild: mild && !secret })
        : answer("reads", "Only reads.", { reads, repo, folder, found });
    }
    if (name === "git" && isHarmless(args)) {
      const { says } = changes(name, args);
      if (!found || !here) return answer("changes", says, { secret });
      const { kind, repo, allowed } = await always(entries, args, folder);
      return allowed
        ? answer("allowed", `${says} You always allow this in this folder.`, {
            always: true,
            repo,
            folder,
            found,
          })
        : answer("changes", says, {
            secret,
            remember: true,
            entry: { kind, folder },
          });
    }
    return null;
  }

  async function sort(command) {
    if (!isOn())
      return answer(
        "refuse",
        "The command tool is off. You can turn it on in Settings.",
      );
    const { program, args } = command;
    const whole = [program, ...args, command.folder, command.line ?? ""];
    if (hidden.test(whole.join(" ")))
      return answer("refuse", "This command holds hidden characters.");
    if (!path.isAbsolute(command.folder))
      return answer("refuse", "The folder needs its full path.");
    let all;
    try {
      all = pieces(command);
    } catch (error) {
      if (error.code !== "too_much") throw error;
      return answer("refuse", "This command is too long to check.");
    }
    const why = await never({ list: all, command, places, own });
    if (why) return answer("refuse", why);
    const secret = secretIn(
      all,
      isShell(nameOf(program)) ? args.join("\n") : command.line,
    );
    if (secret === "prints")
      return answer(
        "refuse",
        "This would print a key or a password. You can run it yourself in Terminal.",
      );
    if (wrongClaude(all, command))
      return answer(
        "refuse",
        "Claude Code gets its job as text and nothing else.",
      );

    const name = nameOf(program);
    const shell = Boolean(command.line) || isShell(name);
    const asAdmin = all.some(
      (p) => p.admin || ["sudo", "doas", "pkexec"].includes(p.name),
    );
    const adminText = /administrator\s+privileges/i.test(whole.join(" "));
    if ((asAdmin || adminText) && shell)
      return answer(
        "refuse",
        "Isaac runs administrator commands one at a time.",
      );
    const last = all.findLast((p) => p.admin) ?? all[0];
    if (asAdmin || adminText) {
      const known = asAdmin && changes(last.name, last.args);
      return answer(
        "admin",
        (known ? known.says + " " : "") +
          "It gets administrator rights, so your computer asks for your password.",
        { secret, folder: await actual(command.folder) },
      );
    }

    if (!shell) {
      const answered = await alone(command, name, secret).catch(() =>
        // For example a folder that can't be opened. Not knowing means asking.
        answer("unknown", "Isaac couldn’t check what this would read.", {
          secret,
        }),
      );
      if (answered) return answered;
    }
    // The first part that is known to change something gives the sentence.
    const known = all
      .filter((p) => !readsOnly(p.name, p.args))
      .map((p) => changes(p.name, p.args))
      .find(Boolean);
    if (known) return answer("changes", known.says, { secret });
    const others = shell
      ? "This runs a whole script."
      : "Isaac doesn’t know this command.";
    return answer(
      "unknown",
      `${others} The AI model says: “${line(command.why) || "nothing"}”`,
      { secret },
    );
  }

  return {
    /** Judged, and for run() what it was based on. */
    async judge(command) {
      try {
        return await sort(command);
      } catch {
        return answer("refuse", "Isaac couldn’t check this command.");
      }
    },
  };
}

module.exports = { createJudge, isJob };
