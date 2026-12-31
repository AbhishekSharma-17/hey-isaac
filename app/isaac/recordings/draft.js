// A recording before it is saved: what the Deep model may word, what the user may
// change, and how a text that changes each time becomes a gap (REC-4, REC-9).
const { effects } = require("../contracts");
const { longestName } = require("../personal/draft");
const { isSecret } = require("../personal/secrets");
const { mapWords, plain, wordsIn } = require("./compare");
const { asksFirst, stricter } = require("./effects");
const { byHand, isDoubtful, sayStep } = require("./steps");

const longest = 300; // characters of a purpose or a step
const line = (text, most) =>
  typeof text === "string" &&
  text.trim() !== "" &&
  text.length <= most &&
  !/[\n\r]/.test(text)
    ? text.trim()
    : undefined;
const listed = (value) =>
  Array.isArray(value) ? value.filter((v) => v && typeof v === "object") : [];

const escaped = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** The text as whole words, for example “March” in “Invoice March (2)”. */
const whole = (text) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escaped(text)}(?![\\p{L}\\p{N}])`, "giu");

/**
 * withGaps(text): every text that changes each time becomes the gap of its input.
 * values: [text, input id]. Short ones such as “5” may stand anywhere by chance.
 */
const gapped = (values) => {
  const long = values
    .filter(([text]) => text.trim().length >= 3)
    .sort(([a], [b]) => b.length - a.length);
  return (text) =>
    long.reduce((t, [v, id]) => t.replace(whole(v), `{${id}}`), text);
};

/**
 * The step with these gaps, only where words of the user or the screen stand. A run
 * for “Books” must not change the app or the kind of a button.
 */
function withGapsIn(step, change) {
  const { window, target, text, path, input, expect } = step;
  const { name, near } = target ?? {};
  return {
    ...step,
    window: change(window),
    ...(target && {
      target: {
        ...target,
        ...(name && { name: change(name) }),
        ...(near && { near: change(near) }),
      },
    }),
    ...(text != null && { text: change(text) }),
    ...(path && { path: mapWords(path, change) }),
    ...(input &&
      step.action !== "open_app" && { input: mapWords(input, change) }),
    ...(expect && { expect: mapWords(expect, change) }),
  };
}

/** On the page a gap reads [Month]. */
function shown({ steps, inputs, ...rest }) {
  const named = (text) =>
    inputs.reduce((t, i) => t.replaceAll(`{${i.id}}`, `[${i.label}]`), text);
  return {
    ...rest,
    inputs,
    steps: steps.map((s) => ({
      ...withGapsIn(s, named),
      label: named(s.label),
    })),
  };
}

const inMarks = /“([^”]*)”|\[([^\]]*)\]|\{(i\d+)\}/g;
/** The names in “…” and the gaps, which a new wording must keep. */
const quoted = (text) =>
  [...text.matchAll(inMarks)].map((m) => plain(m[1] ?? m[2] ?? m[3]));

/**
 * Whether a model's sentence says the same as ours: it has the same names in “…”,
 * and no other text, thing or app of the list, no number and no other name beside
 * them. A sentence without such names stays ours.
 */
function isSameStep(text, step, steps) {
  const names = quoted(step.label);
  const said = quoted(text);
  if (!names.length || !said.every((n) => names.includes(n))) return false;
  if (!names.every((n) => said.includes(n))) return false;
  const { app, window, site, target, text: writes, path, input } = step;
  const mine = { app, window, site, target, writes, path, input };
  const own = plain(wordsIn(mine).join(" "));
  const free = text.replace(inMarks, " ");
  const isName = (word, i) =>
    /\d/.test(word) || (i > 0 && /^\p{Lu}/u.test(word));
  const odd = free.match(/[\p{L}\p{N}]+/gu)?.filter(isName) ?? [];
  const others = steps.flatMap((s) => [s.app, s.target?.name, s.text]);
  const isIn = (one) => ` ${plain(free)} `.includes(` ${plain(one)} `);
  return [...odd, ...others.filter((one) => one && isIn(one))].every((one) =>
    own.includes(plain(one)),
  );
}

/**
 * The draft in the words of the model. It words steps, says which texts change,
 * what a step does and what to look for afterwards. All else in its answer is left
 * out. What is known about a step already, it can only make stricter (REC-7).
 * eased: the steps that asked until the model said that they change nothing.
 */
function worded(draft, answer) {
  const { name, purpose } = answer ?? {};
  const said = new Map(listed(answer?.steps).map((s) => [s.id, s]));
  const texts = new Map(listed(answer?.asks).map((a) => [a.id, a]));
  const known = draft.steps.flatMap((s) => [
    s.window,
    s.expect?.there,
    s.target?.name,
  ]);
  const steps = draft.steps.map((step) => {
    if (step.action === byHand) return step; // nobody knows what the user does there
    const { label, check, effect: does } = said.get(step.id) ?? {};
    const text = line(label, longest);
    const isSame = !!text && isSameStep(text, step, draft.steps);
    const told = effects.includes(does) ? does : undefined;
    const effect = step.effect ? stricter(step.effect, told ?? "none") : told;
    const there =
      !step.expect && known.find((k) => k && plain(k) === plain(check));
    const isAsked = step.text && step.action === "fill" && texts.has(step.id);
    const asksFor = line(texts.get(step.id)?.label, longestName);
    return {
      ...step,
      ...(isSame && { label: text }),
      ...(effect && { effect }),
      ...(there && { expect: { there } }),
      ...(isAsked && { asks: true, ...(asksFor && { asksFor }) }),
    };
  });
  const asked = (s) => asksFirst(s) || !!draft.eased?.includes(s.id);
  const eased = steps.filter((s, i) => asked(draft.steps[i]) && !asksFirst(s));
  return {
    ...draft,
    name: line(name, longestName) ?? draft.name,
    purpose: line(purpose, longest) ?? draft.purpose,
    steps,
    eased: eased.map((s) => s.id),
  };
}

/**
 * finished(draft, edits, tr) -> { recording } or { error }. edits: { name, purpose,
 * steps: [{ id, text?, asks?, asksFor? }] }, what the page lets the user change.
 * text: what a step writes. Its sentence always follows from that.
 */
function finished(draft, { name, purpose, steps: wanted }, tr) {
  const title = line(name, longestName);
  if (!title)
    return {
      error: tr("Give it a name of up to {n} characters.", { n: longestName }),
    };
  if (typeof purpose !== "string" || purpose.length > longest)
    return {
      error: tr("Say what it is for in up to {n} characters.", { n: longest }),
    };
  const edits = new Map(listed(wanted).map((s) => [s.id, s]));
  const asGap = (words) =>
    draft.inputs.reduce(
      (t, i) => t.replaceAll(`[${i.label}]`, `{${i.id}}`),
      words,
    );
  const left = draft.steps
    .filter((s) => edits.has(s.id))
    .map((step) => {
      const said = edits.get(step.id).text;
      const text = typeof said === "string" ? asGap(said) : step.text;
      if (step.action !== "fill" || step.text == null || text === step.text)
        return step;
      const isNew = true;
      const next = { ...step, text };
      return { ...next, label: sayStep(next, tr, draft.inputs), isNew };
    });
  if (!left.length) return { error: tr("There is no step left.") };
  const changed = left.filter((s) => s.isNew);
  if (changed.some((s) => !s.text.trim()))
    return { error: tr("Say what to write, or leave out the step.") };
  if (
    [title, purpose].some(isSecret) ||
    changed.some((s) => isDoubtful(s.text, s.target?.name))
  )
    return {
      error: tr("There is a password or a key in it. Take it out first."),
    };

  let last = Math.max(0, ...draft.inputs.map((i) => Number(i.id.slice(1))));
  const values = new Map(); // a text that changes -> its input
  const inputs = [];
  for (const { id, text, inputId, target } of left) {
    const { asks, asksFor } = edits.get(id);
    if (inputId) {
      const old = draft.inputs.find((i) => i.id === inputId);
      if (!inputs.some((i) => i.id === inputId))
        inputs.push({ ...old, label: line(asksFor, longestName) ?? old.label });
    } else if (asks && text && !values.has(text)) {
      const label = line(asksFor, longestName) ?? target?.name ?? tr("Text");
      const input = { id: `i${++last}`, label };
      values.set(text, input);
      inputs.push(input);
    }
  }
  const withGaps = gapped([...values].map(([text, { id }]) => [text, id]));
  const steps = left.map((step) => {
    const { asks: _, asksFor: __, isNew: ___, label, ...rest } = step;
    const mine = !step.inputId && values.get(step.text);
    const own = mine
      ? label.replaceAll(`“${step.text}”`, `{${mine.id}}`)
      : label;
    const { text, ...next } = withGapsIn(rest, withGaps);
    return {
      ...next,
      label: withGaps(asGap(own)),
      ...(mine ? { inputId: mine.id } : text != null && { text }),
    };
  });
  // Another step may still name what a deleted one asked for.
  const used = wordsIn(steps).join("\n");
  const lost = draft.inputs.filter(
    (i) => !inputs.some((k) => k.id === i.id) && used.includes(`{${i.id}}`),
  );
  const all = [...inputs, ...lost];
  const twin = all.find((a, i) =>
    all.slice(0, i).some((b) => plain(a.label) === plain(b.label)),
  );
  if (twin)
    return {
      error: tr("Two texts are called “{name}”. Give each its own name.", {
        name: twin.label,
      }),
    };
  const { id, playbookId } = draft;
  return {
    recording: {
      id,
      playbookId,
      name: title,
      purpose: purpose.trim(),
      inputs: all,
      steps,
    },
  };
}

module.exports = { finished, gapped, shown, withGapsIn, worded };
