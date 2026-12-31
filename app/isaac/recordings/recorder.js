// Watches what the user does, between their click on Record and Finish (REC-1).
// The red sign stands before the watching begins and until it has surely ended.
// Whatever goes wrong ends the watching at once.
const { check } = require("../contracts");
const { wordsIn } = require("./compare");
const { byHand } = require("./steps");

const LAST = 3000; // ms the computer has to stop, also for what is still being typed
const AGAIN = 1000; // ms until the next try if it didn't

/**
 * createRecorder({ computer, sign, own, isBusy, mayLeave, onEnd, onGone, tr }).
 * sign: createSign() in sign.js. own: Isaac's names, whose windows don't count.
 * isBusy(): a task runs, so what happens now isn't only the user's. While this
 * records, Tasks starts none. mayLeave: of logins (PWD-8).
 * onEnd(events, why): why is "finish", "cancel" or what ended it, in words.
 * onGone(): nothing is watched any more, and the sign is gone.
 */
function createRecorder({
  computer,
  sign,
  own,
  isBusy,
  mayLeave,
  onEnd,
  onGone = () => {},
  tr,
  again = AGAIN,
}) {
  let now = null; // the recording that is under way: { events, isWatched }
  let isLeaving = false; // it ended, and the computer hasn't said so yet
  let handing = null; // it ended, and its last events are still being searched
  const canWatch = () =>
    computer.supports("watch.start") && computer.supports("watch.stop");

  const isOn = () => !!now || isLeaving || !!handing;

  /** True once the computer has confirmed it. */
  async function stopWatching(how) {
    let late;
    const patience = new Promise(
      (resolve) => (late = setTimeout(resolve, LAST, false)),
    );
    const isOver = Promise.resolve()
      .then(() => computer.watch.stop(how))
      .then(
        () => true,
        (error) => {
          console.error("Recording didn’t end:", error);
          return false;
        },
      );
    const isStopped = await Promise.race([isOver, patience]);
    clearTimeout(late);
    return isStopped;
  }
  /** Nobody may be watched without the sign, so it stays and says so (REC-1). */
  async function letGo(isStopped) {
    if (isLeaving) return;
    isLeaving = true;
    while (!isStopped && !(await stopWatching())) {
      sign.warn(
        tr(
          "Isaac couldn’t stop watching and tries again. Quit Isaac to end it now.",
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, again));
    }
    isLeaving = false;
    sign.hide();
    onGone();
  }
  const refused = tr(
    "Isaac isn’t allowed to watch what you do. Your Mac asks for this in System Settings, under Privacy & Security.",
  );
  const reasons = {
    locked: tr("The screen was locked, so Isaac stopped recording."),
    no_permission: refused,
  };

  function end(why, mine = now, isStopped = false) {
    if (why === "cancel" && handing) {
      handing = null;
      return onEnd([], why);
    }
    if (!mine || mine !== now) return;
    now = null;
    letGo(isStopped || !mine.isWatched);
    return handOver(mine, why);
  }
  async function handOver(mine, why) {
    if (why === "cancel") return onEnd([], why);
    handing = mine;
    const events = await Promise.all(mine.events);
    if (handing !== mine) return;
    handing = null;
    onEnd(events, why);
  }

  /** The text that is still being typed comes too. The sign stays until then. */
  async function finish(mine = now) {
    if (!mine || mine !== now || mine.isEnding) return;
    mine.isEnding = true;
    await end("finish", mine, await stopWatching({ finish: true }));
  }

  function hear(mine, event) {
    if (mine !== now) return;
    try {
      check("Watched", event);
    } catch (error) {
      console.error("Recording:", error);
      // A step would be missing, and nobody would know.
      return end(tr("Isaac couldn’t follow what you did."), mine);
    }
    if (own.includes(event.app)) return;
    // At its own place, however long the search for each takes.
    mine.events = [...mine.events, searched(event)];
  }
  /** The event, or only that there was one if it may hold a password. */
  async function searched(event) {
    const { at, app } = event;
    const given = { app: null, at, texts: wordsIn(event) };
    const isFine = await mayLeave(given).catch(() => false);
    return isFine ? event : { at, app, window: "", action: byHand };
  }

  async function start() {
    if (!canWatch())
      throw Error(tr("Isaac can’t record what you do on this computer."));
    if (isOn()) throw Error(tr("A recording is already running."));
    if (isBusy())
      throw Error(tr("Isaac is working. Record when it is done, or stop it."));
    const mine = (now = { events: [] });
    const lost = tr("The red sign was gone, so Isaac stopped recording.");
    try {
      await sign.show({
        finish: () => finish(mine),
        cancel: () => end("cancel", mine),
        gone: () => end(lost, mine),
      });
      const { locked } = await computer.lockState();
      if (locked) throw Error(tr("The screen is locked."));
      if (mine !== now) return;
      mine.isWatched = true;
      await computer.watch.start(
        (event) => hear(mine, event),
        (why) =>
          end(reasons[why] ?? tr("Isaac couldn’t go on watching."), mine),
      );
      if (mine !== now) letGo(); // it ended before it began
    } catch (error) {
      if (mine !== now) return;
      now = null;
      if (mine.isWatched) stopWatching(); // it says that it didn't begin
      sign.hide();
      throw error.code === "no_permission" ? Error(refused) : error;
    }
  }

  computer.on("lock", ({ state }) => {
    if (state === "locked") end(reasons.locked);
    if (state === "sleeping")
      end(tr("The computer went to sleep, so Isaac stopped recording."));
  });

  return {
    canWatch,
    isOn,
    start,
    finish: () => finish(),
    end: (why) => end(why),
  };
}

module.exports = { createRecorder };
