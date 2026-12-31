// A rough look into a command: which programs could it start? The answer is only
// ever used to refuse something or to ask for more. It never allows anything, so
// it may see too much, but nothing here is a promise that it sees everything.
const { basename } = require("node:path");

/** How the Mac compares names: no difference between big and small letters. */
const fold = (text) =>
  text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase();
const nameOf = (program) => fold(basename(program)).replace(/\.exe$/, "");

const shells = "sh bash zsh dash ksh fish csh tcsh ash busybox eval source .";
const isShell = (name) => shells.split(" ").includes(name);
// Programs whose options hold program text.
const isInterpreter = (name) =>
  /^(?:(?:python|pypy|ruby|perl|php|node|lua|tclsh|wish)[\d.]*|nodejs|deno|bun|osascript|osacompile|expect|swift|[gmn]?awk|vim?|nvim|ex|emacs|sqlite3|script|ssh|make|tmux|screen|at|batch|crontab)$/.test(
    name,
  );
// Programs that start the program named in their options.
const wrappers = new Set(
  "env nohup nice ionice time command exec builtin caffeinate timeout gtimeout setsid stdbuf arch xcrun xargs watch parallel find gfind sudo doas pkexec launchctl npx bunx pnpx pipx uvx entr flock chroot unbuffer strace dtruss".split(
    " ",
  ),
);
/** npm exec, pnpm dlx and so on start a program like npx does. */
const runsPackages = (name, args) =>
  /^(?:npm|pnpm|yarn|bun)$/.test(name) &&
  /^(?:exec|x|dlx)$/.test(args.find((a) => !a.startsWith("-")));
const admins = new Set(["sudo", "doas", "pkexec"]);
const deepest = 6;
const most = 4000;
const tooMuch = () =>
  Object.assign(Error("Too long to look into"), { code: "too_much" });

/** One command in each list, with quotes and backslashes read as a shell does. */
function asShell(text) {
  const lists = [[]];
  const token =
    /((?:[^\s"'\\;&|<>()`{}]|\\[^]|"(?:[^"\\]|\\[^])*"|'[^']*')+)|([;&|<>()`{}\n])/g;
  for (const [, word, cut] of text.matchAll(token))
    if (cut) lists.push([]);
    else
      lists
        .at(-1)
        .push(
          word.replace(
            /"((?:[^"\\]|\\[^])*)"|'([^']*)'|\\([^])/g,
            (_, a, b, c) => a ?? b ?? c,
          ),
        );
  return lists;
}

/** Words of a program text, once with quotes as gaps and once without them. */
function words(text) {
  const plain = text.replace(/\\\r?\n/g, " ");
  const segments = (t) => t.split(/[;&|\n\r()`{}<>]+|\$(?=[({])/);
  const parts = (t) => t.split(/[\s,[\]=]+/).filter(Boolean);
  return [
    ...segments(plain.replace(/["']/g, " ")).map(parts),
    ...segments(plain.replace(/["'\\]/g, "")).map((t) =>
      t.split(/\s+/).filter(Boolean),
    ),
    ...asShell(plain),
  ].filter((p) => p.length);
}

/**
 * Every program that this command may start: [{ name, args, admin, maybe }].
 * maybe: the name stands in the middle of a text and can be only a word.
 * `line` is a whole line for a shell.
 */
function pieces({ program, args, line }) {
  const found = [];
  const add = (path, rest, admin, depth, maybe = false) => {
    // Too much to look at. Nobody can say what this is.
    if (found.length > most) throw tooMuch();
    const name = nameOf(path);
    found.push({ name, args: rest, admin, maybe });
    if (depth >= deepest) return;
    const more = admin || admins.has(name);
    if (isShell(name) || isInterpreter(name)) {
      for (const text of rest) read(text, more, depth + 1);
      // `sh script.sh a b` and `. file` start what stands there
      if (rest.length > 1) add(rest[0], rest.slice(1), more, depth + 1);
    } else if (wrappers.has(name) || runsPackages(name, rest))
      rest.forEach((word, i) => {
        if (/^-/.test(word)) {
          if (/\s/.test(word)) read(word, more, depth + 1);
          return;
        }
        if (/\s/.test(word)) read(word, more, depth + 1);
        // NAME=value stands before a program, and may hold one itself
        if (/^\w+=/.test(word))
          read(word.replace(/^\w+=/, ""), more, depth + 1);
        else add(word, rest.slice(i + 1), more, depth + 1);
      });
  };
  const read = (text, admin, depth) => {
    for (const list of words(text)) {
      const at = list.findIndex((w) => !/^\w+=/.test(w) && w !== "$");
      if (at < 0) continue;
      add(list[at], list.slice(at + 1), admin, depth);
      // Program text of another kind: system("a b") has its program inside.
      list.slice(at + 1).forEach((w, i) => {
        if (list.length < 200 && known.has(nameOf(w)))
          add(w, list.slice(at + i + 2), admin, depth, true);
      });
    }
  };
  if (line) read(line, false, 1);
  add(program, args, false, 0);
  return found;
}
// Worth finding in the middle of a text, because one of the rules is about them.
const known = new Set(
  [
    ...wrappers,
    ...shells.split(" ").slice(0, 8),
    ..."su visudo csrutil spctl tccutil xattr nvram bputil fdesetup dsenableroot dseditgroup dscl sysadminctl security defaults profiles hey-isaac claude rm rmdir mv chmod chown chflags open cat gh railway supabase vercel printenv op pass bw aws gcloud".split(
      " ",
    ),
  ].filter((w) => w !== "." && w !== "time" && w !== "at"),
);

module.exports = { fold, isInterpreter, isShell, nameOf, pieces, words };
