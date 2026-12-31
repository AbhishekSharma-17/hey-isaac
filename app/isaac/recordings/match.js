// “Run Invoice for March”: which recording that is, and what this run is about
// (REC-9). Names are compared here. The decision model is asked only where the
// words leave it open, and in doubt the user is.
const { plain } = require("./compare");
const { holdsKey, isDoubtful } = require("./steps");

const SURE = 0.8;
const start = /^(?:(?:please|okay|ok|hey|hi|isaac|now|and)[,\s]+)*/i;
const order =
  /^(?:run|repeat|replay|do|start) (?:the |my )?(?:recording )?(?=\S)/i;
const joins = /^(?:for|with|about|on|to|of|in|using|and)\s+/i;
const polite =
  /(?:^|[\s,]+)(?:right now|now|please|again|thanks|thank you)[\s.!]*$/i;
/** Without the small words at the end, which are no words for a gap. */
function meant(text) {
  const less = text.replace(polite, "");
  return less === text ? text : meant(less);
}
const bare = (text) => plain(text.replace(/[“”"'’.,!?:]/g, " "));
const tidy = (text) => text.replace(/^[\s,:]+|[\s.!?,]+$/g, "");

/** What stands after the name in the user's own words, or null if it isn't the name. */
function restAfter(words, name) {
  const wanted = bare(name);
  const list = words.split(/\s+/);
  for (let n = 1; n <= list.length; n++)
    if (bare(list.slice(0, n).join(" ")) === wanted)
      return tidy(
        list
          .slice(n)
          .join(" ")
          .replace(/^recording\b/i, ""),
      );
  return null;
}
const longestFirst = (a, b) => bare(b.name).length - bare(a.name).length;

// “1,250” is one piece.
const commas = /\s*(?:(?<!\d),|,(?!\d)|[;\n])\s*/;
const ands = /\s+and\s+/i;
const cut = (text, at) => text.split(at).map(tidy).filter(Boolean);
/** The pieces of “March, 250 and Bo”. */
const pieces = (text) => cut(text, commas).flatMap((part) => cut(part, ands));
/** “for March” is about March. */
const wordsOf = (piece) => tidy(piece.replace(joins, ""));

/** [input id, words] of “Month March”, “for Month: March” or “Month is March”. */
function namedIn(piece, inputs) {
  const longest = [...inputs].sort((a, b) => b.label.length - a.label.length);
  // First as it is: an input can be called “To”.
  for (const words of [piece, wordsOf(piece)])
    for (const { id, label } of longest) {
      const rest = restAfter(words, label);
      if (rest) return [id, tidy(rest.replace(/^(?:is|=)\s+/, ""))];
    }
}

/**
 * The words for each input, as far as they are clear by themselves: there is one
 * input, each piece begins with the name of its input, or `isInOrder`, because
 * Isaac has just asked for them in that order.
 */
function valuesFrom(text, inputs, isInOrder) {
  const said = tidy(meant(tidy(text)));
  if (!wordsOf(said) || !inputs.length) return {};
  if (inputs.length === 1) {
    const [{ id, label }] = inputs;
    const words = wordsOf(said);
    return { [id]: restAfter(said, label) || restAfter(words, label) || words };
  }
  const isFull = (list) => list.length === inputs.length;
  // “Smith and Sons, Bo” is two, whatever stands between the commas.
  const byCommas = cut(said, commas);
  const lists = [pieces(said), ...(isFull(byCommas) ? [byCommas] : [])];
  for (const list of lists) {
    const got = Object.fromEntries(
      list.map((piece) => namedIn(piece, inputs)).filter(Boolean),
    );
    if (Object.keys(got).length === list.length) return got;
  }
  const list = (isInOrder && lists.findLast(isFull)) || [];
  return Object.fromEntries(
    list.map((piece, i) => [inputs[i].id, wordsOf(piece)]),
  );
}

/** Whether “Smith and Sons” was cut in two for these values. It may be one name. */
function isCut(said, inputs, values) {
  const isUsed = (piece) => Object.values(values).includes(wordsOf(piece));
  const isName = (piece) => !/\d/.test(piece) && !namedIn(piece, inputs);
  return cut(said, commas).some((part) =>
    cut(part, ands).some(
      (piece, i, all) =>
        i > 0 &&
        [piece, all[i - 1]].every(isName) &&
        [piece, all[i - 1]].some(isUsed),
    ),
  );
}

const options = (all) => all.map(([id, meaning]) => ({ id, meaning }));

/** createMatcher({ brains, ms }) -> { which(text, recordings, playbooks), values(...) } */
function createMatcher({ brains, ms = 3000 }) {
  /** The answers the model is sure of, by the name of their question. */
  async function decide(questions, said) {
    const got = await brains
      .decide(questions, { text: `The user says: ${said}` }, { timeoutMs: ms })
      .catch(() => null);
    const sure = (got?.answers ?? []).filter((a) => a.confidence >= SURE);
    return Object.fromEntries(sure.map((a) => [a.name, a.value]));
  }

  return {
    /**
     * { recording, rest }, { several: [recording], rest }, or null if these words
     * mean none. A playbook with a longer name that fits wins.
     */
    async which(said, recordings, playbooks = []) {
      const words = said.trim().replace(start, "");
      if (!order.test(words) || !recordings.length) return null;
      const all = tidy(words.replace(order, ""));
      const named = [
        ...recordings.map((recording) => ({ name: recording.name, recording })),
        ...playbooks.map(({ name }) => ({ name })),
      ]
        .sort(longestFirst)
        .filter(({ name }) => restAfter(all, name) !== null);
      if (named.length) {
        const [{ name, recording }] = named;
        if (!recording) return null;
        const rest = meant(restAfter(all, name));
        // “Invoice” and “Invoice.” in two playbooks sound the same.
        const several = named
          .filter((n) => n.recording && bare(n.name) === bare(name))
          .map((n) => n.recording);
        return several.length > 1 ? { several, rest } : { recording, rest };
      }
      const wanted = meant(all);
      const begun = recordings.filter((r) =>
        `${bare(r.name)} `.startsWith(`${bare(wanted)} `),
      );
      const own = new Set(
        bare(wanted)
          .split(" ")
          .filter((w) => w.length > 2),
      );
      const alike = recordings.filter((r) =>
        bare(r.name)
          .split(" ")
          .some((w) => own.has(w)),
      );
      if (!alike.length) return null;
      const question = {
        name: "recording",
        kind: "choice",
        ask: "Which of these recorded jobs does the user want to run by name?",
        options: options([
          ["none", "None of them. It is another request"],
          ...alike.map((r) => [r.id, `${r.name}. ${r.purpose}`.slice(0, 200)]),
        ]),
      };
      const { recording: id } = holdsKey(said)
        ? {}
        : await decide([question], said);
      const recording = alike.find((r) => r.id === id);
      if (recording) return { recording, rest: "" };
      return id !== "none" && begun.length
        ? { several: begun, rest: "" }
        : null;
    },

    /** The words of each input that are clear, from what the user said. */
    async values(said, inputs, isInOrder = false) {
      const clear = valuesFrom(said, inputs, isInOrder);
      const list = pieces(said).map(wordsOf).filter(Boolean);
      // Nobody is asked about words that may be a key.
      const mayTell =
        !isDoubtful(said) &&
        !inputs.some(({ label }) => isDoubtful("123456", label));
      if (
        Object.keys(clear).length ||
        !list.length ||
        inputs.length < 2 ||
        !mayTell
      )
        return clear;
      const questions = inputs.map(({ id, label }) => ({
        name: id,
        kind: "choice",
        ask: `Which of these words are meant for “${label}”?`,
        options: options([
          ["none", "The user didn’t say it"],
          ...list.map((piece, i) => [String(i), piece]),
        ]),
      }));
      const found = Object.entries(await decide(questions, said)).filter(
        ([, i]) => list[i] !== undefined,
      );
      // Two inputs with the same words were guessed.
      const isOnce = new Set(found.map(([, i]) => i)).size === found.length;
      return isOnce
        ? Object.fromEntries(found.map(([id, i]) => [id, list[i]]))
        : {};
    },
  };
}

module.exports = { bare, createMatcher, isCut, valuesFrom };
