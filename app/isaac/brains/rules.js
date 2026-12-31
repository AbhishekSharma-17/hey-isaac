// Requests that need no AI: words with one clear meaning become a step at once.
const {
  quickCommand,
  withoutTrailingPunctuation,
} = require("../ear/languages");
const { shortcut } = require("./shortcuts");
const { tidy } = require("../tidy");
const { windowsApps } = require("../../windows-apps");
const {
  appName,
  chordOnly,
  folders,
  normalizeShortcut,
  programs,
} = require("../hands/names");
const { chordMeans, parseChord } = require("../hands/keys");

// Whisper can write the greeting as a sentence, such as “Hey Isaac. Scroll down.”
function withoutCommandPrefix(input) {
  return input
    .replace(/^(?:hey,?\s+)?i(?:saac|ssac|saak|zaak|zak)[,.!]?\s+/i, "")
    .replace(/^(?:please,?\s+)?(?:can|could)\s+you\s+/i, "")
    .replace(/^please,?\s+/i, "");
}
function spoken(input) {
  const text = withoutTrailingPunctuation(input.trim().toLowerCase())
    .trim()
    .replace(/\s+/g, " ");
  return withoutCommandPrefix(text).replace(/,? please$/, "");
}
function cleanTranscript(input, language) {
  const line = input.trim();
  // A literal period can be the key in an otherwise complete shortcut.
  if (/[+\s]\.$/.test(line)) {
    const step = local(line, language);
    if (step?.action === "press" && step.text.endsWith(".")) return line;
  }
  const cleaned = line.replace(/[.!?。]+$/u, "").trimEnd();
  return cleaned;
}
const chineseCommands = (language = "auto") =>
  ["auto", "zh", "zh-Hans", "zh-Hant"].includes(language);
const arrows = { 左: "left", 右: "right", 上: "up", 下: "down" };

const sound = "(?:the |my )?(?:volume|sound|audio)";
const louder = "(?:raise|increase|turn up)";
const quieter = "(?:lower|reduce|decrease|turn down)";
const some = "(?: a (?:little|bit|little bit))?";
const loud = [
  [`${louder} ${sound}${some}|(?:turn )?${sound} up${some}`, "up"],
  [`${quieter} ${sound}${some}|(?:turn )?${sound} down${some}`, "down"],
  [`mute(?: ${sound})?`, "mute"],
  [`unmute(?: ${sound})?`, "unmute"],
].map(([words, change]) => [RegExp(`^(?:${words})$`), change]);
const level = RegExp(
  `^(?:(?:set|turn|put) )?${sound} (?:to |at )?(\\d{1,3})(?: ?%| percent)?$`,
);
/** { change } or { level } for a sentence that is only about the volume. */
function loudness(text) {
  const change = loud.find(([words]) => words.test(text))?.[1];
  if (change) return { change };
  const to = Number(level.exec(text)?.[1] ?? NaN);
  return to <= 100 ? { level: to } : null;
}

/** “Scroll down a little. Scroll down.” in one breath is one longer scroll, or null. */
function again(input, language, platform) {
  const parts = input.split(/[.!?,]\s+(?:and )?/).filter((part) => part.trim());
  if (parts.length < 2 || !parts.every((part) => /scroll/i.test(part)))
    return null;
  const steps = parts.map((part) => local(part, language, platform));
  const isOne = steps.every(
    (step) =>
      step?.action === "scroll" &&
      step.dy &&
      Math.sign(step.dy) === Math.sign(steps[0].dy),
  );
  const dy = isOne && steps.reduce((sum, step) => sum + step.dy, 0);
  return isOne ? { ...steps[0], dy } : null;
}

function local(input, language, platform = process.platform) {
  const longer = again(input, language, platform);
  if (longer) return longer;
  const typed = /^type ([\s\S]+)$/i.exec(input.trimStart());
  if (typed && typed[1].trim()) return { action: "type", text: typed[1] };
  const label = /^label ([\s\S]+)$/i.exec(input.trim());
  if (label) return { action: "label", text: label[1], x: 500, y: 400 };
  if (chineseCommands(language)) {
    if (
      /^(?:打开|打開|开启|開啟) *(?:Google +)?Chrome[。！.!]?$/i.test(
        input.trim(),
      )
    )
      return { action: "open", text: "chrome" };
    const arrow = /^按下?向([左右上下])[键鍵][。！.!]?$/.exec(input.trim());
    if (arrow) return { action: "press", text: arrows[arrow[1]] };
  }
  const text = spoken(input);
  // "Open up Safari", "open the calculator app" and "open my pictures folder".
  const open =
    /^open (?:up )?(?:(?:my|the) )?([a-z ]+?)(?: (app|folder))?$/.exec(text);
  if (open) {
    const name = appName(open[1]);
    const kind = open[2];
    if (
      (kind !== "app" && folders.includes(name)) ||
      (kind !== "folder" &&
        (Object.hasOwn(programs, name) ||
          (platform === "win32" && windowsApps.includes(name))))
    )
      return { action: "open", text: name };
  }
  // “Close Safari” is the app. “Close the window” isn't.
  const quit = /^(?:close|quit|exit) (?:the )?([a-z ]+?)(?: app)?$/.exec(text);
  if (quit && Object.hasOwn(programs, appName(quit[1])))
    return { action: "quit", text: appName(quit[1]) };
  const volume = loudness(text);
  if (volume) return { action: "volume", ...volume };
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact and accept key aliases.
  // Normalize and validate each candidate in order: the raw text, then
  // prefixes stripped with the literal period kept, then the spoken form.
  // An invalid candidate falls through, so negations and added actions that
  // merely contain "press ..." stay rejected.
  const key = /^press ([\s\S]+)$/i;
  const spaced = input.trim().replace(/\s+/g, " ");
  for (const candidate of [input.trim(), withoutCommandPrefix(spaced), text]) {
    const chord = key.exec(candidate);
    if (!chord) continue;
    // Speech often omits the plus signs. Only split leading modifiers,
    // leaving names like "page down" and the model's grammar intact.
    let press = normalizeShortcut(chord[1]);
    if (!press.includes("+") && press.includes(" ")) {
      const words = press.split(" ");
      const modifiers = [];
      while (modifiers.length < 4 && words.length > 1) {
        const key = normalizeShortcut(words[0]);
        if (!/^(primary|ctrl|alt|shift|meta)$/.test(key)) break;
        modifiers.push(key);
        words.shift();
      }
      press = [...modifiers, normalizeShortcut(words.join(" "))].join("+");
    }
    if (chordOnly.test(press)) return { action: "press", text: press };
  }
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  return quickCommand(input, language);
}

