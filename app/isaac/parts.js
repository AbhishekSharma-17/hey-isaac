// What each part offers to the others, and nothing else. A real part and its
// pretend twin in test/isaac/pretend must both fit this list, and both are
// handed out through part(), which checks every message on its way.
//
// takes and gives name messages from contracts.js: "Task", "Task[]" for a list,
// "Task?" if it can be null, "View|Held" if it can be either.
// Every function answers with a promise, except those marked `now`.
// events: what the listeners of on(name, listener) get.
// streams: what the functions in the last argument get while it works.
const { check } = require("./contracts");

const now = true;

const parts = {
  ear: {
    on: {
      now,
      events: {
        SpeechStarted: ["SpeechStarted"],
        Partial: ["Partial"],
        Final: ["Final"], // spoken and typed
        NoWords: ["NoWords"],
        Call: ["Call"],
        UserTookOver: ["UserTookOver"],
        MicState: ["MicState"],
      },
    },
    mic: { gives: "MicState" }, // mic(true | false)
    models: { gives: "SpeechModel[]" },
    download: {},
    cancel: {},
    remove: {},
    test: {}, // { seconds, verdict }
    close: { now }, // ends Nemotron's own process
    testService: {}, // testService({ connection, model }) sends it one second of sound -> { seconds }
    record: {}, // record(action, keys, playbookId?): "press it now" -> { keys, received, needsPermission? }. Saved only if received
  },
  tasks: {
    offer: { takes: ["Final"] }, // "handled" or "pass". "pass": nobody claimed it, show it and do nothing
    submit: { takes: ["ToolRequest"], gives: "Task" }, // from another program: always at the end of the queue
    // start(text, playbookId, ready?): a new task in this playbook, behind an unfinished
    // one. ready: from recordings.ready()
    start: { gives: "Task" },
    control: { now }, // control(text) -> "stop" | "pause" | "resume" | "mic_off" | "near_stop" | null, without a network
    pause: {}, // pause(source, taskId?, why?): without taskId everything that runs
    resume: {}, // resume(change?)
    stop: {}, // stop(source, taskId?): without taskId the current task
    edit: {}, // edit(taskId, { add: text } | { remove: stepId } | { change: text | { id, text } })
    list: { now, gives: "Task[]" },
    trail: { now }, // trail(taskId) -> what was done by name, for recordings, or null
    on: {
      now,
      events: {
        stop: [], // the user stopped everything, also if no task runs
        change: ["Task[]"],
      },
    },
    take: {}, // take(taskId) -> release, given up only at a safe point. One app counts as the whole screen
    // mayAct({ taskId, epoch, frameId? }) -> true or false, asked right before every step.
    // At once, so that nothing can happen between the answer and the step.
    mayAct: { now, gives: "boolean" },
  },
  eyes: {
    capture: { gives: "View|Held" }, // capture({ where?, mayAsk? }). The only way to see
    latest: { now, gives: "View?" }, // latest(where?)
    text: {}, // text(ref?, where?) -> what a window or a text box says, for a step that needs it. Never a password box
    titles: {}, // titles("tabs" | "menu" | "icon", pid, [title]) -> { titles } that a model may read, or a Held
    permission: {}, // permission(appId) -> "yes" | "no" | "ask"
    find: { gives: "Found" }, // find(target, frameId, "act" | "show", where?)
    macAsks: {}, // macAsks() -> what to tell the user while macOS asks something, or null
    same: {}, // same(frameId, [area]) -> [boolean]: does each of these places still look as in that picture? For marks
  },
  brains: {
    // decide(questions, evidence, { signal, timeoutMs, taskId?, playbookId? })
    decide: { takes: ["DecideQuestion[]", "Evidence"], gives: "Decided" },
    ready: {}, // ready(): somebody begins to speak, so a question will come soon
    // think("fast" | "deep", input, { signal, onText, onStep, onMark, ahead })
    // ahead: the words may change, so at the monthly limit it fails and asks nobody
    think: { gives: "Reply", streams: { onStep: "Step", onMark: "Mark" } },
    // write({ system, text, playbookId? }, { signal }) -> the Deep model's words, for text about text
    write: {},
    writer: {}, // writer(playbookId?) -> { service, model } that write() asks, or null
    connections: {}, // [{ id, name, ready, address?, speechOnly? }], never with a key. address: of the user's own servers
    // connect({ id?, name, address?, key?, anyway? }). Keys go in and never come out.
    // A key that takes the place of another is tried first. If that fails, the old
    // one stays, unless anyway is true.
    connect: {},
    disconnect: {}, // disconnect(connectionId) deletes its key
    signIn: {}, // signIn(): Continue with ChatGPT, in the user's browser
    signOut: {},
    test: { gives: "ConnectionTest" }, // test(connectionId, model, role)
    uses: {}, // uses() -> { decide?, fast?, deep? }: the { connection, model } that has each role now, also if nobody chose it
    models: {}, // models(connectionId) -> [{ id, name, sees, marks }]
    // sound(connectionId, { path, form, model, audioSec }, { signal }) -> the service's JSON.
    // path: "/speech-to-text" for ElevenLabs, else "/audio/transcriptions". form: a FormData
    sound: {},
    // listen({ connection, model, live }, { language, onText }) -> an open line to a model that writes along (live-speech.js)
    listen: { now },
    wake: {}, // wake(connectionId): a sentence for this speech service will come soon
    speechModels: {}, // speechModels(connectionId) -> [{ id, name, usdPerHour }], null if it has none
    listSpeech: {}, // listSpeech(connectionId) -> all that the service offers now, usdPerHour if known. live: it writes along, isByTime: silence costs too
    cost: { gives: "Totals" }, // cost({ taskId?, playbookId?, month? })
    book: { takes: ["Usage"] }, // what another part used
    on: { now, events: { limit: [null, null], usage: ["Usage"] } }, // limit: (used, limit)
  },
  gate: {
    perform: { takes: ["Perform"], gives: "Result" }, // the only way to act
    undo: { gives: "Result" },
    actions: { now, gives: "ActionSpec[]" }, // actions(where?): what is possible now, for the briefing and the decision model
    // ask(question, { signal }), for a question that belongs to no step. signal takes it back
    ask: { takes: ["Question"], gives: "Answer" },
    answer: { takes: ["Answer"] }, // from the question window and from Ear
    // closed: (askId, answer). cursor: { kind, x, y, x2?, y2?, path?, down?, right? }, where Isaac acts, in points of the screen
    on: {
      now,
      events: { ask: ["Ask"], closed: [null, "Answer"], cursor: [null] },
    },
  },
  commands: {
    judge: { takes: ["Command"], gives: "Judged" },
    run: { gives: "Result" }, // run(command, { taskId, epoch, lasts }), called by the gate only
    tools: { gives: "Tool[]" }, // signed in or not only while the tool is on
    asksPassword: { now, gives: "boolean" }, // the system's password window is open for an administrator command
    brief: { now }, // brief(tools) -> what the models are told about them
    allowed: {}, // [{ id, folder, kind }]
    allow: {}, // allow(folder), after the user chose it
    remove: {}, // remove(id) takes back a folder or an "always allow"
    // ended: (taskId, result) of a command that was "running"
    on: {
      now,
      events: { progress: ["CommandProgress"], ended: [null, "Result"] },
    },
  },
  personal: {
    context: {}, // context(role, playbookId, task) -> { stable, perRequest }
    playbooks: { now, gives: "Playbook[]" },
    active: { now, gives: "Playbook" },
    open: { gives: "Playbook" },
    run: {},
    save: { takes: ["Playbook"] }, // { ok: true, playbook } or { error }
    remove: {}, // remove(id, lossId?). Without lossId it only says { loss: { id, says } }
    recordings: { now, gives: "Recording[]" }, // of all playbooks
    saveRecording: { takes: ["Recording"] }, // { ok: true } or { error }
    moveRecording: {}, // moveRecording(id, playbookId) -> { ok: true } or { error }
    removeRecording: {}, // removeRecording(id, lossId?), like remove()
    propose: { takes: ["Final"], gives: "FactDraft?" }, // propose(final, scope?). null: not something to remember
    remember: {}, // remember(draft, clickId)
    forget: {}, // forget(scope, factId?, lossId?). Without lossId it only says { loss }
    get: { now }, // one setting
    set: {}, // { ok: true } or { error }
    on: { now, events: { change: [null, null] } }, // (key, value)
  },
  show: {
    state: { now, takes: ["AppState"] },
    start: { now }, // start(answerId, taskId?), then append(answerId, text) and end(answerId)
    append: { now },
    end: { now },
    mark: { now }, // mark(answerId, mark, found). Draws nothing for an answer that was cleared
    clear: { now }, // clear(answerId?)
    open: { now }, // the bar with the keyboard, for the menu
    choose: { now, takes: ["Doubt"] }, // choose({ text, choices }, listener): buttons in the bar
    quiet: { now }, // quiet(true) while the screen is shared
  },
  // Added by the last sessions
  outside: {
    do: { gives: "Outside" }, // do({ text, wait, caller, signal }). signal: the caller is gone
    status: { gives: "Outside" }, // status({ taskId, caller })
    stop: { gives: "Outside" }, // stop({ taskId, caller }): only what this caller started
    close: { now }, // ends its open question and the tasks it started
  },
  logins: {
    isOn: { now, gives: "boolean" }, // the user wants it and this computer can
    // fill({ hint?, taskId, epoch, caller? }, { other }), called by the gate only.
    // other(run): runs it only if the task may act at this moment
    fill: { gives: "LoginEnd" },
    // save({ name?, taskId, epoch, caller? }, { other, isOver }): opens the computer's own
    // window with the address of the page in front, and waits while the user types
    save: { gives: "LoginSaved" },
    isWatching: { now, gives: "boolean" }, // a login is being filled in, or was in the last 2 minutes
    // state(again?) -> what Settings shows. again: the user wants a new look at a
    // locked keychain. Without that nobody asks it twice
    state: { gives: "LoginState" },
    window: {}, // window("add" | "list" | "setup" | "move"), after a click
    lock: {},
    // mayLeave({ app: pid, at, texts, picture? }): for all that was read in an app
    // from `at` on. False for 2 minutes after a fill, unless the library allows it
    mayLeave: { gives: "boolean" },
  },
  browser: {
    tabs: {}, // [{ id, title, url, isActive }]
    show: {}, // show(true | false), without taking the keyboard
    shown: { now }, // shown() -> { isFront, title, page, area }, null if nobody can see it. area: of its page, on the screen
    clear: {}, // every sign-in, also the kept ones. It closes the window
    capture: { gives: "View|Held" }, // called by Eyes only
    find: { gives: "Found" }, // find(target, frameId, "act" | "show"), called by Eyes only
    same: {}, // same(frameId, [area]) -> [boolean]: does each of these places still look as in that picture?
    text: {}, // text(ref?) -> { text, whole }. Never a password box
    read: {}, // read({ covered? }): the page as computer.read gives a window, for the gate
    act: { gives: "Result" }, // act({ do, … }), called by the gate only
    on: {
      now,
      events: {
        UserTookOver: ["UserTookOver"], // a click or a key in its window
        Download: [null], // { id, name, size?, address }: waits for act({ do: "save" | "drop", id })
      },
    },
  },
  // What the user did once and Isaac can repeat. The pages call it through desk.js
  recordings: {
    state: { now }, // { canWatch, isOn, draft }: draft is what waits for Save, or null
    start: {}, // start(playbookId), after a click on Record
    finish: {}, // what was recorded is the draft now
    cancel: {}, // nothing is left of it
    writer: {}, // writer() -> { service, model } that suggest() sends the draft to, or null
    suggest: {}, // the Deep model words the draft
    edit: {}, // edit(id) -> a saved one as the draft
    drop: {}, // the draft is gone
    save: {}, // save({ name, purpose, steps }), after a click on Save -> { ok, id } or { error }
    move: {}, // move(id, playbookId), as in personal
    remove: {}, // remove(id, lossId?), as in personal
    list: { now, gives: "Recording[]" },
    run: {}, // run(id) -> { ok, taskId } or { error }
    ready: {}, // ready(text) -> what Tasks starts with if these words mean a recording, { name, refused } or null
    keeps: { now, gives: "boolean" }, // keeps(taskId): its steps can be saved (REC-8)
    keep: {}, // keep(taskId): its steps are the draft now
    close: { now },
    on: { now, events: { change: [null] } }, // the state
  },
};

