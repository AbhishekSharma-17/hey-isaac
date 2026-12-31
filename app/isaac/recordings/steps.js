// From what somebody did to the steps of a recording (REC-2). What must never be
// kept is taken out here, also if the watching on the Mac let it through (REC-3).
const { blackOut, visible } = require("../commands/secrets");
const {
  boxes,
  isManager,
  isLoginBox,
  isPasswordId,
  isPrivatePage,
  isPrivateTitle,
} = require("../eyes/private");
const { harmlessCode, hasKey, isSecret } = require("../personal/secrets");
const { english } = require("../personal/texts");
const { sameWords, siteOf, wordsIn } = require("./compare");

const pressing = ["press", "click"];
// They change nothing, so a repeat doesn't need them.
const onlyLooks = ["scroll", "wait"];
// To another app with the keyboard. The next step says which.
const switches = /^(?:cmd|command|alt|primary)\+(?:shift\+)?tab$/i;
const signIn = "sign_in";
// It may have held a password, so nobody knows what it was (PWD-8).
const byHand = "by_hand";
const loginButton = /^(?:sign|log)[ -]?in$/i;
// The page that is open before it doesn't matter.
const leaving = ["open_app", "open", "browse"];

const holdsKey = (text) => blackOut(text) !== visible(text) || hasKey(text);
// “482911” beside “Your code”, and what is typed into a box called “Secret answer”.
const digits = /(?<!\d)\d(?:[ -]?\d){3,7}(?!\d)/;
const codeWord =
  /codes?\b|\b(?:digits|verif\w*|otp|pin|tan|2fa|cv[vc]\d?|one[- ]time|(?:log|sign)[- ]?in)\b/i;
const secretBox =
  /\b(?:secret|pass|pin|tan|otp|ssn|cv[vc]\d?|tokens?|security (?:question|answer))\b/i;
// “Product code” and “Postcode” name no secret.
const isCodeWord = (words) =>
  codeWord.test(words.replace(new RegExp(harmlessCode, "gi"), ""));
const isCode = (text, around) =>
  /\bcv[vc]\d?\W*\d{3}/i.test(text) ||
  (digits.test(text) && isCodeWord(`${text} ${around}`));
// “Change password” is the name of a button, and “wifi password sunshine” isn't.
const everyday =
  /\b(?:pass ?(?:word|code|phrase)s?|change|reset|forgot(?:ten)?|set|create|choose|new|old|current|confirm|repeat|retype|show|hide|enter|your|my|the|a|and|or|to|with|use|update|save|copy|generate|reveal|strong|remember|settings|options|security|account|user ?names?|e-?mail|log ?in|sign ?in)\b/gi;
const isLabel = (text) => !/[\p{L}\p{N}]/u.test(text.replace(everyday, ""));

/** The one check for every text of a step. around: the words that stand near it. */
const isSafe = (text, around = "") =>
  !holdsKey(text) &&
  !isCode(text, around) &&
  (!isSecret(text) || isLabel(text));
/** For what is typed, the words of its box count too. */
function isDoubtful(text, box = "") {
  const named = `${box.trim().replace(/\W+/g, "_")}=${text}`;
  return (
    !isSafe(text, box) ||
    secretBox.test(box) ||
    isSecret(text) ||
    isSecret(`${box}: ${text}`) ||
    blackOut(named) !== visible(named)
  );
}

const isPrivate = ({ app, window, page, site }) =>
  isManager({ name: app }) ||
  isPrivateTitle(window) ||
  [page, site].some((address) => address && isPrivatePage(address));
const isLogin = ({ action, target = {} }) =>
  action === "use_login" ||
  action === signIn ||
  isLoginBox(target) ||
  (boxes.has(target.role) && isPasswordId(target.name));

/** Isaac's own names for files, people and tabs mean nothing the next time. */
const isHandle = (key, value) =>
  ["file", "person", "tab"].includes(key) && typeof value === "string";
function inputOf(input) {
  if (!input) return;
  const all = Object.entries(input);
  const isOdd = ([key, value]) =>
    isHandle(key, value) ||
    /^[xy]2?$/.test(key) ||
    !wordsIn(value).every((text) => isSafe(text));
  return all.length && !all.some(isOdd) ? input : undefined;
}

