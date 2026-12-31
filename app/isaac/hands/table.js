// The table in section 8 of the spec: what Isaac asks before, and how it may be
// answered. This is the only place that decides it. A kind that isn't here
// can't be asked, so it can't be allowed either.
//
// voice: may a clear spoken yes be enough? (User, 31 Dec 2026: as few clicks as
// possible.) What costs money, destroys something, agrees to a contract, runs a
// program or lets another program in still needs a real click.
// offers: longer answers the window may show beside “Allow once”.
// lasting: the user may allow it for good in one app or on one site (lasting.js).
const never = () => false;
const always = () => true;

const table = {
  // Administrator rights: a click, and then the system's own password window
  admin: { voice: never, system: true },
  // Pay, delete, accept terms
  pay: { voice: never },
  delete: { voice: never, free: true, lasting: true },
  accept: { voice: never, free: true, lasting: true },
  // A Shortcut, a command typed into a terminal or an editor, opening a program
  // or a script
  run: { voice: never, lasting: true },
  // Each permission that Claude Code asks for
  code_ask: { voice: never },
  // Another program's first request, and any answer beyond “done” or “not done”
  caller: { voice: never, offers: ["today"] },
  hand_over: { voice: never, offers: ["today"] },
  // Going over the monthly limit: for this task, or for today (CST-3)
  over_limit: { voice: never, offers: ["today"] },
  // Any command that isn't on the reading list. Those on it aren't asked
  command: { voice: always, offers: ["always"] },
  record: { voice: always, lasting: true },
  share: { voice: always, lasting: true },
  // A download in Isaac's own browser
  download: { voice: always, lasting: true },
  // A web address that SAF-5 doesn't exempt
  address: { voice: always, lasting: true },
  // Pictures of an app that can't be checked
  share_pictures: { voice: always },
  send: { voice: always, lasting: true },
  move: { voice: always, lasting: true },
  // Starting a waiting task changes nothing by itself
  start_waiting: { voice: always },
  // “Allow” plus the site's name, unless “click only” is set in the locked store.
  // Of several logins the user clicks one
  password: {
    voice: ({ sayWord, picks, spoken }) =>
      !!sayWord && !picks && spoken === true,
  },
  // Nobody can tell what this step does. If something else is known about it,
  // that is the better question, so it stands at the end
  unclear: { voice: always, lasting: true },
};

// How much Isaac asks is the user's choice (User, 31 Dec 2026). Under “all” it asks
// about everything in the table.
const easy = ["unclear", "address", "share_pictures", "download", "move"];
const spared = {
  all: [],
  matters: easy,
  // Hands-free. What costs money, is gone for good, agrees to something, lets another
  // program in or needs a password is still asked.
  never: [
    ...easy,
    "send",
    "share",
    "record",
    "run",
    "command",
    "code_ask",
    "start_waiting",
  ],
};
/** May this happen without a question? Never on the word of a page or another program. */
const isSpared = (kind, how, { fromTool, foreignWords, mild } = {}) =>
  !fromTool &&
  !foreignWords &&
  (!!spared[how]?.includes(kind) ||
    // It only reads, in a folder that nobody has allowed yet
    (how === "matters" && kind === "command" && !!mild));

// If a step is several of these at once, the first one is asked about. All that
// voice can never allow stand before those it can.
const order = Object.keys(table);
const strictest = (kinds) => order.find((kind) => kinds.includes(kind)) ?? null;

/**
 * How this question may be answered, as in the message Ask.
 * fromTool: the request came from another program. Then voice is never enough.
 * handsFree: the user chose it, so their spoken yes is enough for what is still asked.
 */
function howToAnswer(kind, facts = {}) {
  if (!Object.hasOwn(table, kind)) throw Error("No such question: " + kind);
  const { voice, system, lasting } = table[kind];
  const offers = lasting ? ["always"] : (table[kind].offers ?? []);
  const byWords =
    voice(facts) === true || (facts.handsFree && !!table[kind].free);
  const spoken = !facts.fromTool && byWords;
  return {
    answers: system ? "click_then_system" : spoken ? "click_or_voice" : "click",
    anyYes: spoken && !facts.sayWord, // else the site has to be named
    ...(spoken && facts.sayWord && { sayWord: facts.sayWord }),
    offers: (facts.offers ?? []).filter(
      (o) => offers.includes(o) && !(facts.fromTool && o === "always"),
    ),
  };
}

module.exports = { howToAnswer, isSpared, strictest, table };
