// What a sentence means (CTL-10, CTL-11), before anything looks at the screen: is it
// for Isaac, how much work is it, and what does it change about the work that is going
// on. The decision model knows the conversation, sees no picture and only picks from
// fixed answers. The words themselves stay exactly as the user said them.
const { bounded, quietly } = require("./time");

const SURE = 0.8;

const kinds = {
  correct: "Changes or takes back part of a task, also of a waiting one",
  add: "One more thing for the same task",
  queue: "A separate job for afterwards",
  first: "Something small right now, in between. The running task then goes on",
  replace:
    "They no longer want the running task, and want something else done instead",
  question: "Wants an answer. The task goes on",
  pause:
    "Isaac should hold still now until the user is back. Not: to wait for a page or a program",
  resume: "Paused work should go on as it was",
  stop: "The work should end for good, and nothing else is wanted instead",
  not_for_me: "Meant for someone else, or needs no action",
  unsure: "Can’t be decided from the words",
};
const places = {
  none: "No: files, contacts, reminders, volume, music or a command",
  browser: "Reading or searching public web pages, without signing in",
  screen: "Yes: it works in an app or a site of the user",
};
const options = (o) =>
  Object.entries(o).map(([id, meaning]) => ({ id, meaning }));

const size = {
  name: "size",
  kind: "choice",
  ask: "How much work is what the user says now?",
  options: options({
    one: "One or two clear steps: open, close or switch something, a setting, a click, a short answer from general knowledge",
    several:
      "More: the same for several things, finding or reading something, comparing, writing, several apps, files that go from one place to another, or anything that has to be thought through",
  }),
};

const ask = (tasks) => [
  {
    name: "kind",
    kind: "choice",
    ask: "What does the sentence mean for the work that is going on?",
    options: options(kinds),
  },
  {
    name: "task",
    kind: "choice",
    ask: "Which task does it change or name?",
    options: [{ id: "none", meaning: "None of them" }, ...tasks],
  },
  {
    name: "drops",
    kind: "yesno",
    ask: "Does the user clearly want that task to end for good?",
  },
  {
    name: "place",
    kind: "choice",
    ask: "If it is a new job: does it need the screen?",
    options: options(places),
  },
  {
    name: "uses",
    kind: "choice",
    ask: "If it is a new job: whose result does it need, such as “them” or “that file”?",
    options: [{ id: "none", meaning: "It needs none" }, ...tasks],
  },
  size,
];

const evidence = ({ says, tasks = [], asked, talk }) =>
  [
    talk && `The conversation until now, the newest last:\n${talk}\n`,
    asked && `Isaac just asked the user: ${asked}`,
    ...tasks.map(
      (t, i) =>
        `Task ${i}, ${t.state}: ${[t.request, ...t.corrections].join(" / ")}` +
        t.steps.map((s) => `\n  - ${s.label} (${s.status})`).join(""),
    ),
    `The user says: ${says}`,
  ]
    .filter(Boolean)
    .join("\n");

/**
 * pick(name): the answer, or undefined if it is late, broken or doubtful.
 * pick(name, true): the best guess, however sure it is.
 */
async function decide(brains, questions, text, limit, more) {
  const stop = new AbortController();
  const options = { signal: stop.signal, timeoutMs: limit, ...more };
  const got = await quietly(() =>
    bounded(brains.decide(questions, { text }, options), limit),
  );
  stop.abort();
  const answers = Array.isArray(got?.answers) ? got.answers : [];
  // null: the model can't say how sure it is. Each use decides what that means.
  return (name, guess = false) => {
    const a = answers.find((a) => a?.name === name);
    return a && (guess || a.confidence == null || a.confidence >= SURE)
      ? a.value
      : undefined;
  };
}

const meant = {
  name: "meant",
  kind: "choice",
  ask: "The microphone of a computer helper heard what the user says now while it had nothing to do. Is it meant for the helper?",
  options: options({
    request: "Asks for something, or could",
    not_for_me: "Meant for someone else, or needs no action",
  }),
};
/**
 * Words while nothing is being done -> { isMeant, size }. isMeant is false only if a
 * model is sure that nobody speaks to Isaac (MIC-5). size: "one", "several" or undefined.
 */
async function first(brains, { says, talk }, limit) {
  const pick = await decide(
    brains,
    [meant, size],
    evidence({ says, talk }),
    limit,
  );
  return { isMeant: pick("meant") !== "not_for_me", size: pick("size") };
}

/** Only how much work it is, for words that are surely for Isaac. Asks only a real decision model. */
async function sizeOf(brains, { says, talk }, limit) {
  const text = evidence({ says, talk });
  const pick = await decide(brains, [size], text, limit, { quick: true });
  return pick("size");
}

// A guess at these would lose words or hold up the work. The model that does the
// work reads the words then, and it can still stop.
const mustBeSure = ["not_for_me", "pause", "resume", "stop"];

/**
 * sort({ says, tasks, asked?, talk? }): tasks[0] is the running one.
 * Answers with { kind, task?, drops, place, uses?, size? }. Late and broken answers are
 * "unsure". A doubtful one counts too, because nobody is asked, but never to drop
 * a task or the words. It never throws and never takes longer than `limit`.
 */
async function sort(brains, { says, tasks, asked, talk }, limit) {
  const list = tasks.map((t, i) => ({ id: String(i), meaning: t.request }));
  const { id: taskId, playbookId } = tasks[0];
  const text = evidence({ says, tasks, asked, talk });
  const pick = await decide(brains, ask(list), text, limit, {
    taskId,
    playbookId,
  });
  const taskAt = (name) => tasks[Number(pick(name) ?? NaN)];
  const yes = (v) => v === true || v === "yes";
  const guess = pick("kind", true);
  const kind = mustBeSure.includes(guess) ? pick("kind") : guess;
  const sorted = {
    kind: Object.hasOwn(kinds, kind ?? "") ? kind : "unsure",
    task: taskAt("task"),
    drops: yes(pick("drops")),
    place: Object.hasOwn(places, pick("place") ?? "")
      ? pick("place")
      : "screen",
    uses: taskAt("uses"),
    size: pick("size"),
  };
  // Two questions must agree that a task ends. Otherwise the new one goes first, and
  // the old one comes back.
  if (kind === "replace" && !sorted.drops)
    return { ...sorted, kind: "first", task: undefined };
  return sorted;
}

module.exports = { first, sizeOf, sort };
