// Whether two names or two window titles are the same, as a person would say.
const plain = (text) =>
  (text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…$/, "")
    .replace(/\s+/g, " ")
    .trim();
const sameWords = (a, b) => plain(a) === plain(b);

// How many are unread: “(3) Bo” and, only in an app, “Inbox (3) - Mail”.
const counts = {
  first: /^\s*[([]\d+\+?[)\]]/,
  any: /^\s*[([]\d+\+?[)\]]|[([]\d+\+?[)\]](?=\s*$|\s+[—–|-]\s)/g,
};
// “• notes.txt” and “notes.txt — Edited” are the windows of before.
const mark = /^\s*[*•●]\s*|\s*[*•●]\s*$|\s+[—–-]\s+edited$/gi;
/**
 * count: where a number stands that changes by itself, as in mail: “first” or
 * “any”. Elsewhere “Contract (1)” and “Contract (2)” are two documents.
 */
const sameTitle = (a, b, count) => {
  const title = (text) => {
    const all = text ?? "";
    return plain(
      (count ? all.replace(counts[count], " ") : all).replace(mark, ""),
    );
  };
  return title(a) === title(b);
};

/** Scheme and host of an address, and nothing that stands behind them. */
function siteOf(address) {
  const url = URL.parse(address ?? "");
  return /^https?:$/.test(url?.protocol) ? url.origin : undefined;
}

/** All texts in a value. */
const wordsIn = (value) =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(wordsIn)
      : [];
/** The same value with every text in it changed. */
const mapWords = (value, change) =>
  typeof value === "string"
    ? change(value)
    : Array.isArray(value)
      ? value.map((v) => mapWords(v, change))
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, mapWords(v, change)]),
          )
        : value;

module.exports = { mapWords, plain, sameTitle, sameWords, siteOf, wordsIn };
