// What a step is, in words and in danger.
const { effects } = require("../contracts");
const { english } = require("../personal/texts");
const { siteOf } = require("../recordings/compare");
const { sayStep } = require("../recordings/steps");
const { plain } = require("./control");

// Changes that nobody can take back, or that leave this computer.
const lasting = new Set(["pay", "delete", "send", "accept", "share", "run"]);

// Never twice in the same task, also not after a pause with a new plan.
const once = new Set(["pay", "send", "accept", "share", "run"]);

const nameOf = (step, view) =>
  (step.ref != null &&
    view?.controls.find((c) => c.ref === step.ref)?.name.trim()) ||
  step.words?.trim() ||
  "";

// What changes in a title by itself: "Inbox (3)", "Call with Bo 12:31"
const moving = /[([]\d+\+?[)\]]|\b\d+(?::\d\d)+\b/g;

const tidy = (text) => text.replace(/\s+/g, " ").trim();

/** The site instead of the window, because that is what the user is asked about. */
function aboutLogin(view) {
  const site = siteOf(view?.page)?.replace(/^https?:\/\/(?:www\.)?/, "");
  const label = "Fill in a login" + (site ? ` for ${site}` : "");
  return { label, shown: label, words: label, place: "" };
}

/** The step as the user reads it. */
function shown({ action, text, input, effect }, name) {
  const { why, ...all } = input ?? {};
  if (why && typeof why === "string") return tidy(why); // the AI's own words for a command
  // “file 1” is only a name between Isaac and the AI.
  const given = Object.fromEntries(
    Object.entries(all).filter(([k, v]) => !RegExp(`^(${k} )?\\d+$`).test(v)),
  );
  const target = name ? { name } : undefined;
  const said = sayStep({ action, target, text, input: given }, english);
  return tidy(said[0].toUpperCase() + said.slice(1));
}

/**
 * The step in words. `label` is for the AI and is kept in the crash note.
 * `words` without the window and `place`, the window, are compared (isSame).
 */
function describe(step, view) {
  if (step.action === "use_login") return aboutLogin(view);
  const name = nameOf(step, view);
  const more = [step.text, step.input && JSON.stringify(step.input)]
    .filter(Boolean)
    .join(" ");
  const place = view ? tidy(view.window || view.app.name) : "";
  const words = tidy(
    step.action +
      (name && ` “${name}”`) +
      (!name && step.x != null ? ` at ${step.x}, ${step.y}` : "") +
      (step.x2 != null ? ` to ${step.x2}, ${step.y2}` : "") +
      (more && `: ${more}`),
  );
  const isPlain = ["none", "unclear"].includes(step.effect);
  const effect = isPlain ? "" : ` (${step.effect})`;
  return {
    label: words + (place && ` in ${place}`) + effect,
    shown: shown(step, name),
    words,
    place: tidy(place.replace(moving, "")),
  };
}

/**
 * True for steps that wait while someone speaks (CTL-9): sending, paying,
 * deleting and any press on something without a name. An action that nobody
 * listed counts as well.
 */
function isRisky(step, spec, view) {
  if (step.effect !== "none" || !spec) return true;
  if (spec.risk === "ask" || spec.risk === 2) return true;
  const aims = step.ref != null || step.x != null;
  return aims && spec.risk !== 0 && !nameOf(step, view);
}

// A window may end in brackets too, like "Inbox (3)".
const ending = new RegExp(` \\((${effects.join("|")})\\)$`);

/** The effect at the end of such a line, if it has one. */
const effectOf = (label) => label.match(ending)?.[1];

/** The line without it. The gate may find one that the model didn't name. */
const bare = (label) => label.replace(ending, "");

/** The same step in the same window. From a crash note only the line is known. */
const isSame = (a, b) =>
  bare(a.label) === bare(b.label) ||
  (a.words === b.words && a.place === b.place);

const isLasting = (step) => lasting.has(step.effect);

const strings = (value) =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object" && !(value instanceof Uint8Array)
      ? Object.values(value).flatMap(strings)
      : [];

const holds = (texts, wanted) =>
  texts.some((t) => ` ${plain(t)} `.includes(` ${wanted} `));

const RUN = 4; // so many words in a row are no coincidence
function shares(texts, wanted) {
  const list = wanted.split(" ");
  if (list.length <= RUN) return holds(texts, wanted);
  return list.some(
    (_, i) =>
      i + RUN <= list.length && holds(texts, list.slice(i, i + RUN).join(" ")),
  );
}

/**
 * Where the words of a step came from, found by comparing and never by asking
 * a model. If they have several sources, the least trusted one counts.
 * `ids` are Isaac's own names for people and files, which say nothing.
 */
function originOf(step, { tool, said, facts, screen, output, ids = [] }) {
  if (tool) return "tool";
  const texts = [step.text, ...strings(step.input)]
    .filter((t) => t && !ids.includes(t))
    .map(plain)
    .filter(Boolean);
  const from = texts.map((t) => {
    if (holds(said, t)) return "user";
    if (holds(facts, t)) return "memory";
    if (shares(output, t)) return "output";
    if (shares(screen, t)) return "screen";
    return "model";
  });
  return (
    ["output", "screen", "model", "memory", "user"].find((o) =>
      from.includes(o),
    ) ?? "model"
  );
}

module.exports = {
  moving,
  once,
  effectOf,
  bare,
  isSame,
  describe,
  isRisky,
  isLasting,
  originOf,
  strings,
};
