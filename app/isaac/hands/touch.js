// The one place from which the computer is changed (ACT-8). Every single call
// asks Tasks first, in the same moment, so nothing fits in between.
const { fault, within } = require("./faults");
const { parseChord } = require("./keys");

const usual = 20_000;
// These may ask the user something first, or take their time.
const limits = {
  // On Linux every letter waits for the app to show the one before.
  type: process.platform === "linux" ? 160_000 : 40_000,
  keys: 25_000,
  "calendar.add": 70_000,
  "calendar.remove": 70_000,
  "reminders.add": 70_000,
  "reminders.remove": 70_000,
};
const silent = {
  status: "unsure",
  message: "The app didn’t answer. It may have happened.",
};

// These go to the system or an app, and never through the mouse or the keys.
const bySystem = new Set([
  "media",
  "volume",
  "apps.open",
  "apps.quit",
  "apps.toFront",
  "windows.arrange",
  "files.show",
  "tabs.open",
  "tabs.switch",
  "calendar.add",
  "reminders.add",
]);

const atControls = new Set(["press", "setText", "selectText", "pointer"]);

function createTouch({ computer, tasks, asks }) {
  const changes = {
    press: computer.press,
    setText: computer.setText,
    selectText: computer.selectText,
    menu: computer.menu,
    "icons.menu": computer.icons?.menu,
    scrollIntoView: computer.scrollIntoView,
    pointer: computer.pointer,
    // The computer knows “cmd” and not our word “primary”.
    keys: (chord, options) =>
      computer.keys(parseChord(chord)?.chord ?? chord, options),
    type: computer.type,
    media: computer.media,
    volume: computer.volume,
    "apps.open": computer.apps.open,
    "apps.quit": computer.apps.quit,
    "apps.toFront": computer.apps.toFront,
    "windows.arrange": computer.windows.arrange,
    "files.open": computer.files.open,
    "files.show": computer.files.show,
    "tabs.open": computer.tabs.open,
    "tabs.switch": computer.tabs.switch,
    "clipboard.write": computer.clipboard.write,
    "calendar.add": computer.calendar.add,
    "calendar.remove": computer.calendar.remove,
    "reminders.add": computer.reminders.add,
    "reminders.remove": computer.reminders.remove,
    "program.start": computer.program.start,
    "program.stop": computer.program.stop,
  };
  // An open question must be answered by a person and not by Isaac's own mouse or
  // keys. What the system does by itself can't answer it, so that needn't wait.
  const free = (name) => {
    if (asks.isOpen() && !bySystem.has(name)) throw fault("question", "");
  };
  /** Only a clear answer counts. A press reaches also what lies under a dialog. */
  const isFree = async (ref) => {
    const about = { max: 1000, budgetMs: 2000, covered: [ref] };
    const seen = await within(5000, computer.read(undefined, about), null);
    return seen?.controls.find((c) => c.ref === ref)?.covered === false;
  };
  /** Isaac's own cursor goes where it acts. It only shows that, so nothing waits. */
  async function show(name, [first]) {
    const step =
      name === "pointer"
        ? first
        : { kind: name === "press" ? "click" : "move", ref: first };
    const { kind, ref, x2, y2, path, down, right } = step;
    const box = ref != null && (await computer.frame(ref));
    const [x, y] = box
      ? [box.x + box.w / 2, box.y + box.h / 2]
      : (path ?? [step.x, step.y]);
    asks.pointsAt({ kind, x, y, x2, y2, path, down, right });
  }
  const call = (name, args) => {
    if (computer.frame && atControls.has(name))
      show(name, args).catch(() => {});
    const done = within(limits[name] ?? usual, changes[name](...args), silent);
    return name === "pointer" ? asks.withMouse(done) : done;
  };

  /** For one step of a task. `other` is for parts that act through the gate. */
  function forStep({ taskId, epoch, frameId }) {
    let begun = false;
    const may = () => {
      const now = { taskId, epoch, ...(frameId != null && { frameId }) };
      if (tasks.mayAct(now) !== true)
        throw fault(
          "stopped",
          begun ? "Part of it was already done." : "Nothing was done.",
        );
    };
    return {
      touch: async (name, ...args) => {
        // The mouse finds out by itself if something is on top.
        if (name === "press" && !(await isFree(args[0]).catch(() => false)))
          [name, args] = ["pointer", [{ kind: "click", ref: args[0] }]];
        free(name);
        may();
        begun = true;
        return call(name, args);
      },
      other: async (run) => {
        may();
        return run();
      },
    };
  }

  /** Taking something back is the user's own click and belongs to no task. */
  const back = async (name, ...args) => {
    free();
    return call(name, args);
  };
  /** Ending a program is part of stopping, so nobody has to allow it. */
  const halt = (run) => call("program.stop", [run]);
  return { back, forStep, halt };
}

module.exports = { createTouch };
