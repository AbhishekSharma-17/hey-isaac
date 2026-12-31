// The built-in list of commands that only read (CMD-4). Everything here runs
// without a question, so it is short, and every single word has to fit: the
// command, each option and each value. What doesn't fit asks.
//
// A command that talks to a server takes no free words at all, only fixed ones
// and short numbers. So no private text can leave through it.
const { leftOut } = require("./secrets");

const number = /^\d{1,5}$/;
const id = /^\d{1,12}$/; // the runs of GitHub have long ones
const fields = /^[a-zA-Z]{1,30}(?:,[a-zA-Z]{1,30}){0,20}$/;
const time = /^[\w:. +-]{1,40}$/;
const text = /^[^\0]{1,500}$/;
const container = /^[a-zA-Z0-9][\w.-]{0,100}$/;
// "%G" in a format would start the program that checks signatures.
const format =
  /^(?:oneline|short|medium|full|fuller|reference|raw|(?:t?format:)?(?=.*%)[^G\0]{1,200})$/;
// One commit, or two with .. between them. Never a path such as a/../b.
const part = "[A-Za-z0-9_@](?:[\\w@^~{}+#-]|[./](?![./]))*";
const commit = new RegExp(`^${part}(?:\\.{2,3}${part})?$`);
const PATH = "path"; // must lie in an allowed folder and hold no keys

/**
 * flags: options without a value. letters: those that can stand together, -la.
 * values: options with one. rest: what may follow, `most` of them.
 * paths: what stands after "--". first: the first word, if it is another kind.
 */
const diffFlags =
  "--stat --shortstat --numstat --name-only --name-status --cached --staged --word-diff --color=never --no-color -w --ignore-all-space -b --minimal --no-renames --summary -p --patch --oneline --no-patch -s";
const git = {
  status: {
    flags:
      "--short -s --branch -b -sb --porcelain --long --show-stash --untracked-files=no --untracked-files=all -uno -uall",
    paths: true,
  },
  diff: {
    flags: diffFlags,
    pattern: /^-U\d{1,3}$/,
    rest: commit,
    most: 2,
    paths: true,
  },
  log: {
    flags:
      diffFlags +
      " --all --graph --decorate --no-decorate --merges --no-merges --reverse --first-parent --branches --tags --remotes --abbrev-commit --date=short --date=iso --date=relative -i",
    pattern: /^-\d{1,4}$/,
    values: {
      "-n": number,
      "--max-count": number,
      "--skip": number,
      "--since": time,
      "--after": time,
      "--until": time,
      "--before": time,
      "--grep": text,
      "--author": text,
      "--format": format,
      "--pretty": format,
    },
    joined: ["--format", "--pretty"],
    rest: commit,
    most: 2,
    paths: true,
  },
  show: {
    flags: diffFlags,
    values: { "--format": format, "--pretty": format },
    joined: ["--format", "--pretty"],
    rest: commit,
    most: 1,
  },
  branch: {
    flags:
      "-a --all -r --remotes -v -vv --verbose --list --show-current --no-color",
  },
  tag: { flags: "-l --list" },
  remote: { flags: "-v --verbose" },
  "stash list": { flags: "--oneline --stat" },
  "rev-parse": {
    flags:
      "--show-toplevel --abbrev-ref --short --is-inside-work-tree --verify",
    rest: commit,
    most: 1,
  },
  "ls-files": {
    flags: "-m --modified -o --others --exclude-standard -d --deleted",
    paths: true,
  },
};
const state = (...names) => new RegExp(`^(?:${names.join("|")})$`);
const list = { "--limit": number, "-L": number, "--json": fields };
const gh = {
  "pr list": {
    flags: "--draft",
    values: {
      ...list,
      "--state": state("open", "closed", "merged", "all"),
      "-s": state("open", "closed", "merged", "all"),
      "--author": /^@me$/,
      "--assignee": /^@me$/,
    },
  },
  "pr view": {
    flags: "--comments -c",
    values: { "--json": fields },
    rest: number,
    most: 1,
  },
  "pr checks": { flags: "", rest: number, most: 1 },
  "pr status": { flags: "" },
  "issue list": {
    values: {
      ...list,
      "--state": state("open", "closed", "all"),
      "-s": state("open", "closed", "all"),
      "--author": /^@me$/,
      "--assignee": /^@me$/,
    },
  },
  "issue view": {
    flags: "--comments -c",
    values: { "--json": fields },
    rest: number,
    most: 1,
  },
  "issue status": {},
  "run list": { values: list },
  "run view": {
    flags: "--log-failed --verbose -v --exit-status",
    values: { "--json": fields },
    rest: id,
    most: 1,
    least: 1, // without a number it opens a menu
  },
  "release list": { values: list },
  "workflow list": { flags: "--all -a", values: list },
  "repo list": { values: list },
  "repo view": { values: { "--json": fields } },
  "auth status": {},
};
const files = { rest: PATH, most: 50 };
const basics = {
  ls: { letters: "lahAS1rtRdFGpsi", ...files },
  cat: { letters: "nbs", ...files, least: 1 },
  head: {
    pattern: /^-\d{1,5}$/,
    values: { "-n": number },
    ...files,
    least: 1,
  },
  tail: {
    pattern: /^-\d{1,5}$/,
    values: { "-n": number },
    ...files,
    least: 1,
  },
  wc: { letters: "lwcm", ...files, least: 1 },
  du: { letters: "shkmac", values: { "-d": number }, ...files },
  pwd: {},
  grep: {
    letters: "rnilcvwEFHhsxq",
    flags: "--color=never",
    values: {
      "-A": number,
      "-B": number,
      "-C": number,
      "-m": number,
      "--include": /^[\w.*?{},+-]{1,60}$/,
      "--exclude": /^[\w.*?{},+-]{1,60}$/,
      "--exclude-dir": /^[\w.*?{},+-]{1,60}$/,
    },
    first: text,
    paths: true,
    ...files,
  },
};
const plain = { "--version": {} };

