// What Tasks starts with when the words mean a recording, and what is still
// missing for it (REC-9). Missing words are asked for before the first step, in
// one sentence for all.
const { isNo, isYes } = require("../yes-and-no");
const { bare, createMatcher, isCut } = require("./match");
const { readyOf } = require("./ready");
const { holdsKey } = require("./steps");

// “March but don't save it” asks for more than a recording can do.
const limit = /\b(?:but|don[’']?t|do not|not|without)\b/i;
const limitInAnswer = /\b(?:but|don[’']?t|do not)\b/i;

/** createStarts({ brains, tr }) -> { begin(recording, values?), fromWords(text, recordings, playbooks, activeId) } */
function createStarts({ brains, tr }) {
  const matcher = createMatcher({ brains });
  const listed = (list, last) =>
    list.length < 2
      ? list.join("")
      : tr(last, { some: list.slice(0, -1).join(", "), one: list.at(-1) });
  const marked = (names) => names.map((name) => `“${name}”`);
  const and = (names) => listed(marked(names), "{some} and {one}");
  const or = (names) => listed(marked(names), "{some} or {one}");

  /** Isaac isn't the place for a key until it has logins (REC-3). */
  const refused = ({ name }) => ({
    name,
    refused: tr(
      "“{name}” didn’t start, because these words look like a key or a card number. Isaac doesn’t take those.",
      { name },
    ),
  });
  /** With a question before it starts. No answer with a key in it is taken. */
  const asks = (recording, values, question, answer) =>
    readyOf(recording, values, {
      question,
      answer: async (text) =>
        holdsKey(text) ? refused(recording) : answer(text),
    });

  /** -> what Tasks starts with, or { name, refused }: why it doesn't start. */
  function begin(recording, values = {}) {
    const missing = recording.inputs.filter((i) => !values[i.id]);
    if (!missing.length) return readyOf(recording, values);
    const question = tr("“{name}”: what should I use for {list}?", {
      name: recording.name,
      list: and(missing.map((i) => i.label)),
    });
    return asks(recording, values, question, (text) =>
      limitInAnswer.test(text)
        ? asRecorded(recording, text, values)
        : withWords(recording, text, values, true),
    );
  }

  /** Goes on with these words. In doubt which belong together, the user says it. */
  async function withWords(recording, text, values = {}, isInOrder = false) {
    const missing = recording.inputs.filter((i) => !values[i.id]);
    const found = await matcher.values(text, missing, isInOrder);
    const all = { ...values, ...found };
    if (missing.length < 2 || !isCut(text, missing, found))
      return begin(recording, all);
    const pairs = missing
      .filter(({ id }) => found[id])
      .map(({ id, label }) =>
        tr("“{words}” for “{label}”", { words: found[id], label }),
      );
    const question = tr(
      "“{name}”: {list}? Say yes, or say it again with a comma between them.",
      { name: recording.name, list: listed(pairs, "{some} and {one}") },
    );
    return asks(recording, values, question, (said) =>
      isYes(said)
        ? begin(recording, all)
        : isNo(said)
          ? begin(recording, values)
          : withWords(recording, said, values, true),
    );
  }

  /** The words name something that this recording doesn't ask for. */
  function asRecorded(recording, rest, values = {}) {
    const question = tr(
      "“{name}” always does the same and can’t use “{words}”. Say yes to run it as it was recorded.",
      { name: recording.name, words: rest },
    );
    return asks(recording, values, question, (text) =>
      isYes(text) ? begin(recording, values) : null,
    );
  }

  async function chosen({ recording, rest }) {
    if (!rest) return begin(recording);
    if (!recording.inputs.length || limit.test(rest))
      return asRecorded(recording, rest);
    return withWords(recording, rest);
  }

  /** null: these words mean no recording. Without playbookId it isn't known yet which. */
  async function fromWords(text, recordings, playbooks, activeId) {
    const found = await matcher.which(text, recordings, playbooks);
    if (!found) return null;
    // Before any question, or the request with the key in it would stay (REC-3).
    if (holdsKey(text)) return refused(found.recording ?? found.several[0]);
    if (!found.several) return chosen(found);
    const { several, rest } = found;
    const isTwin = new Set(several.map((r) => bare(r.name))).size === 1;
    // The one of the open playbook goes first, then the one for everywhere.
    const near =
      isTwin &&
      [activeId, "general"]
        .map((id) => several.find((r) => r.playbookId === id))
        .find(Boolean);
    if (near) return chosen({ recording: near, rest });
    const bookOf = (r) => playbooks.find((b) => b.id === r.playbookId)?.name;
    const question = isTwin
      ? tr("“{name}” is in more than one playbook. Which one: {list}?", {
          name: several[0].name,
          list: or(several.map(bookOf)),
        })
      : tr("Which one: {list}?", { list: or(several.map((r) => r.name)) });
    const answer = async (said) => {
      const isNamed = (r) =>
        ` ${bare(said)} `.includes(` ${bare(bookOf(r) ?? r.name)} `);
      const mine = isTwin ? several.filter(isNamed) : [];
      if (isTwin)
        return mine.length === 1 ? chosen({ recording: mine[0], rest }) : null;
      const one = await matcher.which(`run ${said}`, several);
      return one?.recording ? chosen(one) : null;
    };
    return asks({ name: text, steps: [] }, {}, question, answer);
  }

  return { begin, fromWords };
}

module.exports = { createStarts };
