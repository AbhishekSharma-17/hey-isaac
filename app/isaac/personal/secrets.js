// Finds passwords, keys and codes in what someone wants to save (MEM-6). It
// refuses too much rather than too little: rewording a fact costs a moment.
// Known limit: a password that nothing calls one (“use Sommer2024 for the bank”)
// or that another language names isn't recognised. The user sees each fact first.
const keys = [
  /\b(?:sk|pk|rk)[-_][\w-]{12,}/,
  /\bAIza[\w-]{16,}|\bAQ\.[\w-]{16,}/,
  /\bgh[pousr]_\w{16,}|\bgithub_pat_\w{16,}|\bglpat-[\w-]{12,}/,
  /\bhf_\w{16,}|\bxox[a-z]-[\w-]{10,}|\b(?:AKIA|ASIA)[0-9A-Z]{12,}/,
  /\beyJ[\w-]{10,}\.[\w-]{10,}/, // a sign-in pass
  /BEGIN [A-Z ]*PRIVATE KEY/,
  /\bbearer\s+[\w.~+/-]{16,}/i,
  /\b\w+:\/\/[^\s/:@]+:[^\s/@]+@/, // an address with a password in it
];
const secret =
  "(?:pass ?words?|pass ?codes?|pass ?phrases?|pass ?keys?|pins?(?: ?(?:code|number))?|otps?|cvv|cvc|" +
  "(?:one[- ]time|security|verification|login|sign[- ]?in|access|recovery|backup|unlock|door|gate|alarm|safe|locker|2fa)[- ](?:code|key|phrase|token)s?|" +
  "seed phrase|secret(?: key)?|api[- ]?keys?|private keys?|licen[cs]e keys?|tokens?|pwd|pw|passwd)";
const about = "(?:\\s+(?:for|of|to|on|at|from)\\s+[^.!?\\n]{1,60}?)?";
// Where something is kept isn't the thing itself: “the password is in 1Password”.
const place =
  "(?!\\s*(?:in|on|under|with|inside|kept|saved|stored|written)\\s)";
const said = [
  new RegExp(
    `\\b${secret}${about}\\s*(?:\\bis\\b|[’']s\\b|\\bare\\b|\\bwas\\b|=|:|->|→)${place}\\s*\\S`,
    "i",
  ),
  new RegExp(`\\b${secret}\\s+\\S+\\s+(?:hai|hain)\\b`, "i"),
  // “4821 is the PIN of my card”
  new RegExp(
    `\\S+\\s+(?:is|are)\\s+(?:my|the|our|his|her|their|a)\\b[^.!?\\n]{0,40}\\b${secret}\\b(?!\\s+(?:manager|page|app|box|field))`,
    "i",
  ),
];
// A sentence with one of these is refused, whatever its form: “password
// sunshine for Netflix”. Only what can't hold the password itself is fine.
const strong =
  /\b(?:pass ?words?|passwd|pwd|pw|passwor[dt]e?s?|pass ?codes?|pass ?phrases?|(?:wi-?fi|network) (?:key|code)s?)\b|पासवर्ड/i;
const harmless = [
  /\b1password\b/gi,
  /\bpasswords? (?:manager|policy|app)\b(?!\s+\S+\s+is\b)/gi,
  /\bpasswords? (?:reset|page|field|box)\b(?![^.!?\n]*(?:\b(?:is|needs)\b|=|:))/gi,
  /\bpasswords (?:must|should|expire|change)\b(?!\s+be\b)/gi,
  // “My passwords are kept in Bitwarden”, and nothing after that.
  /\bpass ?(?:word|code|phrase)s? (?:is|are)(?: kept| saved| stored| written)? (?:in|on|under|with|inside)(?: [\p{L}’']+){1,4}[.!]?$/giu,
];
// Beside a weaker word, only what looks like a code counts.
const weak = new RegExp(`\\b${secret}\\b`, "i");
const mixed = /\b(?=\w*\d)(?=\w*[a-z])\w{5,}\b|\b\d{4,}\b/i;
const others = [
  /\b(?:log|sign)[- ]?ins? ?(?:is|are|=|:|-)(?! (?:in|on|at|with|by) )/i, // “my login is bob / sunshine”
  /\S+@\S+\s*\/\s*(?!\S+@)\S+$/, // “bob@example.com / sunshine”
  /\S+@\S+\s*[|:]\s*(?!\S+@)\S*\d\S*$/,
  /\bpass ?(?:is|=|:|-) ?(?!(?:in|on) )\S*\d/i,
  /\b(?:combination|(?:opens?|unlocks?) with)\b[^.!?\n]{0,40}?\b\d[\d\s-]{2,}\d\b/i,
];
const code = /\bcodes?\b[^.!?\n]{0,60}?\b\d[\d\s-]{2,}\d\b/i;
const harmlessCode =
  /\b(?:zip|postal|post|area|country|dial(?:ling)?|colou?r|hex|error|status|product|article|item|project|discount|promo|coupon|cost|dress|source|bar|qr|airport|flight)[- ]?codes?\b/i;

/** Ends in the right check digit, as every bank card does. */
function isCard(digits) {
  let sum = 0;
  for (const [i, d] of [...digits].reverse().entries()) {
    const n = Number(d) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}
/** One long “word” of mixed letters and digits, as programs make them. */
const isRandom = (word) =>
  word.length >= 20 &&
  /\d/.test(word) &&
  /[a-z]/.test(word) &&
  /[A-Z]/.test(word) &&
  !/^https?:|\.[a-z]{2,4}$/i.test(word); // not the name of a file

/** A key or a card number. Checked in instructions too. */
function hasKey(text) {
  const cards = text.match(/\b\d(?:[ -]?\d){12,18}\b/g) ?? [];
  return (
    keys.some((pattern) => pattern.test(text)) ||
    cards.some((c) => isCard(c.replace(/\D/g, ""))) ||
    text.split(/[\s"'“”‘’()<>,;/]+/).some(isRandom)
  );
}
/** Anything that must never become a fact. */
function isSecret(text) {
  const rest = harmless.reduce((t, h) => t.replace(h, "it"), text.trim());
  return (
    hasKey(text) ||
    strong.test(rest) ||
    (weak.test(rest) && mixed.test(rest)) ||
    [...said, ...others].some((pattern) => pattern.test(rest)) ||
    (code.test(rest) && !harmlessCode.test(rest))
  );
}

module.exports = { harmlessCode, hasKey, isSecret };
