// Show with pretend parts, windows that only remember, and a screen of numbers.
const { EventEmitter } = require("node:events");
const { pretend } = require("../pretend/part");
const { part } = require("../../../app/isaac/parts");
const { createShow } = require("../../../app/isaac/show");

const display = (id, x, y, width, height, scaleFactor = 1) => ({
  id,
  scaleFactor,
  rotation: 0,
  bounds: { x, y, width, height },
  workArea: { x, y: y + 24, width, height: height - 24 },
});
const DISPLAYS = [
  display(1, 0, 0, 1440, 900, 2),
  display(2, -1280, 100, 1280, 800, 1.5),
];
const FRAME = {
  frameId: 7,
  at: 1,
  picture: new Uint8Array([1]),
  width: 2880,
  height: 1800,
  area: { x: 0, y: 0, w: 1440, h: 900 },
  app: { pid: 1, name: "Mail", id: "mail" },
  window: "Mail",
  where: "screen",
  controls: [],
  complete: true,
};

function fakeScreen(displays = DISPLAYS) {
  const screen = new EventEmitter();
  const inside = ({ bounds: b }, { x, y }) =>
    x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
  return Object.assign(screen, {
    displays,
    cursor: { x: 700, y: 500 },
    getAllDisplays: () => screen.displays,
    getPrimaryDisplay: () => screen.displays[0],
    getCursorScreenPoint: () => screen.cursor,
    getDisplayNearestPoint: (p) =>
      screen.displays.find((d) => inside(d, p)) ?? screen.displays[0],
    getDisplayMatching: ({ x, y, width, height }) =>
      screen.displays.find((d) =>
        inside(d, { x: x + width / 2, y: y + height / 2 }),
      ) ?? screen.displays[0],
  });
}

function fakeWindow(kind, { bounds, on, moved, left }) {
  const w = { kind, on, moved, left, at: bounds, views: [], isOpen: true };
  w.isShown = false;
  w.hasKeyboard = 0;
  w.win = {
    show: (view) => w.views.push(view),
    reveal: () => (w.isShown = true),
    hide: () => (w.isShown = false),
    place: (to) => (w.at = to),
    takeKeyboard() {
      w.isShown = true;
      w.hasKeyboard++;
    },
    giveBack: () => (w.gaveBack = true),
    close() {
      w.isOpen = w.isShown = false;
    },
    isVisible: () => w.isShown,
    bounds: () => w.at,
  };
  return w;
}

/** win("bar"): the newest open window of a kind. view("bar"): what it shows. */
function setUp({
  settings = {},
  answers = {},
  displays,
  clipboard,
  mayListen,
  toQuestion,
} = {}) {
  const opened = [];
  const worn = [];
  const copied = [];
  const screen = fakeScreen(displays);
  const parts = {
    tasks: pretend("tasks", { offer: "handled", ...answers.tasks }),
    ear: pretend("ear", {
      mic: (on) => ({ on, ...(!on && { reason: "user" }) }),
      ...answers.ear,
    }),
    eyes: pretend("eyes", {
      latest: FRAME,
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
  const made = createShow({
    ...parts,
    mayListen,
    toQuestion,
    screen,
    clipboard: clipboard ?? {
      writeText: async (text) => void copied.push(text),
    },
    windows: {
      wear: (...how) => worn.push(how),
      openWindow(kind, options) {
        const w = fakeWindow(kind, options);
        opened.push(w);
        return w.win;
      },
    },
  });
  const all = (kind) => opened.filter((w) => w.kind === kind && w.isOpen);
  const win = (kind) => all(kind).at(-1);
  return {
    ...parts,
    show: part("show", made),
    screen,
    opened,
    worn,
    copied,
    all,
    win,
    view: (kind) => win(kind)?.views.at(-1),
    marks: () => all("marks").flatMap((w) => w.views.at(-1).marks),
  };
}

/** Time passes, and everything that was waiting for it happens. */
async function pass(t, ms = 60) {
  for (let left = ms; left > 0; left -= 50) {
    t.mock.timers.tick(Math.min(left, 50));
    for (let i = 0; i < 8; i++) await null;
  }
}
const clock = (t) =>
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

const task = (more) => ({
  id: "task-1",
  epoch: 0,
  request: "Send the June report to Priya",
  corrections: [],
  state: "running",
  lock: "screen",
  needs: [],
  results: [],
  from: "you",
  steps: [],
  ...more,
});
const steps = (...states) =>
  states.map(([label, status], i) => ({
    id: `s${i}`,
    label,
    needs: [],
    status,
    irreversible: false,
  }));
const place = (x, y, w, h, more) => ({
  place: { x, y, w, h, frameId: 7 },
  by: "element",
  ...more,
});

module.exports = {
  DISPLAYS,
  FRAME,
  clock,
  display,
  pass,
  place,
  setUp,
  steps,
  task,
};