/**
 * What went wrong, for people. Errors with a word as their code were written for
 * them. The text of all others, such as JavaScript's own, only goes to the log.
 */
function inWords(error) {
  if (!isUnknown(error)) return error.message;
  console.error("Something went wrong in Isaac:", error);
  heard?.(error);
  return "Something went wrong in Isaac.";
}
/** Nobody wrote words for this one: a mistake in Isaac itself. */
const isUnknown = (error) =>
  !/^[a-z_]+$/.test(error?.code ?? "") || error.code === "contract";
let heard = null;
/** listener(error) hears of every such mistake. */
const onUnknown = (listener) => (heard = listener);

const wrong = (message) =>
  Object.assign(TypeError(message), { code: "contract" });

function fits(type, value) {
  if (!type) return;
  if (type === "boolean") {
    if (typeof value !== "boolean")
      throw wrong("The answer must be true or false");
    return;
  }
  if (type.endsWith("?"))
    return value == null || fits(type.slice(0, -1), value);
  if (type.endsWith("[]")) {
    if (!Array.isArray(value)) throw wrong(type + " must be a list");
    for (const v of value) fits(type.slice(0, -2), v);
    return;
  }
  const kinds = type.split("|");
  // A Held says so itself. Checking against the right kind gives a useful error.
  check(
    kinds.length > 1 && value && "held" in value ? "Held" : kinds[0],
    value,
  );
}

