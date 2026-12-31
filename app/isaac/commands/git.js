// A folder can bring git settings that start programs, so a harmless `git diff`
// could run anything. For reading (CMD-4), the settings of the folder may hold
// only what is on the list below, and the rest is switched off from outside.
const { createHash } = require("node:crypto");
const path = require("node:path");
const { inside, turnsBack } = require("./places");

// Lower case, as git compares them. The part in quotes may be anything.
const tame = [
  /^core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|quotepath|untrackedcache|abbrev|longpaths|whitespace)$/,
  // These could start something, but forReading() below overrules them.
  /^core\.(?:hookspath|fsmonitor)$/,
  /^extensions\.(?:objectformat|refstorage)$/,
  /^remote\.(?:.*\.)?(?:url|pushurl|fetch|gh-resolved|tagopt|prune|pushdefault)$/,
  /^branch\.(?:.*\.)?(?:remote|merge|rebase|pushremote|description|vscode-merge-base|gh-merge-base|gk-last-accessed|github-pr-owner-number|autosetuprebase|autosetupmerge|sort)$/,
  /^submodule\.(?:.*\.)?(?:url|active)$/,
  /^gui\./, // git itself reads none of them
  /^user\.(?:name|email|signingkey|useconfigonly)$/,
  /^(?:pull\.(?:rebase|ff)|push\.(?:default|autosetupremote|followtags)|init\.defaultbranch|merge\.(?:ff|conflictstyle)|rebase\.(?:autostash|autosquash)|(?:commit|tag)\.gpgsign|gpg\.format|gc\.auto|fetch\.prune|rerere\.enabled|color\.ui|diff\.algorithm|http\.postbuffer|log\.date|status\.showuntrackedfiles)$/,
  /^lfs\.(?:repositoryformatversion|https:\/\/.*\.(?:access|locksverify))$/,
];

/**
 * The names of all settings in a git config file, or null if one line of it is
 * anything but plain. git reads more forms than this. Those ask.
 */
