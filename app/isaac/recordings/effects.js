// What a recorded step does, as far as anybody knows (REC-7). Without an effect
// nobody knows it, and the gate asks at every run.
const { appKind, isHarmless, pressRisks, risks } = require("../hands/risk");
const { chordMeans, parseChord } = require("../hands/keys");
const { strictest } = require("../hands/table");

const pressing = ["press", "click", "double_click"];
const changing = [...pressing, "press_keys", "choose_menu"];

/** The stricter one of two. That nobody knows it is stricter than "none". */
const stricter = (a, b) => strictest([a, b]) ?? (a && b ? "none" : undefined);

/** A step of the AI in the place of a recorded one asks at least what that asked. */
const atLeast = (step, effect) =>
  effect && changing.includes(step.action)
    ? { ...step, effect: stricter(step.effect, effect) }
    : step;

/** Keys that the gate asks about outside of a box if nobody knows what they do. */
function areOpen(text, kind) {
  const chord = parseChord(text);
  const open = ["unclear", "typing", "space"];
  return !!chord && open.includes(chordMeans(chord, kind));
}

/** What the page can say before a run. The gate reads the screen and may ask more. */
function asksFirst({ action, app, site, target, text, path = [], effect }) {
  if (effect && effect !== "none") return true;
  if (action === "press_keys")
    return !effect && areOpen(text, appKind(app, site));
  if (action === "choose_menu")
    return !effect || path.flatMap(risks).length > 0;
  if (!pressing.includes(action)) return false;
  const facts = {
    app: { id: app, kind: appKind(app, site) },
    control: target,
    web: !!site,
    texts: [],
    around: [],
  };
  // A link that only opens another page asks nothing, and the address tells that.
  const isOpen = !effect && target?.role !== "link" && !isHarmless(target);
  return pressRisks(facts).length > 0 || isOpen;
}

module.exports = { asksFirst, atLeast, stricter };
