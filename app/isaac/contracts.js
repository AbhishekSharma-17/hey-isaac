// The messages between Isaac's parts, and a check for each one.
// This file changes only through the coordinator, because every part relies on it.
// docs/ARCHITECTURE.md explains the messages. Times are like Date.now(), in milliseconds.
//
// A message may hold only the fields listed here. So a misspelled or a new field
// is noticed in the first test and not in a place where it means "allowed".

const fail = (at, wanted) => {
  throw Object.assign(TypeError(`${at} must be ${wanted}`), {
    code: "contract",
  });
};
const some = (wanted, fits) => (value, at) => {
  if (!fits(value)) fail(at, wanted);
};
const text = some("text", (v) => typeof v === "string");
const words = some(
  "text that isn’t empty",
  (v) => typeof v === "string" && v.trim() !== "",
);
const number = some("a number", Number.isFinite);
const count = some(
  "a whole number from 0",
  (v) => Number.isSafeInteger(v) && v >= 0,
);
const flag = some("true or false", (v) => typeof v === "boolean");
const picture = some(
  "a picture",
  (v) => v instanceof Uint8Array && v.length > 0,
);
const one = (...values) =>
  some(values.map((v) => JSON.stringify(v)).join(" or "), (v) =>
    values.includes(v),
  );
// Left out, or null.
const maybe = (type) =>
  Object.assign((value, at) => value == null || type(value, at), {
    optional: true,
  });
const list =
  (type, most = Infinity) =>
  (value, at) => {
    if (!Array.isArray(value)) fail(at, "a list");
    if (value.length > most) fail(at, `at most ${most} long`);
    value.forEach((v, i) => type(v, `${at}[${i}]`));
  };
const isObject = (v) => v !== null && typeof v === "object";
const shape = (fields) => (value, at) => {
  if (!isObject(value) || Array.isArray(value)) fail(at, "an object");
  for (const key of Object.keys(value))
    if (!Object.hasOwn(fields, key)) fail(`${at}.${key}`, "left out");
  for (const [key, type] of Object.entries(fields)) {
    if (Object.hasOwn(value, key)) type(value[key], `${at}.${key}`);
    else if (!type.optional) fail(`${at}.${key}`, "there");
  }
};
// Exactly one of several kinds, told apart by a field that only that kind has.
const either = (kinds) => (value, at) => {
  const names = Object.keys(kinds);
  const found = names.filter((name) => isObject(value) && name in value);
  if (found.length !== 1) fail(at, `one with ${names.join(" or ")}`);
  kinds[found[0]](value, at);
};
const also = (type, rule, wanted) => (value, at) => {
  type(value, at);
  if (!rule(value)) fail(at, wanted);
};

// Something a step found, for "send it to them".
const named = shape({ kind: words, id: words, label: words });
const areNamed = (found) => {
  list(named)(found, "Result.data.results");
  return true;
};

const effects = [
  "none",
  "pay",
  "delete",
  "send",
  "move",
  "run",
  "accept",
  "record",
  "share",
];
const origin = one("user", "memory", "model", "screen", "output", "tool");
const taskStates = [
  "queued",
  "running",
  "waiting",
  "paused",
  "done",
  "failed",
  "stopped",
];
const role = one("decide", "fast", "deep", "speech");
const area = { x: number, y: number, w: number, h: number };
const usage = shape({
  connection: words,
  model: words,
  role,
  taskId: maybe(words),
  playbookId: maybe(words),
  newIn: count,
  cacheRead: count,
  cacheWrite: count,
  out: count,
  audioSec: maybe(number),
  chargedUsd: maybe(number), // left out when the service didn't say
});
const target = {
  ref: maybe(count), // the number in the View's list
  words: maybe(text), // exactly as on the screen
  // The centre, in pixels of the View's picture. Brains converts what its model
  // answered, and Eyes turns pixels into points on the screen.
  x: maybe(number),
  y: maybe(number),
  x2: maybe(number), // the end of a drag, a line or an area
  y2: maybe(number),
};
// Both halves of a position or neither.
const whole = (v) =>
  (v.x == null) === (v.y == null) && (v.x2 == null) === (v.y2 == null);
