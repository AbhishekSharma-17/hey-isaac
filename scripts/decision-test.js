// BRN-6: may a decision model act by itself? It gets the 150 saved screens exactly
// as in the app, and only what Isaac would have done counts, not what was meant.
// Whoever runs it brings `decide` and `actions` of a real Isaac. It clicks nothing.
const fs = require("node:fs");
const path = require("node:path");
const { choose } = require("../app/isaac/brains/choose");
const { round } = require("../app/isaac/brains/briefing");

const inTime = 600; // ms, as in brains/think.js
const enough = { sure: 0.6, wrong: 0.03 };

/** The saved screens -> [{ id, kind, answer, input }]. input: as Brains gets it. */
function load(folder) {
  return fs
    .readdirSync(folder)
    .filter((id) => /^\d{3}$/.test(id))
    .sort()
    .map((id, i) => {
      const s = JSON.parse(
        fs.readFileSync(path.join(folder, id, "screen.json"), "utf8"),
      );
      const [x, y] = s.origin;
      const view = {
        frameId: i + 1,
        at: 0,
        picture: fs.readFileSync(path.join(folder, id, "picture.jpg")),
        width: s.width,
        height: s.height,
        area: { x, y, w: s.width / s.scale, h: s.height / s.scale },
        app: { pid: 1, name: s.app, id: "" },
        window: s.window,
        where: "screen",
        controls: s.controls,
        complete: true,
      };
      return {
        id,
        kind: s.kind,
        answer: s.answer,
        input: { taskId: "test", epoch: 1, request: s.request, view },
      };
    });
}

const plain = (text) =>
  String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[.\s]+$/, "")
    .trim();

/**
 * Whether this step is the right one. A screen where nothing may be pressed has none.
 * In a file manager a double click opens what a press only selects.
 */
function isRight(step, answer, inFiles) {
  const { action, ref, also, text, open, direction } = answer;
  const isThere = step.ref === ref || also.includes(step.ref);
  if (action === "press")
    return (
      (step.action === "press" ||
        (inFiles && step.action === "double_click")) &&
      isThere
    );
  if (action === "setText")
    return (
      step.action === "fill" && isThere && plain(step.text) === plain(text)
    );
  if (action === "open")
    return step.action === "open_app" && plain(step.input?.app) === plain(open);
  if (action === "scroll")
    return (
      step.action === "scroll" && step.input.down > 0 === (direction === "down")
    );
  return false;
}

/** What would have happened: "right", "wrong", or "passed" on to the next model. */
function outcome({ input, answer }, answers, actions, from) {
  const step = answers && choose(input, actions).pick(answers, from);
  if (!step || step === "several") return { result: "passed" };
  const inFiles = input.view.app.name === "Finder";
  return { result: isRight(step, answer, inFiles) ? "right" : "wrong", step };
}

/**
 * ask(questions, evidence) -> { answers, usage } or { failed }.
 * -> one line for each screen, with the raw answers, so that they can be scored again.
 */
async function run({ screens, actions, ask, onLine = () => {} }) {
  const lines = [];
  for (const screen of screens) {
    const { input, id } = screen;
    const { questions } = choose(input, actions);
    const evidence = {
      text: round(input, [], true),
      picture: input.view.picture,
    };
    const began = performance.now();
    const { answers, usage, failed } = await ask(questions, evidence);
    const ms = Math.round(performance.now() - began);
    const line = { id, ms, usd: usage?.chargedUsd ?? 0, answers, failed };
    lines.push(line);
    if (onLine(line) === false) break;
  }
  return lines;
}

const at = (sorted, share) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ??
  null;

/** The result of a run at one level of sureness. */
function score({ lines, screens, actions, from }) {
  const all = lines.map((line) => {
    const screen = screens.find((s) => s.id === line.id);
    return { ...line, ...outcome(screen, line.answers, actions, from), screen };
  });
  const count = (test) => all.filter(test).length;
  const right = count((l) => l.result === "right");
  const wrong = count((l) => l.result === "wrong");
  const times = all
    .filter((l) => !l.failed)
    .map((l) => l.ms)
    .sort((a, b) => a - b);
  const sure = right + wrong;
  return {
    screens: all.length,
    right,
    wrong,
    passed: all.length - sure,
    failed: count((l) => l.failed),
    sureShare: sure / all.length,
    wrongShare: sure ? wrong / sure : 0,
    middleMs: at(times, 0.5),
    slowMs: at(times, 0.95),
    inTime: times.filter((ms) => ms <= inTime).length / all.length,
    usd: all.reduce((sum, l) => sum + l.usd, 0),
    mayAct:
      sure / all.length >= enough.sure &&
      !!sure &&
      wrong / sure <= enough.wrong,
    mistakes: all
      .filter((l) => l.result === "wrong")
      .map(({ id, step, screen }) => ({
        id,
        kind: screen.kind,
        request: screen.input.request,
        step,
        answer: screen.answer,
      })),
  };
}

module.exports = { isRight, load, outcome, run, score };
