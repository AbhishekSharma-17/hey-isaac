// A pretend disk with programs and one project, for judging without starting
// anything. Files: { path: text }. Links: { path: where it leads }.
const path = require("node:path");
const { createJudge } = require("../../../app/isaac/commands/judge");
const { createPlaces } = require("../../../app/isaac/commands/places");

function pretendDisk(files, links = {}, foreign = []) {
  const folders = new Set(["/"]);
  for (const file of [...Object.keys(files), ...Object.keys(links)])
    for (let at = path.dirname(file); at !== "/"; at = path.dirname(at))
      folders.add(at);
  const real = (file) => {
    let at = "/";
    for (const part of file.split("/").filter(Boolean)) {
      at = path.join(at, part);
      if (links[at]) at = real(links[at]);
    }
    return at;
  };
  const isThere = (at) => folders.has(at) || Object.hasOwn(files, at);
  return {
    real: async (file) => (isThere(real(file)) ? real(file) : null),
    bytes: async (file) => files[real(file)] ?? null,
    isOurs: async (file) => !foreign.includes(file),
    read: async (file) => files[real(file)] ?? null,
    kind: async (file) => {
      const at = real(file);
      return folders.has(at) ? "folder" : isThere(at) ? "file" : null;
    },
    hasLinks: async (folder) =>
      Object.keys(links).some((link) => link.startsWith(real(folder) + "/")),
    list: async (folder) => {
      const at = real(folder);
      if (!folders.has(at)) return null;
      const all = [...folders, ...Object.keys(files), ...Object.keys(links)];
      return all
        .filter((f) => f !== "/" && path.dirname(f) === at)
        .map((f) => path.basename(f));
    },
  };
}

const gitConfig = `[core]
	repositoryformatversion = 0
	filemode = true
	bare = false
[remote "origin"]
	url = https://github.com/demo-shop/webshop.git
	fetch = +refs/heads/*:refs/remotes/origin/*
[branch "main"]
	remote = origin
	merge = refs/heads/main
`;
const programs =
  "git ls cat head tail grep find wc du sed xargs env sh python3 rm osascript open docker".split(
    " ",
  );
const packaged = "gh npm pip vercel railway brew claude".split(" ");

/** desk({ home, files, links, foreign, entries, folders, isOn }) -> { judge(command) } */
function desk({
  home = "/Users/user",
  files = {},
  links = {},
  foreign = [],
  entries = [],
  folders = [home + "/code/webshop"],
  isOn = () => true,
} = {}) {
  const shop = home + "/code/webshop";
  const all = {
    ...Object.fromEntries(programs.map((p) => ["/usr/bin/" + p, "program"])),
    ...Object.fromEntries(
      packaged.map((p) => ["/usr/local/bin/" + p, "program"]),
    ),
    [shop + "/.git/config"]: gitConfig,
    [shop + "/.git/HEAD"]: "ref: refs/heads/main",
    [shop + "/src/cart.js"]: "",
    [shop + "/scripts/a.sh"]: "",
    ...files,
  };
  const places = createPlaces({ home, disk: pretendDisk(all, links, foreign) });
  const judge = createJudge({
    places,
    list: {
      read: async () => [
        ...folders.map((folder, i) => ({
          id: "f" + i,
          folder,
          kind: "folder",
        })),
        ...entries,
      ],
    },
    own: {
      app: "/Applications/Isaac.app",
      data: home + "/Library/Application Support/Isaac",
    },
    isOn,
  });
  return {
    shop,
    places,
    /** judge("git", "status") or judge({ program, args, folder, line }) */
    judge: (first, ...args) =>
      judge.judge(
        typeof first === "string"
          ? { program: first, args, folder: shop, why: "Test" }
          : { args: [], folder: shop, why: "Test", ...first },
      ),
  };
}

module.exports = { desk, gitConfig, pretendDisk };
