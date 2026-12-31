// Finds what a recorded step is about on the screen as it is now, and checks
// what came of it. By name only: no model, no position, and never the nearest of
// two. In doubt it finds nothing, and the AI takes the step over (REC-5, REC-6).
const { isBrowser } = require("../eyes/private");
const { appKind } = require("../hands/risk");
const { mapWords, sameTitle, sameWords, siteOf } = require("./compare");
const { byHand, signIn } = require("./steps");

const aiming = ["press", "click", "double_click", "right_click", "fill"];

/** Whether it can be repeated without AI at all. */
function isFixed({ action, target, text, path, input, inputId }) {
  if ([byHand, signIn].includes(action)) return true;
  if (action === "press_keys") return !!text;
  if (!aiming.includes(action)) return !!(path ?? input);
  const isWhole = action !== "fill" || text != null || !!inputId;
  return !!target?.name && isWhole;
}

/** The step with the words of this run in all its gaps. */
function withValues(step, values) {
  const { inputId } = step;
  const filled = mapWords(step, (text) =>
    text.replace(/\{(i\d+)\}/g, (gap, id) => values[id] ?? gap),
  );
  return { ...filled, ...(inputId && { text: values[inputId] }) };
}

const isApp = (view, step) =>
  [view.app.name, view.app.id].some((name) => sameWords(name, step.app));

/** Where its title tells what is unread. */
function countIn({ app, page }) {
  const kind = appKind(app.id, page);
  if (kind === "browser" || page) return "first";
  return ["mail", "messenger"].includes(kind) ? "any" : undefined;
}
/**
 * Whether this is the window of the step. before: { recorded, window }, how the
 * window of the step before was called then and now.
 */
const isWindow = (view, step, before) =>
  sameTitle(view.window, step.window, countIn(view)) ||
  (!!before &&
    sameTitle(before.recorded, step.window) &&
    sameTitle(before.window, view.window));

/** Why this isn't the website of the step, or nothing. Two can have one title. */
function otherSite({ app, page }, { site, where }) {
  const isWeb =
    !!page ||
    where === "browser" ||
    isBrowser({ bundle: app.id, name: app.name });
  if (site) return siteOf(page) !== site && `${site} isn’t open here`;
  return isWeb && "Nobody knows on which website it was";
}

/** { ref } for a step with a target, {} for another that can start, or { why }. */
function find(view, step, before) {
  const { target } = step;
  if (!isApp(view, step)) return { why: `${step.app} isn’t in front` };
  const other = otherSite(view, step);
  if (other) return { why: other };
  if (!isWindow(view, step, before))
    return { why: `Another window is open: ${view.window || "no title"}` };
  if (!target) return {};
  const { name, near, role, state } = target;
  const alike = view.controls.filter(
    (c) => c.role === role && sameWords(c.name, name),
  );
  const mine = near ? alike.filter((c) => sameWords(c.near, near)) : alike;
  const [one, two] = mine;
  if (!one) return { why: `“${name}” isn’t there` };
  if (two || !(view.complete || near))
    return { why: `There may be more than one “${name}”` };
  if (one.state?.disabled) return { why: `“${name}” can’t be used now` };
  if (state && one.state?.value !== state)
    return { why: `“${name}” is ${one.state?.value ?? "different"} already` };
  return { ref: one.ref };
}

/** Whether what a step should lead to is true now. */
function holds(view, expect) {
  const has = (words) =>
    sameTitle(view.window, words, countIn(view)) ||
    view.controls.some((c) => sameWords(c.name, words));
  if (expect.there != null) return has(expect.there);
  return view.complete && !has(expect.gone);
}

module.exports = { find, holds, isApp, isFixed, withValues };