/** A step in plain words, for the user and for the AI that takes it over. */
function sayStep(step, tr, inputs) {
  const { action, target = {}, text, path, input, inputId } = step;
  const { name, near } = target;
  const what = name
    ? near
      ? tr("“{name}” next to “{near}”", { name, near })
      : `“${name}”`
    : near
      ? tr("something without a name next to “{near}”", { near })
      : tr("something without a name");
  const asked = inputs?.find((i) => i.id === inputId)?.label;
  const words = asked ? `[${asked}]` : `“${text ?? ""}”`;
  const said = {
    open_app: () => tr("Open {what}", { what: input?.app ?? "" }),
    open: () => tr("Open {what}", { what: input?.address ?? what }),
    browse: () => tr("Open {what}", { what: input?.address ?? what }),
    press: () => tr("Press {what}", { what }),
    click: () => tr("Click {what}", { what }),
    double_click: () => tr("Double-click {what}", { what }),
    right_click: () => tr("Right-click {what}", { what }),
    drag: () => tr("Drag {what}", { what }),
    fill: () => tr("Write {words} into {what}", { words, what }),
    press_keys: () =>
      text
        ? tr("Press the keys {what}", { what: text })
        : tr("Type something that Isaac didn’t see"),
    choose_menu: () => tr("Choose {what}", { what: path?.join(" › ") ?? what }),
    [signIn]: () => tr("Sign in"),
    [byHand]: () => tr("Do what Isaac didn’t look at"),
  }[action];
  if (said) return said();
  const more = [name && `“${name}”`, text, ...wordsIn(input)].filter(Boolean);
  return [action.replaceAll("_", " "), ...more].join(" ");
}

/** Without these only Isaac's own label says what it was. */
const tells = ({ action, input, path, target, text }) =>
  !!(input || path || target || text) ||
  ["press_keys", signIn, byHand].includes(action);
/**
 * The step for the AI, always in these words. The label may be worded by a model,
 * and is only for the user.
 */
const goalOf = (step) => (tells(step) ? sayStep(step, english) : step.label);

const boxOf = (target) =>
  [target?.name, target?.near].filter(Boolean).join(" ");

/** One entry without anything that must not be kept, or null if nothing is left. */
function cleaned(entry) {
  const { action, app, where, target, text, effect } = entry;
  if (onlyLooks.includes(action) || isPrivate(entry)) return null;
  if (action === "press_keys" && switches.test(text ?? "")) return null;
  const { role, state } = target ?? {};
  const all = [entry.window, target?.name, target?.near];
  const kept = (words) => {
    const around = all.filter((t) => t && t !== words).join(" ");
    return words && isSafe(words, around) ? words : undefined;
  };
  const [window, name, near] = all.map(kept);
  const box = boxOf(target);
  // Without its name nobody can say what a box is for.
  const isAsked =
    action === "fill"
      ? text == null || !name || isDoubtful(text, box)
      : text != null && isDoubtful(text);
  const { path: names, ...others } = entry.input ?? {};
  const path = entry.path ?? names; // the second is in a step of Isaac's own
  const input = inputOf(others);
  const site = !leaving.includes(action) && siteOf(entry.site ?? entry.page);
  const [says, there, gone] = [entry.says, entry.after, entry.gone].map(kept);
  return {
    ...(says && { says }),
    isAsked,
    app,
    window: window ?? "",
    ...(site && { site }),
    ...(where === "browser" && { where }),
    ...(target && {
      target: {
        role,
        ...(name && { name }),
        ...(near && { near }),
        ...(state && { state }),
      },
    }),
    action,
    ...(text != null && !isAsked && { text }),
    ...(path && path.every((item) => isSafe(item)) && { path }),
    ...(input && { input }),
    ...(effect && { effect }),
    ...(there ? { expect: { there } } : gone ? { expect: { gone } } : {}),
  };
}

const isIn = (a, b) =>
  a?.app === b.app && a.site === b.site && sameWords(a.window, b.window);
