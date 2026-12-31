// Ear: the microphone, speech to text and shortcuts. It says what was heard and
// when. What it means is up to Tasks and the gate.
// app/isaac/parts.js lists what it offers.
const { randomUUID } = require("node:crypto");
const { createAlong } = require("./along");
const { createCloud } = require("./cloud");
const { createHearing } = require("./hearing");
const { createKeys } = require("./keys");
const { createLocal } = require("./local");
const models = require("./models");
const { local: phrase } = require("../brains/rules");
const { createNemotron } = require("./nemotron");
const { createReader } = require("./reader");
const { createSentences } = require("./sentences");
const { createSwitch } = require("./switch");
const { within } = require("./wait");

// Longer than anybody holds a key. The release can get lost, for example in a
// password box, and must not leave the microphone on.
const longestHold = 120_000;

/**
 * createEar({ computer, tasks, personal, brains, whisper, startNemotron, request, folder, onTyped, onNoise, open, now })
 * tasks: may be a stand-in at first, because Tasks needs Ear to start. on() is used
 *   at once and must be remembered, control() only after something was heard.
 * startNemotron: see nemotron.js, only for tests.
 * whisper: a WhisperServer. The app closes it at the end. request: the browser's own
 *   function for requests. folder: where downloaded speech models are kept.
 * onTyped(listener): what was typed into Isaac's text box.
 * onNoise(isOut): the microphone is on, and its noise is taken out or not.
 * open: opens the microphone, see microphone.js.
 *
 * Settings it reads: language ("en" if left out),
 * speechModel (one of models.js, "whisper-base" if left out), withoutWhisper,
 * shortcuts [{ action, keys, playbookId? }], micSharedWith [names of apps],
 * models.speech { connection, model, live? } for a service on the internet.
 */
