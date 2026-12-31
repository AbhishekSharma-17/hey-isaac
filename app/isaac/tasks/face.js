// What the others see of the tasks: the list, the bar, Esc and
// the crash note. Decides nothing.
const { labels } = require("./again");
const { quietly } = require("./time");
const { tidy } = require("../tidy");

function createFace(desk) {
  const { book, show, listeners } = desk;
  let notice = ""; // why Isaac paused, or what it asks
  let about = null; // the paused task that it is about
  let mic = { on: false };
  let waits = false;
  let said = 0;

  /** Something is different. The others hear of it once per turn. */
  function changed() {
    if (waits) return;
    waits = true;
    queueMicrotask(() => waits && tell());
  }
  /** At once, for Pause and Stop: programs freeze when they hear of it. */
  function tell() {
    waits = false;
    const list = book.list();
    for (const listener of [...listeners.change]) quietly(() => listener(list));
    quietly(() => show.state(appState()));
    desk.controls.set(mode());
    quietly(desk.notes.save);
  }

  const active = () => {
    const { current, jobs } = desk.now();
    return [current, ...jobs].filter(Boolean);
  };
  const isWaiting = ({ waits, run }) => !!waits && waits === run;
  function mode() {
    const isBusy = (id) => desk.isRunning(id) && !isWaiting(book.memo(id));
    if (active().some(isBusy)) return "working";
    const isPaused = (id) => book.get(id).state === "paused";
    return active().some(isPaused) ? "paused" : "off";
  }
  /** The reason for a pause says nothing once that task went on or ended. */
  const isStale = () => !!about && book.get(about)?.state !== "paused";
  function appState() {
    if (isStale()) [notice, about, desk.seats.question] = ["", null, null];
    const id = active().find(desk.isRunning) ?? active()[0];
    const task = book.get(id);
    const doing = book.memo(id)?.doing;
    const looks = {
      running: doing ? "working" : "thinking",
      waiting: "asking",
      paused: "paused",
    };
    return {
      look: looks[task?.state] ?? (mic.on ? "listening" : "ready"),
      // What it is on now, and not their whole sentence again and again
      text:
        notice ||
        doing?.shown ||
        task?.steps.findLast((s) => ["doing", "done"].includes(s.status))
          ?.label ||
        tidy(task?.request ?? ""),
      mic,
      waiting: desk.now().queue.length,
    };
  }

  return {
    changed,
    tell,
    /** A message to the user, on the card or in the bar. */
    say(text) {
      const id = `note-${++said}`;
      quietly(() => {
        show.start(id);
        show.append(id, text);
        show.end(id);
      });
    },
    /** What the bar says. With it goes the question that was there before. */
    notice(text = "", question = null, taskId = null) {
      notice = text;
      about = taskId;
      desk.seats.question = question;
      changed();
    },
    mic(state) {
      mic = state;
      changed();
    },
  };
}

/** What the disk keeps of one unfinished task (CTL-15). */
function noteOf(task, { before, ...memo }, words) {
  // What it goes on with may still have a step on its way.
  const { done, about, facts } = before ?? memo;
  const { from, caller, playbookId, pasted, steps } = task;
  const isDone = (s) => s.status === "done";
  const { fixed, name } = memo.replay ?? {};
  return {
    request: words.join("\n"),
    from,
    ...(caller && { caller }),
    ...(playbookId && { playbookId }),
    ...(fixed && {
      recording: {
        name,
        done: steps.filter(isDone).length,
        steps: steps.length,
      },
    }),
    ours: [...memo.gone.map((g) => g.text), ...memo.ours],
    pasted: pasted !== false,
    stepsDone: done,
    ...(about && { aboutTo: about }),
    unsure: labels(facts),
    at: Date.now(),
  };
}

module.exports = { createFace, noteOf };
