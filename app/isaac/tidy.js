// What people say on the way to a sentence. For the title of a card and for the
// models. Isaac itself keeps every word: what may be typed or sent is checked with those.
const sounds = /(?:^|[\s,]+)(?:u+h+|u+m+|e+r+m*|h+m+)(?=[\s,.!?]|$)[,.]?/giu;
const broken = /(?<![\p{L}\p{N}])\p{L}{1,4}-\s+(?=\p{L})/gu; // “wa- wait”
const twice =
  /\b(the|this|that|a|an|i|to|and|is|it|we|you|my|in|of|on|for|so)(?:[\s,]+\1\b)+/giu;
const start =
  /^(?:(?:okay|ok|so|well|now|alright|yeah|hey|basically|you know what|you know|i mean|please|can you|could you)\b[\s,.]*)+(?=\p{L})/iu;

function tidy(text) {
  const all = text
    .replace(sounds, " ")
    .replace(broken, "")
    .replace(twice, "$1")
    .replace(/\s+/g, " ")
    .trim();
  const short = all.replace(start, "");
  // “Okay so” alone is still what they said.
  const words = short.split(" ").length > 1 ? short : all;
  return words ? words[0].toUpperCase() + words.slice(1) : text;
}

module.exports = { tidy };