function createEar({
  computer,
  tasks,
  personal,
  brains,
  whisper,
  startNemotron,
  request,
  folder,
  onTyped,
  onNoise,
  open = (options) => require("./microphone").createMicrophone()(options),
  now = Date.now,
}) {
  const listeners = [];
  function tell(event, message) {
    for (const [wanted, listener] of [...listeners])
      if (wanted === event)
        try {
          listener(message);
        } catch (error) {
          // One listener's fault must not cost the others the words.
          console.error(`A listener of ${event} failed:`, error);
        }
  }
  const isNemotronOn = () =>
    personal.get("speechModel") === models.nemotron &&
    !!fileOf(models.nemotron);
  const isWithoutWhisper = () =>
    personal.get("withoutWhisper") === true && isNemotronOn();
  const built = createLocal({ server: whisper, request });
  const base = {
    ...built,
    available: () => !isWithoutWhisper() && built.available(),
    async warm() {
      if (isWithoutWhisper())
        throw Object.assign(Error("Whisper base is off"), {
          code: "no_speech",
        });
      return built.warm();
    },
  };
  const nemotron = createNemotron({
    file: () => fileOf(models.nemotron),
    start: startNemotron,
  });
  const { fileOf, ...library } = models.createModels({
    readers: { [models.builtIn]: base, [models.nemotron]: nemotron },
    request,
    folder,
  });
  const local = createReader({
    whisper: base,
    other: nemotron,
    isOn: isNemotronOn,
  });
  const cloud = createCloud({ brains, personal });
  const language = () => personal.get("language") ?? "en";
  const along = createAlong({ brains, use: cloud.live, language, now });
  let states = []; // of all tasks
  const isIn = (...some) => states.some((s) => some.includes(s));

  async function playedBetween(from, to) {
    try {
      return await within(700, computer.sound.playedBetween(from, to));
    } catch {
      return null;
    }
  }

  const hearing = createHearing({
    local,
    cloud,
    along,
    control: (text) => tasks.control(text),
    // “Scroll down” in so many words can't be heard better anywhere else (SPD-2).
    isClear: (text) =>
      ["scroll", "volume"].includes(phrase(text, language())?.action),
    playedBetween,
    language,
    onName: () =>
      tell("Call", { action: "open", phase: "once", source: "wake" }),
    onMicOff: () => setMic(false),
    onTrouble: (is) => mic.trouble(is),
    tell,
  });
  const sentences = createSentences({
    now,
    onStart: hearing.start,
    onGrow: hearing.grow,
    onMore: hearing.more,
    onQuiet: hearing.quiet,
    onEnd: hearing.end,
  });

  // Music, a fan or typing neither begins a sentence nor keeps one open: how loud it is
  // counts without them. The words are read from the sound as it was.
  let clean = null; // for this recording
  function voiceIn(block) {
    if (!computer.supports("sound.voiceOnly")) return undefined;
    const isFirst = !clean;
    let voice = null;
    try {
      clean ??= computer.sound.voiceOnly();
      voice = clean(block);
    } catch (error) {
      console.error("The noise can’t be taken out:", error);
    }
    if (isFirst) onNoise?.(!!voice);
    if (!voice) clean = () => null; // until the microphone is opened again
    return voice ?? undefined;
  }

  const mic = createSwitch({
    computer,
    open,
    now,
    exempt: () => personal.get("micSharedWith") ?? [],
    onBlock(block) {
      sentences.push(block, voiceIn(block));
      if (held && now() - held.since > longestHold) talk(false).catch(() => {});
    },
    onOff() {
      sentences.close();
      clean = null;
      along.leave();
      computer.sound.watch(false, "ear").catch(() => {});
    },
    onState(state) {
      if (state.on) computer.sound.watch(true, "ear").catch(() => {});
      tell("MicState", state);
    },
  });

  // Nothing that was said before counts later, also if the microphone was off already.
  computer.on("lock", ({ state }) => {
    if (state === "locked" || state === "sleeping") hearing.dropAll();
  });

  async function setMic(wanted) {
    held = null;
    if (!wanted) return mic.set(false);
    if (!local.available()) return mic.off("error");
    // The first start takes a few seconds. What is said meanwhile waits.
    local.warm().catch((error) => {
      if (error?.code !== "no_speech") mic.trouble(true);
      else if (mic.wanted()) mic.off("no_speech");
    });
    along.open();
    cloud.wake();
    return mic.set(true);
  }

  // ---- Hold to talk

  let held = null; // { before, since }: how the microphone was, and since when
  async function talk(isDown) {
    if (isDown) {
      // The key can be down again while the last sentence is still ending.
      const before = held && mic.wanted() ? held.before : mic.wanted();
      sentences.calm();
      const on = setMic(true);
      held = { before, since: now() };
      return on;
    }
    const mine = held;
    if (!mine) return;
    if (mic.state().on) await within(2500, sentences.hurry()).catch(() => {});
    if (held !== mine) return; // the user switched meanwhile
    held = null;
    // It can be off by now: the Mac was locked, or "stop listening".
    if (mic.wanted() && !mine.before) await setMic(false);
  }

  // ---- Shortcuts

  const keys = createKeys({
    computer,
    personal,
    isWorking: () => isIn("running"),
    onTakeover: (took) => tell("UserTookOver", took),
    onCall(call) {
      tell("Call", call);
      const done =
        call.action === "mic"
          ? setMic(!mic.wanted())
          : call.action === "talk" && talk(call.phase === "down");
      Promise.resolve(done).catch((error) =>
        console.error("The microphone key failed:", error),
      );
    },
  });
  const refresh = () => keys.refresh().catch(() => {});

  tasks.on("change", (all) => {
    const works = () => isIn("running");
    const worked = works();
    states = all.map((t) => t.state);
    if (works() !== worked) refresh();
  });
  personal.on("change", (key, value) => {
    if (key === "shortcuts") refresh();
    if (key === "speechModel") {
      nemotron.close(); // it starts again when it is needed
      if (mic.wanted()) local.warm().catch(() => {});
    }
    if (key === "models" || key === "language") along.leave();
    if (key === "size" && value === "light") nemotron.close(); // 320 MB
  });
  onTyped?.((text) => {
    if (!text.trim()) return;
    const at = now();
    tell("Final", {
      utteranceId: randomUUID(),
      text,
      startedAt: at,
      endedAt: at,
      source: "typed",
    });
  });
  refresh();

  return {
    on(event, listener) {
      const entry = [event, listener];
      listeners.push(entry);
      return () => {
        const at = listeners.indexOf(entry);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
    mic: setMic,
    ...library,
    async models() {
      const all = await library.models();
      if (!isWithoutWhisper()) return all;
      const good = "Deleted. Isaac doesn’t use it and it takes no memory.";
      return all.map((m) => (m.id === models.builtIn ? { ...m, good } : m));
    },
    // Whisper base is part of the app, so its file stays and only its use ends.
    async download(id) {
      if (id !== models.builtIn) return library.download(id);
      await personal.set("withoutWhisper", false);
    },
    async remove(id) {
      if (id === models.builtIn) {
        if (!isNemotronOn())
          throw Object.assign(
            Error("Isaac needs one speech model. Load another one first."),
            { code: "built_in" },
          );
        await personal.set("withoutWhisper", true);
        return whisper.stop();
      }
      await library.remove(id);
      if (id === models.nemotron) nemotron.close(); // nothing can start it now
    },
    testService: (use) => cloud.test(use),
    record: keys.record,
    // An engine that is left running aborts when Isaac quits, and the Mac reports a crash.
    close: nemotron.quit,
  };
}

module.exports = { createEar };
