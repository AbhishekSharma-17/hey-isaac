// What the words themselves tell, decided on this computer and without a model.

// How the speech models write the name. "Hey" is needed: "Message Isaac" is
// no call. Nemotron often writes "A Isaac", but "a Isaac Newton documentary" is
// something else. So after "a" and "hi" the name must end there.
const hey = "(?:hey+|hay|heya|हे|हेय)";
const weak = "(?:hi|a)";
const ends = "(?=\\s*(?:[,.!?…:;–—-]|$))";
const names =
  "(?:isaac|isaak|issac|isac|isak|isec|isek|izek|izak|izaak|izac|izaac|izzac|aisac|aisaac|aizac|aizak|ayzak|eyesac|eye zack|i zack|आइज़ैक|आइजैक|आइज़ेक|आइसैक|इसाक)";
const inOne = "(?:hey|a)isaa?[ck]|heysaa?[ckq]"; // "Heysaac", "AIsak"
// Whisper's own notes and a dash can stand before it: "(ding) - Hey Isaac."
const before = "(?:[([][^)\\]]*[)\\]]\\s*)*(?:[-–—]\\s*)?[\"“'¡¿]*";
const call = RegExp(
  `(^|[.!?…।]\\s*)${before}(?:(?:${hey}[\\s,.!-]+|he\\s+)${names}|${weak}[\\s,.!-]+${names}${ends}|${inOne})(?![\\p{L}\\p{M}\\p{N}'’])[\\s,.!?…:;-]*`,
  "iu",
);

/**
 * { named, rest, first }: whether a sentence in it starts with "Hey Isaac", and
 * what follows. Without the name `rest` is everything. first: nothing was before it.
 */
function byName(text) {
  const hit = call.exec(text);
  if (!hit) return { named: false, rest: text.trim(), first: false };
  return {
    named: true,
    rest: text.slice(hit.index + hit[0].length).trim(),
    first: !text.slice(0, hit.index + hit[1].length).trim(),
  };
}

// Nobody ends a request with one of these. Words such as "in" and "this" are left
// out ("press sign in"). Going on after them is still one request (MIC-7).
const hanging = new Set(
  `a an the my your its our their every
   to of at by for from with into onto as than between
   and or but nor so because if when while then that which who whose where
   is are was were be am will would can could should shall may might must
   i we they he she let's lets very not
   uh um erm hmm
   और या लेकिन कि का की के को में पर से ने एक मेरा मेरी मेरे
   aur ya lekin ki ka ke ko mein se`.split(/\s+/),
);
// Alone, they ask for a word more: "open …", "search for …".
const verbs = new Set(
  `open search find type write send click press go show look close start play
   call message tell add create make delete remove move copy put set change
   book buy order download save rename take turn run`.split(/\s+/),
);

/** Whether it sounds like a whole sentence. If not, there is more time to go on. */
function isWhole(text) {
  const line = text.trim();
  if (!line || /(?:\.\.|…|[,:;–—-])$/u.test(line)) return false;
  const words = line
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}'’\s]+/gu, " ")
    .trim()
    .split(/\s+/);
  const last = words.at(-1);
  return (
    !!last && !hanging.has(last) && !(words.length === 1 && verbs.has(last))
  );
}

/** Whisper puts a full stop after everything. It isn’t part of the words. */
const withoutStop = (text) => text.replace(/(?<![.\s+])[.。।]$/u, "").trim();

module.exports = { byName, isWhole, names, withoutStop };