const reading = {
  git: { ...git, ...plain },
  gh: { ...gh, ...plain },
  vercel: {
    ls: {},
    list: {},
    "project ls": {},
    "projects ls": {},
    whoami: {},
    ...plain,
  },
  railway: { status: {}, whoami: {}, list: {}, ...plain },
  supabase: { "projects list": {}, ...plain },
  // Its lists follow links and settings out of the folder.
  npm: plain,
  brew: {
    list: { flags: "--versions --formula --formulae --cask --casks -1" },
    leaves: {},
    ...plain,
  },
  docker: {
    ps: { flags: "--all -a --quiet -q --no-trunc --latest -l --size -s" },
    images: { flags: "--all -a --quiet -q --no-trunc" },
    "container ls": { flags: "--all -a --quiet -q" },
    "volume ls": {},
    "network ls": {},
    logs: {
      flags: "--timestamps -t",
      values: {
        "--tail": number,
        "-n": number,
        "--since": /^[\dTZ:.+-]{1,30}[smh]?$/,
        "--until": /^[\dTZ:.+-]{1,30}[smh]?$/,
      },
      rest: container,
      most: 1,
      least: 1,
    },
    ...plain,
  },
  pip: {
    list: { flags: "--format=columns --format=json --not-required" },
    ...plain,
  },
  claude: { "auth status": { flags: "--text --json" }, ...plain },
};
reading.pip3 = reading.pip;

const split = (words = "") => new Set(words.split(" ").filter(Boolean));

/**
 * Every word must fit. Gives { paths } to look at, or null. named: those that
 * can only be files, because they stand after "--".
 * Two forms of a value count: `--name value` and `--name=value`.
 */
function fits(rule, words) {
  const flags = split(rule.flags);
  const { values = {}, joined = [], letters, pattern, rest, most = 0 } = rule;
  const paths = [];
  let { first } = rule;
  let others = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === "--" && rule.paths) {
      const after = words.slice(i + 1);
      if (first && after.length) {
        if (!first.test(after.shift())) return null;
        first = null;
      }
      paths.push(...after);
      return others < (rule.least ?? 0) || first
        ? null
        : { paths, named: after };
    }
    if (word.startsWith("-")) {
      if (flags.has(word) || pattern?.test(word)) continue;
      if (letters && RegExp(`^-[${letters}]+$`).test(word)) continue;
      const equal = word.startsWith("--") ? word.indexOf("=") : -1;
      const name = equal < 0 ? word : word.slice(0, equal);
      if (!Object.hasOwn(values, name)) return null;
      // git takes some values only in the joined form
      if (equal < 0 && joined.includes(name)) return null;
      const value = equal < 0 ? words[++i] : word.slice(equal + 1);
      if (value === undefined || !values[name].test(value)) return null;
      // The program could take this for an option of its own.
      if (equal < 0 && value.startsWith("-")) return null;
      continue;
    }
    if (first) {
      if (!first.test(word)) return null;
      first = null;
      continue;
    }
    if (!rest || ++others > most) return null;
    if (rest === PATH) paths.push(word);
    else if (!rest.test(word)) return null;
    // `git diff .env` names a file and no commit
    else if (rest === commit) paths.push(word);
  }
  return others < (rule.least ?? 0) || first ? null : { paths };
}

