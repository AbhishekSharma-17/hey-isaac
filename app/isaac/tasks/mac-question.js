// “Isaac would like to access your contacts”: the user can answer such a question of
// macOS by voice. Only their own words press a button there, never a model and never a
// step. A window that wants a password stays theirs alone, see MacQuestion.swift.
const { bare, isNamed, withoutName } = require("../yes-and-no");
const { quietly } = require("./time");

const polite = "please|now|just|yes|yeah|ok|okay|hey|no|can you|could you";
const presses = "(?:click|press|tap|hit|select|choose)(?: on)?";
const after =
  "button|option|it|this|that|there|please|now|for me|karo|kar do|(?:on|in) (?:the|that|this) (?:pop ?up|window|dialog|question)";
const goesOn = "(?: and)?(?: then)? (?:continue|carry on|go on|go ahead)";
const said = RegExp(
  `^(?:(?:${polite}) )*(${presses} )?(?:(?:the|that|this) )?(.+?)(?: (?:${after}))*(?:${goesOn})?$`,
);
const allows = ["allow", "ok"];
const denies = ["dont allow", "deny"];

/** The name of the button that these words want pressed. Null for most sentences. */
function wanted(text) {
  const [, clicks, name] = said.exec(withoutName(text)) ?? [];
  return clicks || name === "allow" || denies.includes(name) ? name : null;
}
/** The button of the question that these words name, or null. */
function buttonFor(text, buttons) {
  const name = wanted(text);
  const called = (names) => {
    for (const n of names) {
      const found = buttons.filter((b) => bare(b) === n);
      if (found.length) return found.length === 1 ? found[0] : null;
    }
    return null;
  };
  // “OK” alone is said all the time. “Allow” isn't, and older questions only have an OK.
  if (name === "allow") return called(allows);
  if (denies.includes(name)) return called(denies);
  return called([name]);
}

/** computer: the one with macQuestion.read and macQuestion.answer, on a Mac. */
function createMacQuestion({ computer, say, notice }) {
  const isHere = computer?.supports?.("macQuestion.read");
  const before = new Map(); // utteranceId -> the question that was open as they began
  const read = async () =>
    (isHere && (await quietly(() => computer.macQuestion.read()))) || null;

  /** Somebody begins to speak. */
  function start(utteranceId) {
    if (isHere) before.set(utteranceId, read());
  }
  const end = (utteranceId) => before.delete(utteranceId);

  /** True if these words of the user were the answer. All other sentences wait for nothing. */
  const answer = (final) => isHere && !!wanted(final.text) && press(final);
  async function press({ utteranceId, text, source, playing, named }) {
    const [old, open] = await Promise.all([
      source === "spoken" ? before.get(utteranceId) : null,
      read(),
    ]);
    const button = open && buttonFor(text, open.buttons);
    if (!button) return false;
    // It came up while they spoke, so they may have meant another button.
    if (source === "spoken" && old?.text !== open.text) return false;
    // A video could say “click Allow” (SAF-3).
    if (source === "spoken" && playing !== false && !named && !isNamed(text)) {
      say(
        `Something was playing, so I can’t be sure it was you. Say “Isaac, click ${button}”, or click it.`,
      );
      return true;
    }
    const done = await quietly(() =>
      computer.macQuestion.answer({ text: open.text, button }),
    );
    if (done?.status === "done") notice();
    else say(`macOS didn’t take my click on “${button}”. Please click it.`);
    return true;
  }
  return { start, end, answer };
}

module.exports = { buttonFor, createMacQuestion };
