// Facts: what counts as “remember…”, which fact wins, and which ones a request
// needs. Everything here happens on this computer, without a model.
const { isSecret } = require("./secrets");

const mostFacts = 100;
const longest = 300;
const perRequest = 1000; // characters of facts beside one request

const call =
  /^\s*(?:(?:please|okay|ok|hey|hi|isaac|and|also|can you|could you|will you)\b[\s,]*)*remember\b[\s,:]*/i;
const lead = /^(?:(?:this|that)\b(?![’'])[\s,:]*)?/i;
// “Remember to buy milk” is a reminder, and “remember when…?” a question.
const notFact =
  /^(?:to\b(?!\s+(?:always|never|not)\b)|me\b|when\b|how\b|what\b|why\b|who\b|where\b|if\b|one\b)|\?\s*$/i;

/** The words after “remember”, or null if it isn't something to remember. */
function factIn(text) {
  const start = call.exec(text);
  if (!start) return null;
  const rest = text.slice(start[0].length).replace(lead, "").trim();
  if (!rest || notFact.test(rest)) return null;
  // A login without the password itself: “remember my password” is for the page.
  if (/^(?:my |the |this )?(?:password|login|log[- ]?in)s?[.!]?$/i.test(rest))
    return null;
  const fact = rest.replace(/^to\s+(?=always|never|not)/i, "");
  return fact[0].toUpperCase() + fact.slice(1).replace(/\s+/g, " ");
}

const pronoun = /^(?:it|this|that|there|he|she|they|these|those|i|we|you)$/i;
/** What a fact is about: “the browser” in “The browser is Chrome”, or null. */
function subjectOf(text) {
  const [, words] =
    /^(?:the |my |our |a |an )?(.{1,60}?)(?:\s+(?:is|are|means)\s|\s*=\s*|:\s)/i.exec(
      text,
    ) ?? [];
  if (!words || pronoun.test(words)) return null;
  return words.toLowerCase().replace(/[“”"'’]/g, "");
}

/**
 * The facts that count, each with `from`. The playbook's own win over General's
 * about the same thing (MEM-3), and among equals the newest one does.
 */
function winners(own, general = []) {
  const byAge = (list) => list.toSorted((a, b) => b.savedAt - a.savedAt);
  const all = [
    ...byAge(own).map((f) => ({ ...f, from: "own" })),
    ...byAge(general).map((f) => ({ ...f, from: "general" })),
  ];
  const seen = new Set();
  return all.filter(({ text }) => {
    const about = subjectOf(text);
    if (about === null) return true;
    if (seen.has(about)) return false;
    seen.add(about);
    return true;
  });
}

const wordsOf = (text) =>
  new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
/** All of them if they are few. Otherwise the ones that share words with the request. */
function fitting(facts, request, most = perRequest) {
  const asked = wordsOf(request);
  const score = ({ text }) =>
    [...wordsOf(text)].filter((w) => asked.has(w)).length;
  const chosen = new Set();
  let left = most;
  for (const fact of facts.toSorted((a, b) => score(b) - score(a))) {
    if (fact.text.length > left) continue;
    left -= fact.text.length;
    chosen.add(fact);
  }
  return facts.filter((f) => chosen.has(f));
}

/** What to tell the user before they save this, or undefined. */
function warningFor(text, saved, tr) {
  const same = saved.find((f) => f.text.toLowerCase() === text.toLowerCase());
  if (same) return tr("You have already saved this.");
  const about = subjectOf(text);
  const other = about && saved.find((f) => subjectOf(f.text) === about);
  if (other)
    return tr("“{text}” is saved too. The newer one will count.", {
      text: other.text,
    });
}

/** Why this can't be a fact, or undefined. */
function problemWith(text, saved, tr) {
  if (isSecret(text))
    return tr(
      "This looks like a password, a key or a code. Isaac never saves those as facts.",
    );
  if (text.length > longest)
    return tr(
      "A fact can have {n} characters at most. Shorten it, or put it into the instructions of a playbook.",
      { n: longest },
    );
  if (saved.length >= mostFacts)
    return tr("{n} facts are saved here already. Forget one first.", {
      n: mostFacts,
    });
}

module.exports = {
  factIn,
  fitting,
  longest,
  problemWith,
  subjectOf,
  warningFor,
  winners,
};
