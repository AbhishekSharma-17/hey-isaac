// What Isaac knows about the tools of CMD-3, apart from reading: what the usual
// commands change, and which reading command shows afterwards that it worked.
//
// check(args) gives [program, args, test(output, printed)], where `printed` is
// what the command itself wrote. ends: true means that there is nothing to look
// up, because the program's own end is the result, as with a test run.

const has = (text) => (out) => out.includes(text);
const isEmpty = (out) => out.trim() === "";
const words = (args) => args.filter((a) => !a.startsWith("-"));
const lines = (out) => out.split("\n").filter(Boolean);
const where = ["git", ["status", "--short", "--branch"]];
const changed = (out) => lines(out).slice(1);
const conflict = /^(?:DD|AU|UD|UA|DU|AA|UU) /;
// dayjs@1 -> dayjs, but @types/node stays whole
const packages = (args) =>
  words(args.slice(1)).map((a) => a.replace(/(?!^)@.*$/, ""));
const isGlobal = (args) => args.some((a) => ["-g", "--global"].includes(a));
const listed = (out, name) => out.includes(` ${name}@`);
const formulas = (args) => words(args.slice(1)).map((n) => n.split("/").at(-1));
const installed = (out, name) =>
  lines(out).some((l) => l.split(" ")[0] === name);

const putBack = {
  says: "Puts back changes that were put aside.",
  check: () => [...where, (out) => !changed(out).some((l) => conflict.test(l))],
};
// A container by its whole name, or by the beginning of its number.
const isListed = (out, name) =>
  lines(out)
    .map((line) => line.trim().split(/\s+/))
    .some((l) => l.at(-1) === name || l[0].startsWith(name));

// Vercel prints the address of what it published, and lists it afterwards.
const deployed = [
  "vercel",
  ["ls"],
  (out, printed) => {
    const names = printed.match(/[a-z0-9-]+\.vercel\.app/g) ?? [];
    return names.some((name) => out.includes(name));
  },
];