const isPromise = (v) => typeof v?.then === "function";

/** The functions in the last argument, checked before they are called. */
function streamed(streams, args) {
  const last = args.at(-1);
  if (!streams || !last || typeof last !== "object") return args;
  const safe = Object.entries(streams)
    .filter(([f]) => last[f])
    .map(([f, type]) => [
      f,
      (value) => {
        fits(type, value);
        return last[f](value);
      },
    ]);
  return [...args.slice(0, -1), { ...last, ...Object.fromEntries(safe) }];
}

function wrap(name, { now, takes = [], gives, events, streams }, call) {
  const checkInput = (args) => {
    takes.forEach((type, i) => fits(type, args[i]));
    if (events && !Object.hasOwn(events, args[0]))
      throw wrong(`${name} has no ${args[0]}`);
  };
  const run = (args) => {
    if (!events) return call(...streamed(streams, args));
    const [event, listener] = args;
    return call(event, (...told) => {
      events[event].forEach((type, i) => fits(type, told[i]));
      return listener(...told);
    });
  };
  if (now)
    return (...args) => {
      checkInput(args);
      const value = run(args);
      // A forgotten promise counts as true, and mayAct would allow everything.
      if (isPromise(value)) throw wrong(name + " must answer at once");
      fits(gives, value);
      return value;
    };
  return async (...args) => {
    checkInput(args);
    try {
      const value = await run(args);
      fits(gives, value);
      return value;
    } catch (error) {
      // It may have happened already. An error here could make someone try again.
      if (gives !== "Result") throw error;
      return {
        status: "unsure",
        message: `${inWords(error)} I can’t tell if this step happened.`,
        ms: 0,
      };
    }
  };
}

/**
 * The same part, with every message checked on its way in and out.
 * Throws if the part lacks a function of its list or has one that isn't there.
 */
function part(name, made) {
  if (!Object.hasOwn(parts, name)) throw Error("Unknown part: " + name);
  const wanted = parts[name];
  const missing = Object.keys(wanted).find(
    (f) => typeof made[f] !== "function",
  );
  if (missing) throw Error(`${name} has no ${missing}`);
  const extra = Object.keys(made).find((f) => !Object.hasOwn(wanted, f));
  if (extra) throw Error(`${name}.${extra} isn’t in parts.js`);
  return Object.fromEntries(
    Object.entries(wanted).map(([f, spec]) => [
      f,
      wrap(`${name}.${f}`, spec, (...args) => made[f](...args)),
    ]),
  );
}

module.exports = { inWords, isUnknown, onUnknown, part, parts };