const aims = (v) =>
  v.ref != null || v.words != null || v.x != null || v.points != null;
const step = also(
  shape({
    action: words, // the name of an ActionSpec
    ...target,
    points: maybe(list(shape({ x: number, y: number }))), // the line of “draw”
    text: maybe(text),
    input: maybe(some("an object", isObject)), // what this action needs beyond that
    // What the model says. It can add a question, never remove one. "unclear" comes
    // only from a recording: nobody knows what this step does
    effect: one(...effects, "unclear"),
    expect: maybe(text),
  }),
  whole,
  "a step with whole positions",
);
const mark = also(
  shape({
    tool: one(
      "point",
      "box",
      "circle",
      "underline",
      "highlight",
      "arrow",
      "step",
      "write",
      "freehand",
      "clear",
    ),
    ...target,
    points: maybe(list(shape({ x: number, y: number }), 500)), // freehand, in the same pixels
    corner: maybe(one("top left", "top right", "bottom left", "bottom right")), // a note where the user asked for it
    label: maybe(text),
    n: maybe(count),
  }),
  whole,
  "a mark with whole positions",
);
const planStep = shape({
  id: words,
  needs: list(words),
  goal: words,
  text: maybe(text),
  expect: text,
  who: one("decide", "you"), // "you" = the model that made the plan
  approval: flag,
});
const checkState = one("todo", "doing", "done", "failed", "skipped");
const mic = shape({
  on: flag,
  reason: maybe(
    one("user", "locked", "other_app", "no_permission", "no_speech", "error"),
  ),
});
// Only what a person would call it. Never a position (REC-2).
const recordTarget = shape({
  role: words,
  name: maybe(text), // left out or "" if it has none. Then the AI does this step
  near: maybe(words), // the words that tell two with the same name apart, or that help without one
  state: maybe(one("on", "off", "mixed")), // of a box to tick, before the click
});
const control = shape({
  ref: count,
  role: words,
  name: text,
  filled: maybe(flag), // text boxes only. What is in them is never here
  near: maybe(text),
  state: maybe(
    shape({
      disabled: maybe(flag),
      focused: maybe(flag),
      selected: maybe(flag),
      open: maybe(flag),
      value: maybe(text), // "on", "off", "mixed" or a number. Never typed text
    }),
  ),
  ...area, // in the picture's own pixels
});

const loginResult = one(
  "filled",
  "declined",
  "locked",
  "no_match",
  "wrong_site",
  "needs_user",
);
const question = {
  // What “always” would cover, if the gate offers it (hands/lasting.js)
  always: maybe(
    shape({ kinds: list(words), app: words, name: words, site: maybe(words) }),
  ),
  taskId: maybe(words), // left out for a caller's first request or a setting
  kind: one(
    "pay",
    "delete",
    "record",
    "share",
    "accept",
    "unclear", // nobody can tell what this step does
    "run",
    "command",
    "admin",
    "code_ask", // Claude Code asks for a permission
    "address",
    "share_pictures",
    "over_limit",
    "send",
    "move",
    "start_waiting",
    "password",
    "download",
    "caller",
    "hand_over",
  ),
  app: text,
  target: text,
  content: text, // everything that will go out, never shortened
  receipt: list(shape({ label: words, value: text })), // read from the screen or the system, not from a model
  offers: maybe(list(one("today", "always"))), // longer answers that make sense here
  picks: maybe(list(words)), // instead of one “Allow”: the user clicks one of these
  voice: maybe(flag), // of a login: only true lets a spoken yes count
};

