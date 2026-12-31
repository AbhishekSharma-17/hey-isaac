// Look for keys, private addresses and private folders in what git would keep.
// `node scripts/check-secrets.js` reads the staged changes, as the commit hook
// does. Pass a range such as v0.9.17..HEAD to read every commit in it.
const { execFileSync } = require("node:child_process");

const patterns = {
  key: /\b(?:sk|pk|rk)-(?!proj-synthetic)[\w-]{16,}|AIza[\w-]{20,}|\bAQ\.[\w-]{20,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bhf_\w{20,}|\bxox[baprs]-[\w-]{10,}|\bAKIA[0-9A-Z]{16}\b|BEGIN [A-Z ]*PRIVATE KEY/,
  folder: /\/(?:Users|home)\/(?!(?:u|user|you|someone)\b)[\w.-]+/,
  email:
    /[\w.%+-]+@(?!example\.|test\.org|gateway\.example|localhost)[\w-]+\.(?:com|org|net|ai|io|dev|co|in)\b/,
  address: /\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b/, // Tailscale
};

function findPrivate(text) {
  return text.split("\n").flatMap((line, i) =>
    Object.entries(patterns)
      .filter(([, pattern]) => pattern.test(line))
      .map(([kind]) => ({ kind, line: i + 1 })),
  );
}

// Name the file and the kind only. Printing the match would copy it to a log.
function findInDiff(diff) {
  let file = "";
  return diff.split("\n").flatMap((line) => {
    if (line.startsWith("+++ ")) file = line.slice(6);
    if (!line.startsWith("+") || line.startsWith("+++ ")) return [];
    return findPrivate(line.slice(1)).map(({ kind }) => `${file}: ${kind}`);
  });
}

if (require.main === module) {
  const range = process.argv[2];
  const what = range ? ["log", "-p", "--format=", range] : ["diff", "--cached"];
  const found = findInDiff(
    execFileSync("git", [...what, "--no-color", "--no-ext-diff"], {
      encoding: "utf8",
      maxBuffer: 1 << 30,
    }),
  );
  for (const one of new Set(found)) console.error("Looks private: " + one);
  if (found.length) process.exitCode = 1;
}
module.exports = { findPrivate, findInDiff };
