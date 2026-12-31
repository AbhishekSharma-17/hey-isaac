// Every setting Isaac has: what it may be and how it starts. Anything else is
// refused, so that a mistake can't turn into a setting that means “allowed”.
const words = (most) => (v) =>
  typeof v === "string" && v.trim() !== "" && v.length <= most;
const flag = (v) => typeof v === "boolean";
const one =
  (...values) =>
  (v) =>
    values.includes(v);
const isPlain = (v) =>
  v !== null &&
  typeof v === "object" &&
  Object.getPrototypeOf(v) === Object.prototype;
/** An object whose names and values all fit. */
const table =
  (key, value, most = 1000) =>
  (v) =>
    isPlain(v) &&
    Object.keys(v).length <= most &&
    Object.entries(v).every(([k, x]) => key(k) && value(x));
const list = (fits, most) => (v) =>
  Array.isArray(v) &&
  v.length <= most &&
  v.every(fits) &&
  new Set(v).size === v.length;

const model = (v) =>
  isPlain(v) &&
  words(200)(v.connection) &&
  words(200)(v.model) &&
  one(undefined, "quick", "normal", "thorough")(v.thinking) &&
  (v.live === undefined || words(40)(v.live)) && // only for speech: it writes along
  Object.keys(v).every(one("connection", "model", "thinking", "live"));
const models = (...roles) => table(one(...roles), model);

const isShortcut = (v) =>
  isPlain(v) &&
  one(
    "open",
    "mic",
    "talk",
    "pause",
    "stop",
    "new_task",
    "playbook",
  )(v.action) &&
  words(100)(v.keys) &&
  (v.action === "playbook"
    ? /^p-[0-9a-f]{8}$/.test(v.playbookId)
    : v.playbookId === undefined) &&
  Object.keys(v).every(one("action", "keys", "playbookId"));

const isAlways = (v) =>
  isPlain(v) &&
  one(
    "delete",
    "accept",
    "run",
    "record",
    "share",
    "download",
    "address",
    "send",
    "move",
    "unclear",
  )(v.kind) &&
  words(300)(v.app) &&
  words(300)(v.name) &&
  (v.site === undefined || words(300)(v.site)) &&
  Object.keys(v).every(one("kind", "app", "name", "site"));

const settings = {
  // Read by Brains
  // “speech” is Ear’s, for a speech service on the internet.
  models: { fits: models("decide", "fast", "deep", "speech") },
  whenPlanIsUp: { fits: models("fast", "deep") },
  // Off: the model that works also reads every sentence itself. Read by Tasks too.
  decisions: { fits: flag, start: false },
  hurry: { fits: flag, start: true }, // the ChatGPT plan's faster lane
  monthlyLimit: {
    fits: (v) => v === null || (Number.isFinite(v) && v > 0 && v <= 10_000),
    start: null,
  },
  // Which ones passed the test on 150 screens. Filled at the join, not by the user.
  decisionModels: { fits: list(words(200), 50), start: [] },
  // Read by Eyes
  picturesOfApps: { fits: table(words(300), one("yes", "no")), start: {} },
  // Read by Ear, which also writes the shortcuts it has tried out
  shortcuts: {
    fits: list(isShortcut, 100),
    start: [{ action: "open", keys: "ctrl+alt+i" }],
  },
  language: {
    fits: (v) => typeof v === "string" && /^(?:auto|[a-z]{2,3})$/.test(v),
    start: "en",
  },
  speechModel: {
    fits: one("whisper-base", "nemotron-3.5-asr-0.6b"),
    start: "whisper-base",
  },
  // The person deleted Whisper base. It counts while the other model can hear.
  withoutWhisper: { fits: flag, start: false },
  // Read by Show (CAL-6). Without a value nobody has chosen yet, see main.js.
  whenOpened: { fits: one("listen", "type") },
  micSharedWith: { fits: list(words(100), 50), start: [] },
  // Read by Hands: how much Isaac asks before it acts (table.js)
  asks: { fits: one("matters", "all", "never"), start: "matters" },
  // What the user allowed for good in a question (hands/lasting.js, which also writes it)
  alwaysAllowed: { fits: list(isAlways, 200), start: [] },
  // Read by Hands: the Mac's own Shortcuts that the user ticked, and saved logins.
  macShortcuts: { fits: list(words(200), 500), start: [] },
  passwords: { fits: flag, start: false },
  // Read by Show, Commands and main.js
  size: { fits: one("light", "standard"), start: "standard" },
  theme: { fits: one("graphite", "blue", "ember"), start: "graphite" },
  mode: { fits: one("system", "light", "dark"), start: "system" },
  quiet: { fits: flag, start: false },
  cursor: {
    fits: one("orange", "blue", "green", "pink", "off"),
    start: "orange",
  },
  // Read by Tasks: where websites open. “isaac” is Isaac's own browser in its window.
  browser: { fits: one("ask", "own", "isaac", "hidden"), start: "ask" },
  commands: { fits: flag, start: false },
  outside: { fits: flag, start: false }, // requests from other programs
  keepRequests: { fits: flag, start: false },
  isSetUp: { fits: flag, start: false },
};

/** createChoices(files, tell) -> { get, set }. tell(key, value) after every change. */
function createChoices(files, tell) {
  const saved = new Map(Object.entries(files.read("settings", isPlain) ?? {}));
  const known = (key) => {
    if (!Object.hasOwn(settings, key))
      throw Error("Isaac doesn’t know this setting.");
    return settings[key];
  };
  return {
    /** A copy, so nobody changes a setting by accident. */
    get(key) {
      const { fits, start } = known(key);
      const value = saved.get(key);
      return structuredClone(
        value !== undefined && fits(value) ? value : start,
      );
    },
    set(key, value) {
      try {
        if (!known(key).fits(value))
          return { error: "This value doesn’t fit this setting." };
        const mine = structuredClone(value);
        // What a newer Isaac may have saved stays in the file.
        files.write("settings", { ...Object.fromEntries(saved), [key]: mine });
        saved.set(key, mine);
      } catch (error) {
        return { error: plain(error) };
      }
      tell(key, structuredClone(value));
      return { ok: true };
    },
  };
}

/** Our own sentences as they are. What the system says holds paths and codes. */
const plain = (error) =>
  error.constructor === Error && !error.syscall
    ? error.message
    : "Isaac couldn’t save this. Check that your disk isn’t full, and try again.";

module.exports = { createChoices, models, plain, settings };
