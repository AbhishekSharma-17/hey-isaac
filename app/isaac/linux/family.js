// Who started whom, from /proc. Numbers of processes come back for others, so
// one is known by its number and the moment it began.
const fs = require("node:fs");

const MARK = "ISAAC_RUN"; // in the environment, and children pass it on

/** { pid, parent, group, session, began, state } or null if it is gone. */
function processOf(pid) {
  let text;
  try {
    text = fs.readFileSync(`/proc/${pid}/stat`, "latin1");
  } catch {
    return null;
  }
  // The name in the middle can hold spaces and brackets.
  const rest = text.slice(text.lastIndexOf(")") + 2).split(" ");
  return {
    pid,
    state: rest[0],
    parent: Number(rest[1]),
    group: Number(rest[2]),
    session: Number(rest[3]),
    began: Number(rest[19]),
    key: `${pid}:${rest[19]}`,
    isDead: rest[0] === "Z" || rest[0] === "X",
    isHeld: rest[0] === "T" || rest[0] === "t",
  };
}
const processes = () =>
  fs
    .readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .map((name) => processOf(Number(name)))
    .filter(Boolean);

/** Isaac's mark on a process: its text, "" without one, null if nobody may look. */
function markOf(pid) {
  let all;
  try {
    all = fs.readFileSync(`/proc/${pid}/environ`, "latin1");
  } catch {
    return null;
  }
  const own = all.split("\0").find((one) => one.startsWith(`${MARK}=`));
  return own?.slice(MARK.length + 1) ?? "";
}

/**
 * The program, its children and theirs, also those that made themselves
 * independent. Everyone seen once is remembered in `run.seen`.
 */
function familyOf(run) {
  const first = processOf(run.pid);
  // Only while it still is the one that Isaac started.
  const isThere = first?.began === run.began;
  let rest = processes().filter((p) => p.began >= run.began);
  const mine = new Map();
  const isNew = (p) =>
    run.seen.has(p.key) ||
    mine.has(p.parent) ||
    (isThere && p.session === run.pid) ||
    markOf(p.pid) === run.mark;
  for (;;) {
    const found = rest.filter(isNew);
    if (!found.length) break;
    for (const p of found) {
      mine.set(p.pid, p);
      run.seen.add(p.key);
    }
    rest = rest.filter((p) => !mine.has(p.pid));
  }
  return [...mine.values()].filter((p) => !p.isDead);
}

/** Whether it began in the last seconds. */
function isYoung(pid) {
  const one = processOf(pid);
  if (!one) return false;
  const [seconds] = fs.readFileSync("/proc/uptime", "latin1").split(" ");
  return Number(seconds) - one.began / 100 < 6; // Linux counts in 1/100 s
}

/** Looks again right before the signal, so it never reaches a stranger. */
function send(signal, p) {
  if (processOf(p.pid)?.key !== p.key) return false;
  try {
    process.kill(p.pid, signal);
    return true;
  } catch {
    return false;
  }
}

module.exports = { MARK, familyOf, isYoung, markOf, processOf, send };