const tests = {
  "-name": text,
  "-iname": text,
  "-path": text,
  "-ipath": text,
  "-type": /^[fdl]$/,
  "-maxdepth": number,
  "-mindepth": number,
  "-size": /^[+-]?\d{1,9}[ckMG]?$/,
  "-mtime": /^[+-]?\d{1,5}$/,
  "-mmin": /^[+-]?\d{1,7}$/,
};
const signs = split("-not ! -o -or -a -and ( ) -print -empty -prune");

/** find has a language of its own: first folders, then tests. */
function fitsFind(words) {
  let i = 0;
  while (i < words.length && !/^[-!(]/.test(words[i])) i++;
  const paths = words.slice(0, i);
  if (!paths.length) return null; // the Mac wants a folder
  for (; i < words.length; i++) {
    if (signs.has(words[i])) continue;
    const rule = Object.hasOwn(tests, words[i]) && tests[words[i]];
    const value = words[++i] ?? "";
    if (!rule || !rule.test(value) || /^-\D/.test(value)) return null;
  }
  return { paths };
}

/** { command, paths } if this only reads, else null. */
function readsOnly(name, args) {
  if (name === "find") {
    const found = fitsFind(args);
    return found && { command: name, ...found };
  }
  if (Object.hasOwn(basics, name)) {
    const found = fits(basics[name], args);
    return found && { command: name, ...found };
  }
  if (!Object.hasOwn(reading, name)) return null;
  for (const n of [2, 1]) {
    const command = args.slice(0, n).join(" ");
    if (args.length < n || !Object.hasOwn(reading[name], command)) continue;
    const found = fits(reading[name][command], args.slice(n));
    return found && { command, ...found };
  }
  return null;
}

const isBasic = (name) => name === "find" || Object.hasOwn(basics, name);

/** The options before "--", then more of them, then the rest. */
function withMore(args, more) {
  const at = args.indexOf("--");
  return at < 0
    ? [...args, ...more]
    : [...args.slice(0, at), ...more, ...args.slice(at)];
}

/** Whether this grep goes through whole folders. */
const isDeep = (args) => args.some((a) => /^-\w*r/.test(a));

/** The same command, hardened: nothing of the folder starts, no key files. */
function hardened(name, args) {
  // A single file was looked at by its name already.
  if (name === "grep" && !isDeep(args)) return args;
  if (name === "grep")
    return withMore(args, [
      ...[...leftOut.files, ...leftOut.names].map(
        (file) => "--exclude=" + file,
      ),
      ...leftOut.folders.map((folder) => "--exclude-dir=" + folder),
    ]);
  if (name !== "git" || args[0].startsWith("-")) return args;
  const [command, ...rest] = args;
  const plain = ["--no-ext-diff", "--no-textconv", "--submodule=short"];
  const before = {
    status: ["--ignore-submodules=all"],
    diff: [...plain, "--ignore-submodules=all"],
    log: plain,
    show: plain,
  };
  // Only commits. By its number, `show` would also print any single file.
  const words =
    command === "show"
      ? rest.map((a) => (a.startsWith("-") ? a : `${a}^{commit}`))
      : rest;
  const all = [command, ...(before[command] ?? []), ...words];
  const shows =
    command === "diff" ||
    command === "show" ||
    (command === "log" && rest.some((a) => /^(?:-p|--patch|-U\d+)$/.test(a)));
  if (!shows) return ["--no-pager", ...all];
  const hidden = [
    ...leftOut.files,
    ...leftOut.names,
    ...leftOut.folders.map((folder) => folder + "/**"),
  ].map((file) => `:(top,exclude,glob,icase)**/${file}`);
  return [
    "--no-pager",
    ...all,
    ...(all.includes("--") ? [] : ["--"]),
    ...hidden,
  ];
}

module.exports = { hardened, isBasic, isDeep, readsOnly };