function settingsIn(text) {
  const names = [];
  let section = null;
  for (const line of text.split("\n")) {
    if (/^\s*(?:[#;].*)?$/.test(line)) continue;
    const head = line.match(
      /^\s*\[([a-z0-9.-]+)(?:[ \t]+"((?:[^"\\]|\\["\\])*)")?\]\s*$/i,
    );
    if (head) {
      const [, name, inner] = head;
      section = name.toLowerCase() + (inner == null ? "" : "." + inner);
      continue;
    }
    const setting = line.match(/^\s*([a-z][a-z0-9-]*)\s*(?:=(.*))?$/i);
    if (!setting || !section || /\\\s*$/.test(line)) return null;
    names.push(`${section}.${setting[1].toLowerCase()}`);
  }
  return names;
}

/** A setting that isn't on the list, or null. */
const wild = (names) =>
  names.find((name) => !tame.some((t) => t.test(name))) ?? null;

const nowhere = { dir: null, common: null };
/** A path in one of git's own small files, only in the form that git writes. */
function pathIn(text, before = "") {
  const found = text?.match(/^([^\r\n]*)\n?$/)?.[1];
  if (!found?.startsWith(before)) return null;
  const file = found.slice(before.length);
  // \ufffd: bytes that aren't text, so git would open another file than we.
  const isPlain = file === file.trim() && !file.includes("\ufffd");
  return file && isPlain && !turnsBack(file) ? file : null;
}

/**
 * The repository that git would find from here: { root, dir, common }, or null
 * if there is none. dir is null if it can't be told for certain.
 */
async function repository(folder, { disk, actual }) {
  // Inside .git, git finds folders that nobody would look for.
  if (folder.split("/").some((part) => /^\.git$/i.test(part)))
    return { root: folder, ...nowhere };
  for (let at = folder; ; at = path.dirname(at)) {
    // git takes a folder with these parts for a repository without files.
    if (await disk.kind(path.join(at, "HEAD"))) return { root: at, ...nowhere };
    const mark = path.join(at, ".git");
    const kind = await disk.kind(mark);
    if (kind) {
      if ((await disk.real(mark)) !== mark) return { root: at, ...nowhere };
      const to =
        kind === "folder" ? mark : pathIn(await disk.read(mark), "gitdir: ");
      if (!to) return { root: at, ...nowhere };
      const dir = await actual(path.resolve(at, to));
      const shared = await disk.read(path.join(dir, "commondir"));
      if (shared === null) return { root: at, dir, common: dir };
      const other = pathIn(shared);
      if (!other) return { root: at, ...nowhere };
      const common = await actual(path.resolve(dir, other));
      return { root: at, dir, common };
    }
    if (at === path.dirname(at)) return null;
  }
}

/** Whether git could show something from another place: links, or shared history. */
async function borrows({ dir, common }, disk) {
  if ((await disk.hasLinks(dir)) || (await disk.hasLinks(common))) return true;
  return Boolean(await disk.kind(path.join(common, "objects/info/alternates")));
}

/** forReading() skips git's own check of whom a project belongs to. */
async function isForeign({ root, dir, common }, disk) {
  for (const file of [root, dir, common])
    if (!(await disk.isOurs(file))) return true;
  return false;
}

/**
 * May git read here without a question? { repo } or { why }.
 * folders: the real paths the user allowed.
 */
async function readable(folder, folders, places) {
  const repo = await repository(folder, places);
  // git then says so itself, because nothing is there.
  if (!repo) return { repo: { root: folder, dir: path.join(folder, ".git") } };
  const own = (file) => file && folders.some((f) => inside(file, f));
  if (![repo.root, repo.dir, repo.common].every(own))
    return {
      why: "Part of this git project lies outside the allowed folders.",
    };
  if (await isForeign(repo, places.disk))
    return { why: "This git project belongs to another user." };
  if (await borrows(repo, places.disk))
    return { why: "This git project takes something from another place." };
  const text = await places.disk.read(path.join(repo.common, "config"));
  const more = await places.disk.kind(path.join(repo.dir, "config.worktree"));
  const names = text === null || more ? null : settingsIn(text);
  if (!names) return { why: "Isaac can’t read this folder’s git settings." };
  const other = wild(names);
  if (other)
    return {
      why: `This folder’s git settings hold “${other}”, which could start a program.`,
    };
  return { repo };
}

/**
 * The surroundings in which git, also below gh, starts nothing of the folder,
 * and uses exactly the project that was checked.
 */
function forReading({ root, dir }) {
  const settings = {
    "core.fsmonitor": "false",
    "core.hooksPath": "/dev/null",
    "core.pager": "cat",
    "credential.helper": "",
    "diff.ignoreSubmodules": "all",
    "log.showSignature": "false",
    "protocol.allow": "never",
  };
  const list = Object.entries(settings);
  return {
    GIT_CONFIG_COUNT: String(list.length),
    ...Object.fromEntries(
      list.flatMap(([key, value], i) => [
        [`GIT_CONFIG_KEY_${i}`, key],
        [`GIT_CONFIG_VALUE_${i}`, value],
      ]),
    ),
    GIT_NO_LAZY_FETCH: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_PAGER: "cat",
    GIT_TERMINAL_PROMPT: "0",
    ...(dir && { GIT_DIR: dir, GIT_WORK_TREE: root }),
  };
}
/**
 * The same for "always allow", but not with GIT_DIR: the project's scripts get
 * it too, and a test that makes a project of its own would then write into the
 * user's. fingerprint() refuses the names that this one can't hold.
 */
const staysHere = ({ root }) => ({
  GIT_CEILING_DIRECTORIES: path.dirname(root),
});

const named = (names, ends) =>
  names.flatMap((name) => ends.split(" ").map((end) => `${name}.${end}`));
// What the automatic scripts of a project often read.
const scriptFiles = [
  "package.json",
  "package.yaml",
  ".pre-commit-config.yaml",
  ".gitattributes",
  ...named(
    ["", ".", ".config/"].flatMap((at) => [
      at + "lefthook",
      at + "lefthook-local",
    ]),
    "yml yaml toml json jsonc",
  ),
  ".lintstagedrc",
  ...named([".lintstagedrc"], "json yaml yml js mjs cjs ts mts cts"),
  ...named(["lint-staged.config"], "js mjs cjs ts mts cts"),
];
// How the index marks a project inside this one.
const submodule = Buffer.from([0, 0, 0xe0, 0]);
const everywhere = [
  "/etc/gitconfig",
  "/opt/homebrew/etc/gitconfig",
  "/usr/local/etc/gitconfig",
];

/**
 * A fingerprint of everything that decides which programs `git add` and
 * `git commit` start in this repository() (CMD-6). null: it can't be told, so
 * always ask. Known limit: a script that such a script calls is not part of it.
 */
async function fingerprint(repo, places) {
  const { disk, home } = places;
  // A colon would end the only name that staysHere() gives.
  if (!repo?.dir || repo.root.includes(":")) return null;
  // git goes into a submodule and starts what its settings say. By chance the
  // same bytes can stand for something else. Then it only asks once more.
  const index = await disk.bytes(path.join(repo.dir, "index"));
  const parts = (await disk.list(repo.dir)) ?? [];
  if (
    index?.includes(submodule) ||
    parts.some((name) => name.startsWith("sharedindex."))
  )
    return null;
  const main = path.join(repo.common, "config");
  const names = settingsIn((await disk.read(main)) ?? "[");
  const more = await disk.kind(path.join(repo.dir, "config.worktree"));
  if (!names || more || wild(names)) return null;
  const configs = [
    main,
    path.join(home, ".gitconfig"),
    path.join(home, ".config/git/config"),
    ...everywhere,
  ];
  const print = createHash("sha256");
  const note = async (file) => {
    const text = await disk.read(file);
    print.update(JSON.stringify([file, text]));
    return text ?? "";
  };
  const hooks = [];
  for (const file of configs) {
    const text = await note(file);
    if (/^\s*\[include/im.test(text)) return null;
    // This one can name a program too.
    if (/fsmonitor(?!\s*=\s*(?:true|false)\s*$)/im.test(text)) return null;
    for (const [, value] of text.matchAll(/hookspath([^\n]*)/gi))
      hooks.push(value.replace(/^\s*=/, "").trim());
  }
  if (hooks.length > 1 || hooks.some((h) => !/^[\w./ ~@+-]+$/.test(h)))
    return null;
  for (const file of [
    path.join(repo.common, "info/attributes"),
    path.join(home, ".config/git/attributes"),
    ...scriptFiles.map((name) => path.join(repo.root, name)),
  ])
    await note(file);
  const [said] = hooks;
  const dir = said
    ? path.resolve(repo.root, said.replace(/^~(?=\/|$)/, home))
    : path.join(repo.common, "hooks");
  // Tools such as husky keep the real script one folder above.
  const above = path.dirname(dir);
  const both = said && above !== repo.root && inside(above, repo.root);
  for (const at of both ? [dir, above] : [dir])
    for (const name of ((await disk.list(at)) ?? []).sort()) {
      const file = path.join(at, name);
      if (!name.endsWith(".sample") && (await disk.kind(file)) === "file")
        await note(file);
    }
  return print.digest("hex");
}

module.exports = {
  fingerprint,
  forReading,
  readable,
  repository,
  settingsIn,
  staysHere,
  wild,
};
