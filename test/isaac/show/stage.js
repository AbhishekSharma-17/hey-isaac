// A stage for the real windows: Electron without a screen, and pretend parts
// around Show. `window.test.js` runs the plays below in it, and photos.js
// takes pictures. Started by plain node it does nothing.
const { pretend } = require("../pretend/part");
const { part } = require("../../../app/isaac/parts");
const { steps, task } = require("./fakes");

/** Show among pretend parts. `last("bar")` is the newest window of that kind. */
function stage({ settings = {}, answers = {} } = {}) {
  const { createShow } = require("../../../app/isaac/show");
  const real = require("../../../app/isaac/show/windows");
  const opened = [];
  const openWindow = (kind, options) => {
    const before = new Set(require("electron").webContents.getAllWebContents());
    const win = real.openWindow(kind, options);
    const contents = require("electron")
      .webContents.getAllWebContents()
      .find((c) => !before.has(c));
    opened.push({ kind, win, contents });
    return win;
  };
  const parts = {
    tasks: pretend("tasks", { offer: "handled", ...answers.tasks }),
    ear: pretend("ear", {
      mic: (on) => ({ on, ...(!on && { reason: "user" }) }),
      ...answers.ear,
    }),
    eyes: pretend("eyes", {
      latest: null,
      same: (_, places) => places.map(() => true),
      ...answers.eyes,
    }),
    brains: pretend("brains", {
      cost: { usd: 0.031, unknown: 0, planCalls: 0 },
      ...answers.brains,
    }),
    gate: pretend("gate"),
    personal: pretend("personal", { get: (key) => settings[key] }),
    recordings: pretend("recordings", { keeps: false, ...answers.recordings }),
  };
  const made = createShow({ ...parts, windows: { ...real, openWindow } });
  return {
    ...parts,
    show: part("show", made),
    opened,
    last: (kind) =>
      opened.findLast((o) => o.kind === kind && !o.contents.isDestroyed()),
  };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = { stage, steps, task, wait };