const messages = {
  // Ear and Calls -> Tasks
  SpeechStarted: shape({ utteranceId: words, at: number }),
  // open: somebody is still speaking, so the words are there to be shown and not to be used
  Partial: shape({
    utteranceId: words,
    text,
    at: number,
    open: maybe(flag),
  }),
  Final: also(
    shape({
      utteranceId: words,
      text: words,
      startedAt: number,
      endedAt: number,
      source: one("spoken", "typed"),
      pasted: maybe(flag), // part of it was pasted, so it may be somebody else's words
      language: maybe(words),
      playing: maybe(flag), // did the computer play sound meanwhile? null: nobody knows
      named: maybe(flag), // it began with “Hey Isaac”, which is no longer in the text
    }),
    (v) => v.endedAt >= v.startedAt,
    "a message that ends after it starts",
  ),
  NoWords: shape({ utteranceId: words, ms: number }), // how long it was. A very short one may have been "wait"
  Call: also(
    shape({
      action: one(
        "open",
        "mic",
        "talk",
        "pause",
        "stop",
        "new_task",
        "playbook",
      ),
      phase: one("down", "up", "once"),
      source: one("key", "wake", "button"),
      playbookId: maybe(words),
    }),
    (v) => (v.action === "playbook") === (v.playbookId != null),
    "a call with a playbookId only for a playbook",
  ),
  UserTookOver: shape({ app: words, at: number }),
  MicState: mic,

  // Tasks
  Task: shape({
    id: words,
    epoch: count, // goes up with every stop, correction and replacement
    request: words,
    pasted: maybe(flag), // the request or a correction holds pasted words
    corrections: list(words),
    state: one(...taskStates),
    reason: maybe(one("screen", "result", "answer", "approval")),
    lock: one("none", "app", "screen"),
    playbookId: maybe(words),
    needs: list(words), // tasks whose results this one uses
    results: list(named), // "person 1, Priya". Details stay with the part that found it
    answer: maybe(text), // what it said at its end
    newest: maybe(words), // what the user said last about it
    // Without a checklist: the parts of the work in the model's words, or what was done
    list: maybe(list(shape({ label: words, status: checkState }))),
    from: one("you", "tool"),
    caller: maybe(words),
    steps: list(
      shape({
        id: words,
        label: words,
        needs: list(words),
        status: checkState,
        irreversible: flag,
      }),
    ),
  }),
  // A request from hey-isaac or Claude Code. Never counts as the user's own words
  ToolRequest: shape({ text: words, caller: words }),
  Sorted: shape({
    kind: one(
      "correct",
      "add",
      "queue",
      "first",
      "replace",
      "question",
      "not_for_me",
      "unsure",
    ),
    taskId: maybe(words),
    drops: flag, // the user clearly wants that task to end for good
    place: one("none", "browser", "screen"), // what a new job needs
    uses: maybe(words), // the task whose result a new job needs
    text,
  }),
  Doubt: shape({
    text: words,
    choices: list(one("save", "ignore")),
    own: maybe(flag), // Isaac's own question, not words of the user
  }),
  CrashNote: shape({
    request: words,
    playbookId: maybe(words),
    from: one("you", "tool"),
    caller: maybe(words),
    // A recording that was repeated. It is only named, and never goes on
    recording: maybe(shape({ name: words, done: count, steps: count })),
    ours: list(words), // corrections that Isaac wrote itself, not the user
    pasted: maybe(flag), // false: all of it is the user's own. Missing counts as pasted
    stepsDone: list(words),
    aboutTo: maybe(words),
    unsure: list(words), // steps that may have happened
    at: number,
  }),

  // Eyes
  View: shape({
    frameId: count, // goes up by one with every picture
    at: number,
    picture,
    width: count,
    height: count,
    area: shape(area), // the part of the desktop it shows, in screen points
    app: shape({ pid: count, name: text, id: text }),
    window: text,
    page: maybe(words), // the address, for a website
    where: one("screen", "browser"),
    controls: list(control),
    complete: flag, // false: the window has more controls than the list
    // For the screen, by their names. window: the title, if one can see it
    apps: maybe(list(shape({ name: words, window: maybe(text) }))), // the other open ones
    icons: maybe(list(words)), // programs with an icon at the right end of the menu bar
    own: maybe(shape({ title: text, page: maybe(words) })), // Isaac's own browser is open, but not in the picture
  }),
  Held: shape({
    // password: it may show one that was just filled in, so the task pauses
    held: one(
      "private",
      "unchecked",
      "mac_asks", // macOS asks something that only the user may answer
      "ask_app",
      "no_permission",
      "failed",
      "password",
    ),
    message: words,
  }),

  // Brains. Every answer repeats taskId, epoch and frameId
  // The end comes as a step: `done` with the answer in `text`, or `ask_user` with
  // the question. Tasks handles both, they never reach the gate.
  Reply: also(
    shape({
      taskId: words,
      epoch: count,
      frameId: maybe(count),
      steps: maybe(list(step, 8)),
      plan: maybe(list(planStep)),
      text: maybe(text),
      note: maybe(text), // for the model's own memory, never shown
      todo: maybe(list(words, 8)), // the parts of the work, for the card. Only when they are new
      part: maybe(words), // the part of its plan or of that list that the steps are for. The ones before are done
      marks: maybe(list(mark, 6)),
      handOver: maybe(one("unsure", "failed", "bigger", "smaller")),
      usage,
    }),
    (v) =>
      !(v.steps?.length && v.marks?.length) &&
      (v.frameId != null ||
        ![...(v.steps ?? []), ...(v.marks ?? [])].some(aims)),
    "a reply that either acts or draws, and names its picture if it aims at something",
  ),
  // Questions with fixed answers, for the decision model or for Fast
  DecideQuestion: also(
    shape({
      name: words,
      kind: one("yesno", "choice"),
      ask: words,
      options: maybe(list(shape({ id: words, meaning: text }))),
    }),
    (v) => (v.kind === "choice") === (v.options != null),
    "a question with options only for a choice",
  ),
  Evidence: shape({ text, picture: maybe(picture) }),
  Decided: either({
    answers: shape({
      answers: list(
        shape({
          name: words,
          value: some(
            "text, or true or false",
            (v) => typeof v === "string" || typeof v === "boolean",
          ),
          confidence: maybe(number), // null: the model can't say
        }),
      ),
      usage,
    }),
    failed: shape({ failed: words }),
  }),
  PlanStep: planStep,
  Step: step,
  Mark: mark,
  Usage: usage,
  ConnectionTest: shape({
    result: one(
      "ready",
      "names_only",
      "slow",
      "cannot",
      "bad_key",
      "no_model",
      "limit",
      "offline",
    ),
    message: words,
  }),

  // Finder
  Place: shape({ ...area, frameId: count }), // in screen points
  Found: either({
    place: shape({
      place: shape({ ...area, frameId: count }),
      to: maybe(shape({ ...area, frameId: count })), // where a drag or an arrow ends
      by: one("element", "words", "pixels"),
      ref: maybe(words), // the computer's own handle, for `press` and `setText`
      name: maybe(text),
      pid: maybe(count), // of the Dock, if it lies there and not in the window
      loose: maybe(flag), // only for "show": draw it as "around here"
    }),
    none: shape({
      none: one("gone", "several", "disagree", "unsure", "offscreen"),
      ref: maybe(words), // for "offscreen": scroll there, look again, find it again
      matches: maybe(count),
    }),
  }),

  // Gate and Hands
  ActionSpec: shape({
    name: words,
    description: words, // for the models
    version: count,
    input: some("an object", isObject),
    risk: one(0, 1, 2, "ask"),
    lock: one("none", "app", "screen"),
    undo: flag,
  }),
  Perform: also(
    shape({
      taskId: words,
      epoch: count,
      frameId: maybe(count), // the picture the step was decided on
      where: maybe(one("screen", "browser")), // the screen if left out
      step,
      origin, // where the words and addresses in the step came from
    }),
    (v) => v.frameId != null || !aims(v.step),
    "a step that names its picture if it aims at something",
  ),
  Result: also(
    shape({
      // unsure: it may have happened, so never again
      // running: a long command goes on beside. `ended` of commands brings its end
      status: one("done", "running", "refused", "failed", "unsure"),
      via: maybe(one("system", "command", "accessibility", "input", "browser")),
      data: maybe(
        some(
          "an object whose results have a kind, an id and a label",
          (v) => isObject(v) && (v.results == null || areNamed(v.results)),
        ),
      ),
      from: maybe(one("screen", "output")), // where the words in `data` come from
      message: text,
      code: maybe(words), // why it wasn't done, for the log
      ms: number,
      undoId: maybe(words),
    }),
    (v) => v.status === "done" || v.message !== "",
    "a result that says what went wrong",
  ),
  // A part asks the gate for a question. The gate alone decides how it may be answered
  Question: shape(question),
  Ask: shape({
    ...question,
    askId: words,
    answers: one("click", "click_or_voice", "touch_id", "click_then_system"),
    sayWord: maybe(words),
    shownAt: number,
    expiresAt: number,
  }),
  Answer: also(
    shape({
      askId: words,
      answer: one("yes", "no"),
      lasts: maybe(one("once", "today", "always")), // once if left out
      pick: maybe(count), // which of the question's picks, from 0
      by: one("click", "voice", "typed", "touch_id", "setting", "nobody"), // nobody: the time ran out
      aside: maybe(flag), // another question took its place, so nobody chose
      heard: maybe(text), // the words. Only the gate's own check of them counts
      startedAt: number,
      endedAt: number,
    }),
    (v) => v.answer === "no" || v.by !== "nobody",
    "a no if nobody answered",
  ),

  // Command tool
  Command: shape({
    program: words,
    args: list(text),
    folder: words,
    why: text,
    line: maybe(words), // several commands joined. Always asks
  }),
  Judged: shape({
    // allowed: it changes something, and the user always allows it in this folder
    kind: one("reads", "allowed", "changes", "admin", "refuse", "unknown"),
    says: words,
    remember: flag, // "always allow in this folder" may be offered
    folder: maybe(words), // admin: where it really runs, with every link followed
  }),
  Tool: shape({
    name: words,
    path: words,
    version: maybe(text),
    signedIn: maybe(flag), // null: can't tell
  }),
  CommandProgress: shape({ taskId: words, text }),

  // hey-isaac and Claude Code -> Isaac. From the system, never from the caller
  Caller: shape({
    app: words,
    path: words,
    signedBy: maybe(words),
    pid: count,
    startedAt: number, // a pid is used again after its program ended
    parents: list(shape({ pid: count, path: words, startedAt: number })),
    runner: flag,
  }),
  Outside: also(
    shape({
      taskId: maybe(words), // left out if it was refused before it became a task
      // Fixed words only, because this goes out without a question
      state: one(...taskStates, "waiting_for_person", "refused"),
      reason: maybe(one("another question is open")), // only with "refused"
      failedStep: maybe(count), // its number. Its words need a click
      result: maybe(text), // only after the person clicked
    }),
    (v) => v.state === "refused" || v.taskId != null,
    "an answer that names its task",
  ),

  // Recordings
  Recording: shape({
    id: words,
    playbookId: words,
    name: words,
    purpose: text,
    inputs: list(shape({ id: words, label: words })), // what each run asks for
    // In every text here {i1} stands for the words of the input i1
    steps: list(
      shape({
        id: words,
        label: words,
        app: words,
        window: text,
        site: maybe(words), // scheme and host. It is only done on this website
        where: maybe(one("browser")), // Isaac's own browser
        target: maybe(recordTarget), // left out for keys, menus and for signing in
        action: words, // the name of an ActionSpec, or "sign_in" or "by_hand" for the user's part
        text: maybe(text), // words or keys that are the same every time
        path: maybe(list(words)), // the names of a menu, one by one
        input: maybe(some("an object", isObject)), // as in a Step
        inputId: maybe(words), // or the input that is asked for
        // What it was the first time. The gate still asks. Left out: nobody knows,
        // so the gate asks about everything that it doesn't know as harmless
        effect: maybe(one(...effects)),
        // What tells that it worked: a window or a name that is there now, or gone
        expect: maybe(
          either({
            there: shape({ there: words }),
            gone: shape({ gone: words }),
          }),
        ),
      }),
    ),
  }),
  Watched: shape({
    at: number,
    app: words,
    window: text,
    page: maybe(words), // the address, for a website
    site: maybe(words), // only scheme and host, never path or query
    target: maybe(recordTarget), // left out if nobody knows what it was
    // press, click (nothing with a name was there), double_click, right_click, drag
    // (only where it began), fill, press_keys, choose_menu, open_app, sign_in or
    // by_hand (it may have held a password, so nothing else is said about it)
    action: words,
    text: maybe(text), // left out if it is doubtful, too long or in a terminal
    path: maybe(list(words)), // ["File", "Export…"], because a name can contain " > "
    after: maybe(words), // the new window title, or the first new name
  }),

  // Logins. No message holds a password
  Login: shape({
    id: words,
    label: words,
    protected: flag,
    voice: flag, // a spoken yes is enough for it
  }),
  LoginResult: loginResult,
  // says: for the user only, never for a model
  LoginEnd: shape({
    result: loginResult,
    label: maybe(words),
    says: maybe(words),
    why: maybe(words), // a code, for the log and the model
  }),
  // says: what to tell the user if it isn't saved
  LoginSaved: shape({ saved: flag, says: maybe(words) }),
  LoginState: shape({
    place: maybe(one("own", "keychain")), // null: not set up yet
    locked: flag,
    ways: list(one("chip", "password")),
    broken: maybe(
      one("chip_gone", "file_refused", "entry_changed", "keychain_locked"),
    ),
    keychain: one("works", "ends_soon", "ended", "never"),
    endsAt: maybe(number),
  }),

  // Memory and playbooks
  Fact: shape({ id: words, text: words, savedAt: number }),
  Playbook: shape({
    id: words, // "general" for everyday use
    name: words,
    instructions: text,
    facts: list(shape({ id: words, text: words, savedAt: number })),
    usesGeneral: flag,
    models: maybe(some("an object", isObject)),
    apps: maybe(list(words)), // left out: every app
    recordings: list(words),
  }),
  FactDraft: either({
    draft: shape({ draft: words, scope: words, warning: maybe(words) }),
    refused: shape({ refused: words }), // why this can't be remembered
  }),

  // Show
  AppState: shape({
    look: one(
      "ready",
      "listening",
      "thinking",
      "working",
      "paused",
      "asking",
      "error",
    ),
    text,
    mic,
    waiting: count,
  }),
  SpeechModel: shape({
    id: words,
    name: words,
    sizeMb: count,
    memoryMb: count,
    languages: list(words),
    good: maybe(text),
    state: one("none", "loading", "ready"),
    available: maybe(flag), // false: shown in the list, but can't be chosen yet
    percent: maybe(number),
  }),
  Totals: shape({ usd: number, unknown: count, planCalls: count }),
};

/** Returns the message, or throws with the exact field that is wrong. */
function check(name, value) {
  if (!Object.hasOwn(messages, name)) throw Error("Unknown message: " + name);
  messages[name](value, name);
  return value;
}

module.exports = {
  check,
  effects,
  names: Object.keys(messages),
};
