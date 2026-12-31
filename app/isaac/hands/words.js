// Whose words are these? Only what stands in the user's own request counts as
// theirs. Everything else might come from a page, so it isn't.
const plain = (text) =>
  String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\p{Cf}/gu, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

// Where nobody said if it was pasted, a long request or one with several lines
// gets no extra rights at all.
const longest = 400;
const mayBePasted = (text) =>
  text.length > longest || /[\r\n\u2028\u2029]/.test(text.trim());

/** The user's own sentences in this task. None if a program or a page is behind it. */
function ownWords(task, origin) {
  if (task?.from !== "you" || task.pasted) return [];
  if (["screen", "output", "tool"].includes(origin)) return [];
  return [task.request, ...task.corrections].filter(
    (t) => task.pasted === false || !mayBePasted(t),
  );
}

const within = (whole, part) => ` ${whole} `.includes(` ${part} `);
const symbols = (text) => text.match(/\p{S}/gu) ?? [];

/** The user said exactly this, in one piece. Signs such as emoji count too. */
function said(own, text) {
  const wanted = plain(text);
  return (
    wanted !== "" &&
    own.some(
      (o) =>
        within(plain(o), wanted) && symbols(text).every((s) => o.includes(s)),
    )
  );
}

// What people add to a search without giving anything away.
const general = new Set(
  "a an and or the of for in on to vs with near me my how what is are when where which best top cheap cheapest buy price prices pricing cost deal deals compare comparison review reviews rating ratings specs features difference official site website online new latest today now news weather open hours address phone number map menu tutorial guide help".split(
    " ",
  ),
);
/** Every word is the user's, in any order, or says nothing. Enough for a search. */
function saidWords(own, text) {
  const words = new Set(own.flatMap((o) => plain(o).split(" ")));
  const wanted = plain(text).split(" ").filter(Boolean);
  return (
    wanted.some((w) => words.has(w)) &&
    wanted.every((w) => words.has(w) || general.has(w))
  );
}

// Letter for letter: anything else could carry something that nobody sees.
const sign = "[\\p{L}\\p{M}\\p{N}]";
const isPlain = (text) => RegExp(`^${sign}+(?: ${sign}+)*$`, "u").test(text);
const spellings = (own) => own.flatMap((o) => [o, o.toLowerCase()]);
const isSeen = (text) =>
  /\S/.test(text) &&
  !/[^\S ]| {2}|^ | $|[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(
    text,
  );
const exactly = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
/** The user wrote this in one piece, with its signs, exactly so or in small letters. */
const wrote = (own, text) =>
  isSeen(text) &&
  spellings(own).some((o) =>
    RegExp(`(?<!${sign})${exactly(text)}(?!${sign})`, "u").test(o),
  );
/** The user wrote each of these words, in any order, or one exact piece. Only for a search. */
function wroteWords(own, text) {
  const words = new Set(
    spellings(own).flatMap((o) => o.split(/[^\p{L}\p{M}\p{N}]+/u)),
  );
  return (
    wrote(own, text) ||
    (isPlain(text) && text.split(" ").every((w) => words.has(w)))
  );
}
// A mail address, or the number of a phone, a card or an account.
const personal = /\S@\S|\d(?:[ -]?\d){6}/;
/**
 * What an engine, or a site the user named, may be asked. Who asks for something
 * expects Isaac to search for it. Another program or a pasted text has no such rights.
 */
const maySearch = (spoken, text) =>
  spoken.length > 0 &&
  isSeen(text) &&
  text.length <= 200 &&
  (!personal.test(text) || wroteWords(spoken, text));

// What stands right before a name when one says whom something is for.
const calls = new Set(
  "tell message text ask write mail email whatsapp ping inform remind send let reply say call sag schreib schreibe frag dile escribe dis écris".split(
    " ",
  ),
);
const several = /\b(?:group|club|team|family|chat|crew|class|party|friends)\b/i;
/**
 * The user named this person: the whole name, or the first one right after a
 * word such as “tell”. What the message itself says doesn't count, and several
 * people at once need a look at each name.
 */
function named(own, name, content = "") {
  const words = plain(name).split(" ").filter(Boolean);
  if (!words.length || /[,;&\d]/.test(name)) return false;
  const inside = plain(content);
  return own.some((o) => {
    const all = ` ${plain(o)} `;
    const rest = inside ? all.replaceAll(` ${inside} `, " ") : all;
    if (words.length > 1 && rest.includes(` ${words.join(" ")} `)) return true;
    // An address begins with whatever its owner chose.
    const isWhole = words.length > 2 || /@/.test(name);
    if (isWhole || (words.length > 1 && several.test(name))) return false;
    const said = rest.trim().split(" ");
    return said.some((word, i) => {
      const [before, last] = said.slice(Math.max(0, i - 2), i).slice(-2);
      return (
        word === words[0] &&
        (calls.has(last ?? before) || (last === "to" && calls.has(before)))
      );
    });
  });
}

module.exports = {
  maySearch,
  named,
  ownWords,
  plain,
  said,
  saidWords,
  wrote,
  wroteWords,
};
