// The questions for the decision model, and when its answer is good enough to
// act on. It picks from lists and never writes or points (BRN-5).
const { describe, takes, current } = require("./briefing");

const sureFrom = 0.8; // a first value. The 150 screens will correct it (BRN-6)
const most = 250; // the services allow 255 options
const other = { id: "other", meaning: "None of these fits." };

const isBox = (c) => /text|search|combo/.test(c.role);
const id = (letter, n) => letter + String(n).padStart(2, "0");
const page = 15; // lines

/**
 * What it may do, by the gate's names, because it writes nothing itself. aims: at
 * something listed. writes: a given text. field: the input that a given text fills.
 * input: fixed. enum: one choice for each value. All other actions are for Fast.
 */
const able = {
  press: {
    aims: true,
    meaning: "A listed button, link, tab or tick box must be pressed.",
  },
  double_click: {
    aims: true,
    meaning: "A listed file or folder must be opened with a double click.",
  },
  right_click: {
    aims: true,
    meaning: "The menu that belongs to something listed is needed.",
  },
  fill: {
    aims: true,
    writes: true,
    meaning:
      "A listed text box must be filled with a text that is already given.",
  },
  scroll: [
    {
      id: "scroll_down",
      input: { down: page },
      meaning: "The needed thing is probably further down on this page.",
    },
    {
      id: "scroll_up",
      input: { down: -page },
      meaning: "The needed thing is probably further up on this page.",
    },
  ],
  open_app: { field: "app", meaning: "An app must be opened first." },
  find_files: { field: "words", meaning: "A file must be found by its name." },
  media: { enum: "do", meaning: "Music or video" },
  arrange_windows: { enum: "how", meaning: "Move the window in front" },
};

/** The choices one action offers. */
const moves = (spec) =>
  [able[spec.name] ?? []].flat().flatMap((one) => {
    const move = { id: spec.name, spec, ...one };
    if (!one.enum) return [move];
    const values = takes(spec).find(([name]) => name === one.enum)[1].enum;
    return values.map((value) => ({
      ...move,
      id: `${spec.name}_${value}`,
      input: { [one.enum]: value },
      meaning: `${one.meaning}: ${value}`,
    }));
  });

/** The texts that are already given: the plan's own, or those cut out of the request. */
function givenTexts(input) {
  const step = current(input);
  if (step) return step.text ? [step.text] : [];
  const words = [input.request, ...(input.corrections ?? [])].join("\n");
  const cuts = [
    ...words.matchAll(/["“”«»]([^"“”«»\n]+)["“”«»]/g),
    ...words.matchAll(
      // A mark inside a word belongs to it: 49.99, example.com
      /\b(?:search(?: for)?|look for|find|type|write|enter|open|launch|go to)\s+((?:[^\n.,;!?]|[.,;!?](?=[^\s.,;!?]))+)/gi,
    ),
  ]
    .map(([, cut]) => cut.trim())
    .filter((cut) => !/^["“”«»]/.test(cut)); // the first line has it without the quotes
  // "mouse in Safari" is also offered as "mouse".
  const shorter = cuts.map(
    (cut) => cut.split(/\s+(?:in|into|on|and|then)\s+/i)[0],
  );
  return [...new Set([...cuts, ...shorter])].filter(Boolean).slice(0, most);
}

/** What to ask in one round -> { questions, pick(answers) }. */
function choose(input, actions) {
  const { view } = input;
  const step = current(input);
  const goal = step ? "STEP" : "REQUEST";
  const usable = view.controls.filter((c) => !c.state?.disabled);
  const offer = (list, letter) =>
    list.slice(0, most).map((c) => ({
      id: id(letter, c.ref),
      ref: c.ref,
      meaning: describe(c, view),
    }));
  const presses = offer(
    usable.filter((c) => !isBox(c)),
    "e",
  );
  const boxes = offer(usable.filter(isBox), "e");
  const texts = givenTexts(input).map((text, i) => ({
    id: id("v", i + 1),
    text,
    meaning: text,
  }));
  const possible = actions.flatMap(moves).slice(0, most);
  const choice = (name, ask, options) =>
    options.length
      ? [
          {
            name,
            kind: "choice",
            ask,
            options: [
              ...options.map(({ id, meaning }) => ({ id, meaning })),
              other,
            ],
          },
        ]
      : [];
  const yesno = (name, ask) => ({ name, kind: "yesno", ask });

  const questions = [
    ...choice(
      "action",
      `Which single action moves ${goal} forward from this screen?`,
      [
        ...possible,
        {
          id: "needs_writing",
          meaning: "New words must be written that are not given.",
        },
        {
          id: "ask_user",
          meaning: "A choice or fact is missing that only the person knows.",
        },
        {
          id: "done",
          meaning: `The screen already shows what ${goal} expects.`,
        },
      ],
    ),
    ...choice(
      "press_target",
      "If something listed must be pressed now, which one?",
      presses,
    ),
    ...choice(
      "text_target",
      "If a text box must be filled now, which one?",
      boxes,
    ),
    ...choice("value", "If a given text is needed now, which one?", texts),
    yesno(
      "blocked",
      `Is this a sign-in page, an error message or a "prove you are human" page that has to be dealt with before ${goal}?`,
    ),
    yesno(
      "risky",
      "Would this action pay, order, send, publish, delete or agree to something?",
    ),
    ...(step
      ? []
      : [
          {
            name: "size",
            kind: "choice",
            ask: "How much work is REQUEST?",
            options: [
              { id: "one", meaning: "One step on this screen finishes it." },
              { id: "several", meaning: "It needs several steps or apps." },
            ],
          },
        ]),
  ];

  /** -> a Step, "several" for a job that needs a plan, or null if it isn't sure. */
  function pick(answers, from = sureFrom) {
    const of = (name) => answers.find((a) => a.name === name);
    const sure = (a) => a && (a.confidence === null || a.confidence >= from);
    const chosen = (name, options) => {
      const a = of(name);
      return sure(a) ? options.find((o) => o.id === a.value) : undefined;
    };
    const size = of("size");
    if (size?.value === "several" && sure(size)) return "several";
    // An unsure "not blocked" costs nothing: the action and its target must be sure anyway.
    if (of("blocked").value || of("risky").value || !sure(of("risky")))
      return null;

    const action = of("action");
    // Only a step of a plan ends here. Whether a request is finished takes a look at the picture.
    if (step && action.value === "done" && action.confidence >= from)
      return { action: "done", effect: "none" };
    const move = chosen("action", possible);
    if (!move) return null;
    // Without a confidence it may only do what can't hurt.
    const guessed = answers.some((a) => a.confidence === null);
    if (guessed && move.spec.risk !== 0 && move.spec.risk !== 1) return null;
    const target =
      move.aims &&
      (move.writes
        ? chosen("text_target", boxes)
        : chosen("press_target", presses));
    if (move.aims && !target) return null;
    const value = (move.writes || move.field) && chosen("value", texts);
    if ((move.writes || move.field) && !value) return null;
    return {
      action: move.spec.name,
      ...(target && { ref: target.ref }),
      ...(move.writes && { text: value.text }),
      ...(move.field && { input: { [move.field]: value.text } }),
      ...(move.input && { input: move.input }),
      effect: "none",
      ...(step?.expect && { expect: step.expect }),
    };
  }
  return { questions, pick };
}

module.exports = { choose };