/** Two things without a name and without a neighbour may be two things. */
const isSameThing = (a, b) =>
  !!(a.target?.name || a.target?.near) &&
  a.target.role === b.target?.role &&
  sameWords(a.target.name, b.target?.name) &&
  sameWords(a.target.near, b.target?.near);

/** The code that a login asks for last. The user types it there. */
const isLoginCode = ({ action, text, target }) =>
  action === "fill" &&
  isCodeWord(boxOf(target)) &&
  (text == null || digits.test(text));

/**
 * What follows on “sign in”. Only a login has a button called like one. Then the
 * box right before the password was its user name. Everything else may be a form
 * with a password in it, such as “Create user”, and stays (REC-3).
 */
function afterLogin(list, entry, raw) {
  const login = list.at(-1);
  const before = list.slice(0, -1);
  const isHere = isIn(login, entry);
  if (isHere && isLoginCode(raw)) return list;
  const { action, target, text } = entry;
  const isButton =
    isHere &&
    pressing.includes(action) &&
    target?.role === "button" &&
    loginButton.test(target.name ?? "");
  const isEnter =
    isHere && action === "press_keys" && /^(?:enter|return)$/i.test(text ?? "");
  const user = before.at(-1);
  const hasUser = isButton && user?.action === "fill" && isIn(user, login);
  return [
    ...(hasUser ? before.slice(0, -1) : before),
    { ...login, isOpen: false },
    ...(isButton || isEnter ? [] : [entry]),
  ];
}

/** Adds one thing to the list. Two events of one thing become one step. */
function join(list, entry, raw) {
  const last = list.at(-1);
  const isUnseen = (s) =>
    s?.action === byHand || (s?.action === "press_keys" && s.text == null);
  const isMore = isUnseen(entry) && last?.action === entry.action;
  if (isMore && isUnseen(last) && isIn(last, entry)) return list;
  if (isLogin(raw)) {
    if (last?.action === signIn && isIn(last, entry)) return list;
    const { app, window, site, where } = entry;
    const step = {
      app,
      window,
      ...(site && { site }),
      ...(where && { where }),
      action: signIn,
    };
    return [...list, { ...step, isOpen: true }];
  }
  if (last?.isOpen) return afterLogin(list, entry, raw);
  const isBefore =
    last &&
    entry.action === "fill" &&
    isIn(last, entry) &&
    isSameThing(last, entry) &&
    [...pressing, "fill"].includes(last.action);
  return isBefore ? [...list.slice(0, -1), entry] : [...list, entry];
}

/** Every step begins in the right app. */
function withApps(list) {
  let front = null;
  return list.flatMap((step) => {
    const { app, action, where } = step;
    const isThere = app === front;
    front = app;
    const itself = action === "open_app" ? [] : [step];
    if (isThere || where) return itself;
    const opening = { app, window: "", action: "open_app", input: { app } };
    return [opening, ...itself];
  });
}

/**
 * toSteps(entries, tr) -> { steps, inputs } of a Recording. An entry is a Watched,
 * or a step that Isaac did itself, with `where`, `effect`, `gone` and `says`, its
 * words for something that only it knows.
 */
function toSteps(entries, tr = english) {
  const list = entries.reduce((all, raw) => {
    const entry = cleaned(raw);
    return entry ? join(all, entry, raw) : all;
  }, []);
  const inputs = [];
  const steps = withApps(list).map((entry, i) => {
    const { says, isAsked, isOpen, ...step } = entry;
    if (isAsked) {
      const id = `i${inputs.length + 1}`;
      const label = step.target?.name ?? step.target?.near ?? tr("Text");
      const isTaken = inputs.some((one) => sameWords(one.label, label));
      inputs.push({ id, label: isTaken ? `${label} ${id.slice(1)}` : label });
      step.inputId = id;
    }
    const label = says && !tells(step) ? says : sayStep(step, tr, inputs);
    return { id: String(i + 1), label, ...step };
  });
  return { steps, inputs };
}

module.exports = {
  byHand,
  goalOf,
  holdsKey,
  isDoubtful,
  sayStep,
  signIn,
  tells,
  toSteps,
};