// Exact navigation commands can run locally after a short pause.
function navigation(step) {
  return (
    step?.action === "scroll" ||
    step?.action === "open" ||
    (step?.action === "press" &&
      /^(?:primary\+[0-9tfl=-]|ctrl\+(?:shift\+)?tab|pageup|pagedown|left|right|up|down)$/.test(
        step.text,
      ))
  );
}

const ends =
  /^(?:scroll|go)(?: all the way)?(?: (?:back )?(?:up|down))? to the (?:very )?(top|bottom|end)(?: of (?:the|this|my|that) [a-z]+)?$/;
const where =
  /(?: (?:button|link|tab|icon|option|checkbox))?(?: (?:on|in|of) (?:the|this|that) [a-z -]*(?:pop ?-?up|dialog|window|box|message|alert|page|screen))?$/;
// “Save this in the vault”, “for this website, save the credentials”.
const page = "(?:this|the|that) (?:web ?)?(?:site|page)";
const login =
  "(?:log ?in|sign ?in|passwords?|credentials|user ?name and password)(?: details)?";
const vault =
  "(?:the |my |your )?(?:vault|passwords|logins|password (?:vault|manager))";
const saves = new RegExp(
  `^(?:(?:for|on) ${page},? )?(?:save|store|add|put|remember)` +
    `(?: (?:this|these|that|the|my|it))?(?: ${login})?(?: (?:for|of|from) ${page})?` +
    `(?: (?:in|into|to) ${vault})?$`,
);
const aboutLogins = new RegExp(`\\b(?:${login}|vault|logins)\\b`);
/**
 * A sentence that means one thing if the screen or the computer has exactly that name:
 * { press: name } or { open: app } or { quit: app } or { save: true }, a login. Else a model should read it.
 * goesOn: “Open Notes and write …” can begin before a model has read the rest.
 */
function named(input) {
  const text = spoken(tidy(input));
  if (saves.test(text) && aboutLogins.test(text)) return { save: true };
  const begin =
    /^(?:open|launch|start)(?: up)?(?: the| my)? ([^,.]+?)(?:[,.] | and | then ).+$/.exec(
      text,
    );
  if (begin) return { open: begin[1], goesOn: true };
  const press =
    /^(?:click|press|tap|hit)(?: on)?(?: the| that| this)? (.+)$/.exec(text);
  const name = press?.[1].replace(where, "").trim();
  if (name) return { press: name };
  const app = /^(open|launch|start|close|quit)(?: up)?(?: the| my)? (.+)$/.exec(
    text,
  );
  if (!app) return null;
  return { [/^[cq]/.test(app[1]) ? "quit" : "open"]: app[2] };
}

const PIXELS = 40; // that browsers scroll for one line of the wheel

/**
 * The same step as one for the gate, or null if a model should do it: “type” and
 * “click” need to know where, folders have no name for the gate, and keys that
 * may start or change something need a look at the screen first.
 */
function forGate(step, input) {
  const more = { effect: "none" };
  // A key would only move the cursor in a chat.
  const [, end] = ends.exec(spoken(input)) ?? [];
  if (end) {
    const to = end === "top" ? "top" : "bottom";
    return { action: "scroll", input: { to }, ...more };
  }
  if (step?.action === "scroll") {
    const down = Math.sign(step.dy) * Math.ceil(Math.abs(step.dy) / PIXELS);
    const isOne = down && Math.abs(down) <= 100;
    return isOne ? { action: "scroll", input: { down }, ...more } : null;
  }
  if (step?.action === "press") {
    const chord = parseChord(step.text);
    const isHarmless = chord && chordMeans(chord) === "nothing";
    return isHarmless
      ? { action: "press_keys", text: step.text, ...more }
      : null;
  }
  if (step?.action === "volume") {
    const { action, ...how } = step;
    return { action, input: how, ...more };
  }
  if (!["open", "quit"].includes(step?.action)) return null;
  // “The browser” is the user's own, and only the computer knows which that is.
  const isMeant = step.text !== "browser" || /\bsafari\b/i.test(input);
  const [app] = (isMeant && programs[step.text]) || [];
  return app ? { action: `${step.action}_app`, input: { app }, ...more } : null;
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language) {
    const step = this.peek(input, language);
    this.reset();
    return step;
  }
  // The same answer, without using up the follow-up.
  peek(input, language = "auto") {
    const { previous } = this;
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      (/^(?:a little more|a bit more|scroll a little more)$/.test(
        spoken(input),
      ) ||
        (chineseCommands(language) &&
          /^(?:再滚动一点|再滾動一點|再捲動一點)[。！？.!?]?$/.test(
            input.trim(),
          )))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}

module.exports = {
  chineseCommands,
  cleanTranscript,
  spoken,
  withoutCommandPrefix,
  local,
  navigation,
  forGate,
  named,
  LocalCommands,
};
