// Which app is meant. Speech gets names wrong: “spari” is Safari (ACT-10).
const { appName, programs } = require("./names");

const plain = (name) =>
  String(name ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\.app$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const joined = (name) => plain(name).replaceAll(" ", "");
const kind = / (?:app|application|browser|program)$/;

/** How many letters are wrong, missing, too many or swapped. */
function distance(a, b) {
  let [older, old] = [[], Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const isSame = a[i - 1] === b[j - 1];
      row[j] = Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + !isSame);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    [older, old] = [old, row];
  }
  return old[b.length];
}

/** Another name of the same program: “System Preferences”. Any browser may be “the browser”. */
const alias = (wanted) => {
  const known = appName(wanted);
  return known !== "browser" && Object.hasOwn(programs, known)
    ? joined(programs[known][0])
    : null;
};

/** The app with exactly this name, or undefined. */
function sameApp(wanted, apps) {
  const name = joined(plain(wanted).replace(kind, ""));
  const exact = [joined(wanted), name, alias(wanted)];
  return name ? apps.find((a) => exact.includes(joined(a.name))) : undefined;
}

/**
 * whichApp("spari", [{ name, bundle?, … }]) -> { app }, or { near: [names] } if
 * no single one is clearly meant.
 */
function whichApp(wanted, apps) {
  const name = joined(plain(wanted).replace(kind, ""));
  const last = (app) => plain(app.name).split(" ").at(-1);
  const same = sameApp(wanted, apps);
  if (same) return { app: same }; // of two with one name the computer says so
  const ways = [
    (app) => last(app) === name, // “Chrome” is Google Chrome, also beside “Chrome Remote Desktop”
    (app) => joined(app.name).startsWith(name),
  ];
  for (const fits of name ? ways : []) {
    const found = apps.filter(fits);
    if (found.length === 1) return { app: found[0] };
  }
  // The share of letters that are wrong.
  const wrong = (its) =>
    distance(name, its) / Math.max(name.length, its.length, 1);
  const all = apps
    .map((app) => ({
      app,
      off: Math.min(wrong(joined(app.name)), wrong(last(app))),
    }))
    .sort((a, b) => a.off - b.off);
  const [first, second] = all;
  const isClear =
    name.length > 3 &&
    first?.off <= 1 / 3 &&
    !(second && second.off - first.off < 0.05);
  if (isClear) return { app: first.app };
  return { near: all.slice(0, 5).map(({ app }) => app.name) };
}

module.exports = { sameApp, whichApp };
