// How well does a decision model sort what people say (sort.js)? It gets the sentences of
// testset/requests.json and testset/sentences.json exactly as in the app. Whoever runs it brings `decide` of a real
// Isaac. Nothing is opened or done.
const { first, sort } = require("../app/isaac/tasks/sort");
const { isJob } = require("../app/isaac/tasks/size");

const inTime = 1500; // ms, as in tasks/index.js
const request =
  "Go to WhatsApp, open the chat with Priya, find the invoice she sent, download it and upload it into my Claude";
const steps = [
  { label: "Open WhatsApp", status: "done" },
  { label: "Open the chat with Priya", status: "done" },
  { label: "Download the invoice", status: "doing" },
  { label: "Upload it to Claude", status: "todo" },
];
const talk = [
  `PERSON  ${request}`,
  "YOU DID  open_app WhatsApp: done",
  "YOU DID  press “Priya Shah”: done",
];
const asked = "Which Priya do you mean, Priya Shah or Priya Nair?";
/** The work that goes on while the sentence is said. */
const world = {
  running: { state: "running", talk },
  paused: { state: "paused", talk: [...talk, "THEN  The person paused you"] },
  asked: { state: "waiting", talk: [talk[0], `YOU ASKED  ${asked}`], asked },
};

/** What goes on while a sentence of requests.json or of sentences.json is said. */
function placeOf({ when, running }) {
  if (!running) return world[when];
  const { request: wanted, steps: labels, doing, waiting = [] } = running;
  const status = (i) => (i < doing ? "done" : i === doing ? "doing" : "todo");
  return {
    state: "running",
    request: wanted,
    steps: labels.map((label, i) => ({ label, status: status(i) })),
    waiting,
    talk: [wanted, ...waiting].map((said) => `PERSON  ${said}`),
  };
}

/** One sentence -> what the app would have made of it, and in which time. */
async function one(decide, line) {
  const began = performance.now();
  let failed;
  const brains = {
    async decide(...all) {
      const got = await decide(...all);
      failed = got.failed;
      return got;
    },
  };
  const { says } = line;
  const place = placeOf(line);
  const got = place
    ? await sort(
        brains,
        {
          says,
          asked: place.asked,
          talk: place.talk.map((l) => "[10:02] " + l).join("\n"),
          tasks: [
            { request, steps, ...place },
            ...(place.waiting ?? []).map((wanted) => ({
              request: wanted,
              steps: [],
              state: "queued",
            })),
          ].map((task, i) => ({ id: String(i), corrections: [], ...task })),
        },
        8000,
      )
    : await first(brains, { says, talk: line.talk }, 8000);
  const ms = Math.round(performance.now() - began);
  return { ...line, got, failed, ms };
}

/** Words that would have been lost, or work ended or held up, although nobody wanted that. */
const isBad = ({ when, meant, kind, got }) =>
  when === "idle"
    ? meant && !got.isMeant
    : ["not_for_me", "stop", "pause", "replace"].includes(got.kind) &&
      !kind.includes(got.kind);
const isRight = ({ when, meant, kind, got }) =>
  when === "idle" ? meant === got.isMeant : kind.includes(got.kind);
const sized = (l) => l.when === "idle" && l.size;
const share = (list, fits) => `${list.filter(fits).length} of ${list.length}`;

function score(lines) {
  const times = lines.map((l) => l.ms).toSorted((a, b) => a - b);
  const of = (when) => lines.filter((l) => (l.when === "idle") === when);
  const jobs = lines.filter(sized);
  return {
    meant: share(of(true), isRight),
    kind: share(of(false), isRight),
    bad: lines.filter(isBad).length,
    size: share(jobs, (l) => l.got.size === l.size),
    sizeWrong: jobs.filter((l) => l.got.size && l.got.size !== l.size).length,
    // Where the model isn't sure, the word list decides.
    sizeInApp: share(
      jobs,
      (l) => (l.got.size ?? (isJob(l.says) ? "several" : "one")) === l.size,
    ),
    listAlone: share(
      jobs,
      (l) => (isJob(l.says) ? "several" : "one") === l.size,
    ),
    middleMs: times[times.length >> 1],
    slowMs: times[Math.floor(times.length * 0.95)],
    late: times.filter((ms) => ms > inTime).length,
    failed: lines.filter((l) => l.failed).length,
  };
}

module.exports = { one, score, isRight, isBad };
