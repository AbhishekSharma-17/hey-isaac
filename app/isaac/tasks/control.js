// Stop, pause and carry on, decided on this computer. No model and no network:
// either could be slow or gone just when someone needs to stop.
// Only a sentence that says nothing else counts. The sorter reads all others.
const { goOn, stop } = require("../yes-and-no");

const words = {
  stop,
  mic_off: [
    "stop listening",
    "mic off",
    "microphone off",
    "turn off the mic",
    "turn off the microphone",
    "turn the mic off",
    "turn the microphone off",
  ],
  pause: [
    "wait",
    "pause",
    "hold on",
    "hold it",
    "hang on",
    "just a second",
    "just a moment",
    "one moment",
    "ruko",
    "ruk jao",
    "रुको",
    "रुक जाओ",
  ],
  resume: goOn,
  // Say nothing by themselves
  filler: [
    "you know what",
    "hey",
    "okay",
    "ok",
    "no",
    "isaac",
    "uh",
    "um",
    "oh",
    "well",
    "just",
    "right",
    "there",
    "please",
    "now",
    "it",
    "that",
    "for a second",
    "for a minute",
    "for a moment",
    "a second",
    "a minute",
    "a moment",
    "thanks",
    "thank you",
  ],
};
// What speech recognition wrote for stop, wait and pause, or easily could.
const alike = new Set([
  "top",
  "stock",
  "stob",
  "stopp",
  "stopped",
  "stops",
  "stomp",
  "stoop",
  "shtop",
  "we eat",
  "weight",
  "wheat",
  "paws",
  "poz",
  "pours",
]);

const phrases = Object.entries(words)
  .flatMap(([kind, list]) => list.map((phrase) => ({ kind, phrase })))
  .sort((a, b) => b.phrase.length - a.phrase.length);

const plain = (text) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}']+/gu, " ")
    .trim();

/** "stop" | "pause" | "resume" | "mic_off" | "near_stop" | null */
function control(text) {
  let rest = plain(String(text ?? ""));
  if (alike.has(rest)) return "near_stop";
  const said = new Set();
  while (rest) {
    const found = phrases.find(
      ({ phrase }) => rest === phrase || rest.startsWith(phrase + " "),
    );
    if (!found) return null;
    if (found.kind !== "filler") said.add(found.kind);
    rest = rest.slice(found.phrase.length).trim();
  }
  if (said.size < 2) return [...said][0] ?? null;
  if (said.has("resume")) return null; // "stop, no, carry on"
  return said.has("stop") ? "stop" : "mic_off";
}

module.exports = { control, plain };