const changing = {
  git: {
    add: {
      says: "Puts changed files into the next commit.",
      check: ([, ...rest]) => {
        const files = words(rest);
        // The second letter stands for what is still left out.
        const left = (line) =>
          !(
            line[1] === " " ||
            (/^-u|^--update/.test(rest[0]) && line[0] === "?")
          );
        return [
          "git",
          ["status", "--short", ...(files.length ? ["--", ...files] : [])],
          (out) => !lines(out).some(left),
        ];
      },
    },
    commit: {
      says: "Saves the prepared changes as a commit.",
      // A finished commit leaves nothing prepared.
      check: (args) =>
        isHarmless(args)
          ? ["git", ["diff", "--cached", "--name-only"], isEmpty]
          : null,
    },
    push: {
      says: "Publishes your commits on the project’s server.",
      check: () => [
        ...where,
        (out) =>
          // Without a branch on the server to compare with, nobody can tell.
          /^## \S.*\.\.\./.test(out)
            ? !/^## .*\[(?:ahead|gone)/.test(out)
            : null,
      ],
    },
    pull: {
      says: "Brings commits from the server into your files.",
      check: () => [
        ...where,
        (out) =>
          !/^## .*\bbehind/.test(out) &&
          !changed(out).some((l) => conflict.test(l)),
      ],
    },
    stash: {
      says: "Takes your changes out of the files and puts them aside.",
      check: () => [
        ...where,
        (out) => changed(out).every((l) => l.startsWith("??")),
      ],
    },
    "stash pop": putBack,
    "stash apply": putBack,
    "stash drop": { says: "Deletes changes that were put aside." },
    "stash clear": { says: "Deletes all changes that were put aside." },
    checkout: {
      says: "Changes the files to another state, and can lose work.",
      check: () => [
        ...where,
        (out) => !changed(out).some((l) => conflict.test(l)),
      ],
    },
    reset: {
      says: "Moves back commits or prepared changes, and can lose work.",
    },
    clean: { says: "Deletes files that git doesn’t know." },
    config: { says: "Changes git’s settings." },
    clone: { says: "Downloads a project." },
  },
  gh: {
    "pr merge": {
      says: "Merges a pull request.",
      check: ([, , number]) =>
        /^\d+$/.test(number) && [
          "gh",
          ["pr", "view", number, "--json", "state"],
          has('"MERGED"'),
        ],
    },
    "pr close": {
      says: "Closes a pull request.",
      check: ([, , number]) =>
        /^\d+$/.test(number) && [
          "gh",
          ["pr", "view", number, "--json", "state"],
          has('"CLOSED"'),
        ],
    },
    "issue close": {
      says: "Closes an issue.",
      check: ([, , number]) =>
        /^\d+$/.test(number) && [
          "gh",
          ["issue", "view", number, "--json", "state"],
          has('"CLOSED"'),
        ],
    },
    "pr create": {
      says: "Opens a pull request that others can see.",
      check: () => ["gh", ["pr", "view", "--json", "state"], has('"OPEN"')],
    },
    "issue create": { says: "Creates an issue that others can see." },
    "repo delete": { says: "Deletes a project on GitHub." },
    api: { says: "Sends a request to GitHub, which can change something." },
  },
  vercel: {
    "": { says: "Publishes this project on Vercel.", check: () => deployed },
    deploy: {
      says: "Publishes this project on Vercel.",
      check: () => deployed,
    },
    remove: { says: "Deletes something on Vercel." },
    rm: { says: "Deletes something on Vercel." },
  },
  railway: {
    up: { says: "Publishes this project on Railway." },
    down: { says: "Takes the project on Railway down." },
  },
  supabase: {
    "db push": { says: "Changes the database on Supabase." },
    "db reset": { says: "Deletes the local database and builds it again." },
    "functions deploy": { says: "Publishes functions on Supabase." },
  },
  npm: {
    install: {
      says: "Downloads and installs packages, which can run their own programs.",
      check: (args) =>
        isGlobal(args)
          ? null
          : [
              "npm",
              ["ls", "--depth=0"],
              (out) => packages(args).every((n) => listed(out, n)),
            ],
    },
    uninstall: {
      says: "Removes packages from this project.",
      check: (args) =>
        isGlobal(args)
          ? null
          : [
              "npm",
              ["ls", "--depth=0"],
              (out) => !packages(args).some((n) => listed(out, n)),
            ],
    },
    publish: { says: "Publishes this package for everybody." },
    run: { says: "Runs a script of this project.", ends: true },
    test: { says: "Runs this project’s tests.", ends: true },
  },
  brew: {
    install: {
      says: "Downloads and installs a program.",
      check: (args) => [
        "brew",
        ["list", "--versions"],
        (out) => formulas(args).every((n) => installed(out, n)),
      ],
    },
    uninstall: {
      says: "Removes a program.",
      check: (args) => [
        "brew",
        ["list", "--versions"],
        (out) => !formulas(args).some((n) => installed(out, n)),
      ],
    },
    upgrade: { says: "Updates installed programs." },
  },
  docker: {
    "system prune": {
      says: "Deletes unused images, networks and stopped containers.",
    },
    rm: {
      says: "Deletes containers.",
      check: (args) => [
        "docker",
        ["ps", "--all"],
        (out) => !words(args.slice(1)).some((n) => isListed(out, n)),
      ],
    },
    rmi: { says: "Deletes images." },
    run: {
      says: "Starts a new container, which can reach what you give it.",
      ends: true,
    },
    exec: { says: "Runs a program inside a container.", ends: true },
    stop: {
      says: "Stops containers.",
      check: (args) => [
        "docker",
        ["ps"],
        (out) => !words(args.slice(1)).some((n) => isListed(out, n)),
      ],
    },
    build: {
      says: "Builds an image with the steps of this project.",
      ends: true,
    },
  },
  pip: {
    install: {
      says: "Downloads and installs packages, which can run their own programs.",
    },
    uninstall: { says: "Removes packages." },
  },
  claude: {
    mcp: { says: "Changes which tools Claude Code can use." },
    update: { says: "Updates Claude Code." },
  },
  // Not tools of CMD-3, but everybody knows what they do.
  rm: { "": { says: "Deletes files for good. There is no undo." } },
  rmdir: { "": { says: "Deletes empty folders." } },
  mv: { "": { says: "Moves or renames files, and can overwrite others." } },
  cp: { "": { says: "Copies files, and can overwrite others." } },
  mkdir: { "": { says: "Creates a folder." } },
  touch: { "": { says: "Creates a file or changes its date." } },
  chmod: { "": { says: "Changes who may use these files." } },
  chown: { "": { says: "Changes whom these files belong to." } },
  ln: { "": { says: "Creates a link." } },
  kill: { "": { says: "Stops a running program." } },
  killall: { "": { says: "Stops running programs." } },
  tee: { "": { says: "Writes into files." } },
  find: {
    "": {
      says: "Searches, and can delete or start something for each file it finds.",
    },
  },
  xargs: { "": { says: "Starts a program for every name on a list." } },
};
changing.pip3 = changing.pip;
const same = {
  git: {
    "stash push": "stash",
    "stash save": "stash",
    switch: "checkout",
    restore: "checkout",
  },
  npm: { i: "install", add: "install", rm: "uninstall", remove: "uninstall" },
  brew: { remove: "uninstall", rm: "uninstall", reinstall: "install" },
};
const tools = "gh git vercel railway supabase npm brew docker claude".split(
  " ",
);

/** { says, check, ends, own } of a command that changes something, or null. */
function changes(name, args) {
  if (name === "sed" && args.some((a) => /^(?:-\w*i|--in-place)/.test(a)))
    return { says: "Rewrites files." };
  if (!Object.hasOwn(changing, name)) return null;
  const table = changing[name];
  const own = tools.includes(name);
  for (const n of [2, 1, 0]) {
    const command = args.slice(0, n).join(" ");
    const known = same[name]?.[command] ?? command;
    // An unknown word after `vercel` doesn't mean that it publishes.
    if (n === 0 && own && args[0] && !args[0].startsWith("-")) break;
    if (args.length >= n && Object.hasOwn(table, known))
      return { own, ...table[known] };
  }
  return { says: `Runs “${name}” in a way that can change something.` };
}

const file = /^[^-:].*$/;
/**
 * `git add` of named files and `git commit -m` alone (CMD-6). Everything else,
 * such as --amend or a message from a file, stays outside "always allow".
 */
function isHarmless(args) {
  const [command, ...rest] = args;
  if (command === "add")
    return (
      rest.length > 0 &&
      rest.every(
        (a) =>
          file.test(a) || ["-A", "--all", "-u", "--update", "--"].includes(a),
      )
    );
  if (command !== "commit") return false;
  const flags = ["-a", "--all", "-q", "--quiet"];
  const left = rest.filter((a) => !flags.includes(a));
  return (
    left.length > 0 &&
    left.length % 2 === 0 &&
    left.every((a, i) => i % 2 === 1 || ["-m", "-am", "--message"].includes(a))
  );
}

module.exports = { changes, isHarmless, tools };
