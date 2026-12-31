// The words that answer a question of Isaac's, tell it to go on, or to stop.
// The gate decides by them, and Tasks leaves the answers to the gate. So both
// must know the same ones.
const { names } = require("./ear/words");

const stop = [
  "stop",
  "never mind",
  "nevermind",
  "cancel",
  "abort",
  "halt",
  "forget it",
  "forget that",
  "band karo",
];
const goOn = [
  "carry on",
  "keep going",
  "go on",
  "continue",
  "resume",
  "proceed",
];
const agree = ["yes", "yeah", "yep", "ok", "okay", "sure"];
const yes = [
  ...agree,
  "yes please",
  "allow",
  "allow it",
  "allow once",
  "allow it once",
  "click allow",
  "click on allow",
  "click allow once",
  "click on allow once",
  "allowed",
  "approve",
  "approve it",
  "approved",
  "i approve",
  "confirm",
  "confirmed",
  "granted",
  "please do",
  "start",
  "start it",
  "go ahead",
  "do it",
];
const no = [
  "no",
  "nope",
  "no thanks",
  "no thank you",
  "don't",
  "don't allow",
  "don't do it",
];

/** Only the words, as speech recognition or a keyboard may have written them. */
const bare = (text) =>
  String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const name = RegExp(`(?:^| )(?:hey )?${names.normalize("NFKC")}(?= |$)`, "gu");
/** “Approved, Isaac” without the name, however the speech model wrote it. */
const withoutName = (text) => bare(bare(text).replace(name, " "));
const isNamed = (text) => withoutName(text) !== bare(text);
const among = (...lists) => {
  const all = new Set(lists.flat().map(bare));
  return (text) => all.has(withoutName(text));
};
/** The same, also several in a row: “yes, approved, go ahead”. */
const row = (...lists) => {
  const one = [...new Set(lists.flat().map(bare))].join("|");
  const whole = RegExp(`^(?:${one})(?: (?:${one}|please|thanks)){0,3}$`);
  return (text) => whole.test(withoutName(text));
};
/** Agrees with a question that any clear yes may answer. */
const isYes = row(yes, goOn);
const isNo = among(no, stop);
const joined = (text) => bare(text).replaceAll(" ", "");
/** “Allow”, or for a login “Allow Google”. Speech may write a name as two words: “Air QR”. */
const isAllow = (text, sayWord = "", word = "Allow") =>
  [text, withoutName(text)].some(
    (t) =>
      joined(bare(t).replace(/^yes | please$/g, "")) ===
      joined(`${word} ${sayWord}`),
  );
/** Meant as a yes, even if it isn't the one the question wants: “allow the login”. */
const triesToAllow = (text) =>
  /^(?:(?:yes|yeah|ok|okay|sure|please) )*(?:allow|approved?)(?: \S+){0,4}$/.test(
    withoutName(text),
  );
/** A bare yes or no. It belongs to the open question, and only the gate judges it. */
const isBareYes = row(yes);
const isBareNo = among(no);
const isAnswer = (text) => isBareYes(text) || isBareNo(text);

module.exports = {
  agree,
  bare,
  goOn,
  isAllow,
  isAnswer,
  isNamed,
  isNo,
  isYes,
  stop,
  triesToAllow,
  withoutName,
};
