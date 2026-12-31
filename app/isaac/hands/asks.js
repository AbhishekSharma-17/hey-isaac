// One question at a time, and which answers count. A yes can come from three
// places only: a click in the question window, words that Ear heard while the
// computer was silent or that name Isaac, and words typed into Isaac's own bar.
const { randomUUID } = require("node:crypto");
const { siteName, webAddress } = require("./address");
const { within } = require("./faults");
const { howToAnswer } = require("./table");
const {
  isAllow,
  isNamed,
  isNo,
  isYes,
  triesToAllow,
} = require("../yes-and-no");

const answerMs = 60_000; // SAF-2
const paintMs = 10_000;
const nobody = { answer: "no", by: "nobody" };
const beforeMs = 1000; // speech may have begun a little before Ear noticed it
const settleMs = 400; // a click that was meant for what lay here before

function createAsks({ computer, openWindow, tr }) {
  const listeners = { ask: new Set(), closed: new Set(), cursor: new Set() };
  const waiting = [];
  let open = null;
  let mice = 0; // how many calls move Isaac's own mouse
  let miceAt = 0; // when the last one was over
  let quiet = Promise.withResolvers(); // resolves when no question is left
  quiet.resolve();

  const tell = (event, ...values) => {
    for (const listener of [...listeners[event]])
      try {
        listener(...values);
      } catch (error) {
        console.error("A listener of the gate failed:", error);
      }
  };

  /**
   * facts, from the gate itself and never from who asks:
   * sayWord, picks, spoken: see table.js. fromTool. picture: { bytes, x, y }.
   * signal: once it is aborted, the question goes away and the answer is no.
   */
  function ask(question, { signal, ...facts } = {}) {
    // The site's name comes from its address, so nobody can choose the word.
    const site = question.kind === "password" && webAddress(question.target);
    const how = howToAnswer(question.kind, {
      ...facts,
      offers: question.offers,
      picks: question.picks,
      spoken: question.voice,
      ...(site && { sayWord: siteName(site) }),
    });
    const { promise, resolve } = Promise.withResolvers();
    // Whether speech may cost more (CST-3) holds nothing up. So no step waits for
    // it, and it has a turn only while there is no other question. Only what costs
    // money too waits behind it.
    const isLimit = question.kind === "over_limit";
    const isBeside = isLimit && !question.taskId;
    if (isBeside && open) {
      const now = Date.now();
      const never = { askId: randomUUID(), startedAt: now, endedAt: now };
      return Promise.resolve({ ...nobody, ...never });
    }
    if (!open && !waiting.length) quiet = Promise.withResolvers();
    const { picture } = facts;
    const item = { question, how, picture, resolve, signal, isBeside };
    waiting.push(item);
    if (open?.isBeside && !isLimit) finish(open, { ...nobody, aside: true });
    const takeBack = () => finish(item, nobody);
    signal?.addEventListener("abort", takeBack);
    promise.then(() => signal?.removeEventListener("abort", takeBack));
    if (!open) next();
    return promise;
  }

  function next() {
    const item = waiting.shift();
    if (!item) return quiet.resolve();
    open = item;
    if (item.signal?.aborted) return finish(item, nobody);
    show(item).catch((error) => {
      console.error("The question window failed:", error);
      finish(item, nobody);
    });
  }

  async function show(item) {
    const { question, how, picture } = item;
    const { offers, anyYes, ...answers } = how;
    const byVoice = answers.answers === "click_or_voice";
    // It must listen to the computer's own sound before the question is there.
    if (byVoice)
      await within(2000, computer.sound.watch(true, "gate")).catch(() => {});
    if (open !== item) return;
    const askId = randomUUID();
    const painted = Promise.withResolvers();
    const asked = { ...question, ...answers, askId };
    if (offers.length) asked.offers = offers;
    else delete asked.offers;
    item.askId = askId;
    item.window = openWindow(
      { ...asked, anyYes },
      {
        picture,
        // F6 shows it again in a new window, which has to be read too.
        onShown() {
          item.visibleAt = Date.now();
          painted.resolve();
        },
        onFailed: (error) => {
          painted.reject(error);
          // It broke while it was open. That is nobody's “no”.
          if (item.ask) finish(item, nobody);
        },
        // Only this function, which nobody else gets, can bring a clicked yes.
        onAnswer: ({ answer, lasts, pick }) => {
          if (open !== item) return;
          const since = Math.max(item.visibleAt, miceAt);
          const early = !item.ask || mice || Date.now() < since + settleMs;
          if (answer === "yes" && early) return;
          // Of several, only a click on one of them is a yes.
          const { picks } = question;
          const isPicked = Number.isInteger(pick) && !!picks?.[pick];
          if (answer === "yes" && picks && !isPicked) return;
          finish(item, { answer, lasts, pick, by: "click" });
        },
      },
    );
    await within(paintMs, painted.promise);
    if (open !== item) return;
    const shownAt = Date.now();
    item.ask = { ...asked, shownAt, expiresAt: shownAt + answerMs };
    item.timer = setTimeout(() => finish(item, nobody), answerMs);
    tell("ask", item.ask);
  }

  function finish(item, reply) {
    if (open !== item) return;
    const { answer, lasts, pick, by, heard, aside, startedAt, endedAt } = reply;
    clearTimeout(item.timer);
    open = null;
    try {
      item.window?.close();
    } catch (error) {
      console.error("The question window didn’t close:", error);
    }
    if (item.how.answers === "click_or_voice")
      computer.sound.watch(false, "gate").catch(() => {});
    const now = Date.now();
    const given = {
      askId: item.askId ?? randomUUID(),
      answer: answer === "yes" ? "yes" : "no",
      // “Always” counts only where the table offered it.
      ...(answer === "yes" && {
        lasts: item.how.offers.includes(lasts) ? lasts : "once",
        ...(item.question.picks && { pick }),
      }),
      by,
      ...(heard && { heard }),
      ...(aside && { aside }),
      startedAt: startedAt ?? now,
      endedAt: endedAt ?? now,
    };
    if (item.ask) tell("closed", item.askId, given);
    item.resolve(given);
    next();
  }

  /** SAF-3: a spoken yes. While something plays, only one with Isaac's name. */
  async function heardYes(item, { heard, startedAt, endedAt }, named) {
    const { ask: asked } = item;
    const now = Date.now();
    if (
      asked?.answers !== "click_or_voice" ||
      !(startedAt > asked.shownAt) ||
      !(endedAt >= startedAt) ||
      endedAt > now ||
      endedAt > asked.expiresAt
    )
      return;
    // null means that nobody knows, and that is no silence.
    const from = Math.max(asked.shownAt, startedAt - beforeMs);
    const isSure =
      named ||
      (await computer.sound.playedBetween(from, endedAt).catch(() => null)) ===
        false;
    if (isSure)
      finish(item, { answer: "yes", by: "voice", heard, startedAt, endedAt });
    else if (open === item)
      item.window?.tell?.(
        tr(
          "Something was playing, so I can’t be sure it was you. Say it again with “Isaac”, or click.",
        ),
      );
  }

  /** Words of the user. Anything but a bare answer is left to Tasks. */
  async function heard({ text, startedAt, endedAt, source, named }) {
    const item = open;
    if (!item?.ask) return;
    const by = source === "typed" ? "typed" : "voice";
    const given = { by, heard: text, startedAt, endedAt };
    if (isNo(text)) return finish(item, { ...given, answer: "no" });
    const { sayWord } = item.ask;
    const isAccepted =
      isAllow(text, sayWord) ||
      isAllow(text, sayWord, tr("Allow")) ||
      (item.how.anyYes && isYes(text));
    if (!isAccepted) {
      // Silence would look as if nobody had heard them.
      if (isYes(text) || triesToAllow(text)) item.window?.remind?.();
      return;
    }
    if (source === "spoken")
      return heardYes(item, given, named || isNamed(text));
    // Only the user's keys reach the bar: no step of Isaac's can type there.
    const isLater = startedAt > item.ask.shownAt + settleMs;
    if (item.how.anyYes && isLater) finish(item, { ...given, answer: "yes" });
  }

  /** From other parts. A yes counts only by its words, checked here. */
  async function answer(given) {
    const item = open;
    if (!item?.ask || given.askId !== item.askId) return;
    if (given.answer === "no") return finish(item, given);
    const source = { voice: "spoken", typed: "typed" }[given.by];
    if (source && given.heard)
      await heard({ ...given, text: given.heard, source });
  }

  /** Isaac's own mouse. A click on “Allow” meanwhile may not be the user's. */
  async function withMouse(moving) {
    mice++;
    try {
      return await moving;
    } finally {
      mice--;
      miceAt = Date.now();
    }
  }

  return {
    answer,
    ask,
    heard,
    /** Is there a question that a step has to wait for? */
    isOpen: () => !!open && !open.isBeside,
    withMouse,
    pointsAt: (step) => tell("cursor", step),
    settled: () => quiet.promise,
    on: (event, listener) => {
      listeners[event].add(listener);
      return () => listeners[event].delete(listener);
    },
  };
}

module.exports = { createAsks };
