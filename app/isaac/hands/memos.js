// What the gate remembers about each task: which steps may already have
// happened, which site the user was on, and which words of Isaac's stand where.
// In memory only (SAF-9).
const { addressesIn, siteNamed, siteOf, webAddress } = require("./address");
const { headerOf } = require("./outgoing");
const { ownWords } = require("./words");

const most = 100;

function createMemos({ tasks, personal }) {
  const memos = new Map();
  // Files that lie in an app and aren't sent yet, whichever task put them there:
  // the running app -> [{ name, at }]
  const attached = new Map();
  const running = ({ id, pid }) => `${pid} ${id}`;

  function of(taskId) {
    const memo = memos.get(taskId) ?? {
      steps: new Map(), // what was done -> { epoch, status }
      doubts: new Set(), // kinds of steps, per app, that may have happened
      start: undefined, // the site that was open when the task began
      declined: new Set(), // questions the person answered with no
      foreign: new Set(), // sites where Isaac wrote words that aren't the user's
    };
    memos.delete(taskId);
    memos.set(taskId, memo);
    if (memos.size > most) memos.delete(memos.keys().next().value);
    return memo;
  }

  function factsOf(task) {
    const all = personal.playbooks();
    const mine = task.playbookId
      ? all.find((p) => p.id === task.playbookId)
      : personal.active();
    const general = mine?.usesGeneral && all.find((p) => p.id === "general");
    return [mine, general]
      .flatMap((p) => (p ? p.facts : []))
      .map((f) => f.text);
  }
  const place = ({ app, page }) =>
    webAddress(page) ? siteOf(webAddress(page)) : app.id;
  /** The window, and in an app for messages the chat, where a file lies. */
  const spot = (seen) =>
    JSON.stringify([
      place(seen),
      seen.window.id,
      seen.app.kind === "messenger" && headerOf(seen),
    ]);

  /** What the judge may know about the user and this task. */
  function about(taskId, origin) {
    const task = tasks.list().find((t) => t.id === taskId);
    const memo = of(taskId);
    const own = ownWords(task, origin);
    const trusted =
      task?.from === "you" && !["screen", "output", "tool"].includes(origin);
    const facts = trusted ? factsOf(task) : [];
    return {
      task,
      own,
      spoken: ownWords(task),
      facts,
      fromTool: task?.from !== "you" || origin === "tool",
      foreignWords: ["screen", "output", "tool"].includes(origin),
      knows: (url) =>
        trusted &&
        (memo.start === siteOf(url) ||
          siteNamed(url, own) ||
          [...own, ...facts]
            .flatMap(addressesIn)
            .some((a) => siteOf(a) === siteOf(url))),
      strange: (seen) => memo.foreign.has(place(seen)),
      attached: (seen) =>
        (attached.get(running(seen.app)) ?? []).map(({ name, at }) => ({
          // Isaac doesn't see it when the user sends or removes a file.
          label: at === spot(seen) ? "File" : "Maybe also",
          value: name,
        })),
    };
  }

  return {
    about,
    hasStarted: (taskId) => of(taskId).start !== undefined,
    /** The site in front at a task's first step is one the user opened. */
    started: (taskId, page) => {
      const url = webAddress(page);
      of(taskId).start = url ? siteOf(url) : null;
    },
    wrote: (taskId, seen) => of(taskId).foreign.add(place(seen)),
    attach: (seen, name) => {
      const files = attached.get(running(seen.app)) ?? [];
      attached.set(running(seen.app), [...files, { name, at: spot(seen) }]);
    },
    /**
     * Everything that was written there is gone now. A file of another chat or
     * window still waits, so the next question names it.
     */
    sent: (taskId, seen) => {
      of(taskId).foreign.delete(place(seen));
      const files = attached.get(running(seen.app)) ?? [];
      const left = files.filter(({ at }) => at !== spot(seen));
      attached.set(running(seen.app), left);
    },
    decline: (taskId, epoch, print) => of(taskId).declined.add(epoch + print),
    /** Nobody is asked the same twice, unless they said something in between. */
    declined: (taskId, epoch, print) => of(taskId).declined.has(epoch + print),
    before: (taskId, keys) => {
      const { steps } = of(taskId);
      const all = keys.map((key) => steps.get(key)).filter(Boolean);
      return all.find((b) => b.status === "unsure") ?? all[0];
    },
    /**
     * alone: from now on, so that the same step can't run beside this one. It
     * answers with a function that takes how the step ended.
     */
    begin: (taskId, keys, epoch, alone) => {
      const { steps } = of(taskId);
      const old = keys.map((key) => [key, steps.get(key)]);
      if (alone)
        for (const key of keys) steps.set(key, { epoch, status: "unsure" });
      return (status) => {
        for (const [key, before] of old)
          if (status) steps.set(key, { epoch, status });
          else if (before) steps.set(key, before);
          else steps.delete(key);
      };
    },
    /** A question of this kind in this app was followed by “I can't tell”. */
    doubt: (taskId, kind, app) => of(taskId).doubts.add(`${kind} ${app}`),
    doubted: (taskId, kind, app) => of(taskId).doubts.has(`${kind} ${app}`),
  };
}

module.exports = { createMemos };
