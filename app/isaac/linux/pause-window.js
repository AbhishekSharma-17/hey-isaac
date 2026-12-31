// The small window with Pause and Stop. The desktop never gives it the keyboard,
// so the app one is writing in keeps it. A press stops everything before anyone
// else hears of it.
const { join } = require("node:path");
const { themeCss } = require("../show/design/themes");
const { steady } = require("../show/steady");
const { fault } = require("./x11");

const GAP = 16;
const isWord = (text) => typeof text === "string" && text.length <= 24;
const near = (box, p, by) =>
  p.x >= box.x - by &&
  p.y >= box.y - by &&
  p.x < box.x + box.width + by &&
  p.y < box.y + box.height + by;

function createPauseWindow({ halt, emit, electron = require("electron") }) {
  const { BrowserWindow, ipcMain, screen } = electron;
  let win = null;
  let steps = null; // how it comes and goes
  let loading = null;
  let place = null; // where it was the last time
  let halts = true;

  const mine = (event) =>
    win &&
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame;
  ipcMain.on("isaac:pause-press", (event, button) => {
    if (!mine(event) || !["main", "side"].includes(button)) return;
    if (halts || button === "side") halt();
    emit("pauseWindow", { button, at: Date.now() });
  });
  ipcMain.on("isaac:pause-move", (event, dx, dy) => {
    if (!mine(event) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const box = win.getBounds();
    put({ ...box, x: Math.round(box.x + dx), y: Math.round(box.y + dy) });
  });

  /** Always whole on a screen, also when the screen it was on is gone. */
  function put(box) {
    const { workArea: area } = screen.getDisplayMatching(box);
    const inside = (at, from, size, most) =>
      Math.max(from, Math.min(at, from + most - size));
    place = {
      ...box,
      x: inside(box.x, area.x, box.width, area.width),
      y: inside(box.y, area.y, box.height, area.height),
    };
    win.setBounds(place);
  }
  async function make() {
    win = new BrowserWindow({
      width: 200,
      height: 52,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        preload: join(__dirname, "pause-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    steps = steady(win);
    win.on("closed", () => {
      win = null;
      loading = null;
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    await win.loadFile(join(__dirname, "pause.html"));
    // Neutral, light or dark like the desktop, as on the Mac.
    await win.webContents.insertCSS(themeCss("graphite"));
  }
  /** How large the page wants to be with these words. */
  const sizeFor = (words) =>
    new Promise((resolve, reject) => {
      const late = setTimeout(
        () => done(reject, fault("failed", "the Pause window did not open")),
        3000,
      );
      const hear = (event, width, height) => {
        if (mine(event)) done(resolve, { width, height });
      };
      const done = (tell, value) => {
        clearTimeout(late);
        ipcMain.off("isaac:pause-size", hear);
        tell(value);
      };
      ipcMain.on("isaac:pause-size", hear);
      win.webContents.send("isaac:pause", words);
    });

  async function show({
    main = "Pause",
    side = "Stop",
    halts: now = true,
    x,
    y,
  } = {}) {
    if (!main || !isWord(main) || !isWord(side))
      throw fault("bad_request", "button words must be 1 to 24 characters");
    halts = now;
    await (loading ??= make());
    const size = await sizeFor({ main, side });
    const { workArea: area } = screen.getPrimaryDisplay();
    const first = {
      x: area.x + area.width - size.width - GAP,
      y: area.y + GAP,
    };
    const at =
      Number.isFinite(x) && Number.isFinite(y) ? { x, y } : (place ?? first);
    put({ x: at.x, y: at.y, ...size });
    await steps.appear(() => win.showInactive());
    win.setAlwaysOnTop(true, "screen-saver");
    win.moveTop();
    const box = win.getBounds();
    return { x: box.x, y: box.y, w: box.width, h: box.height };
  }
  const isShown = () => !!win && !win.isDestroyed() && steps.isShown();

  /** Goes to a corner that is free, before Isaac clicks where the window was. */
  async function moveAway(...points) {
    if (!isShown()) return;
    const box = win.getBounds();
    const isFree = (b, by) => !points.some((p) => near(b, p, by));
    if (isFree(box, 8)) return;
    const { workArea: a } = screen.getDisplayMatching(box);
    const [left, right] = [a.x + GAP, a.x + a.width - box.width - GAP];
    const [top, low] = [a.y + GAP, a.y + a.height - box.height - GAP];
    const corners = [
      [right, top],
      [left, top],
      [right, low],
      [left, low],
    ].map(([x, y]) => ({ ...box, x, y }));
    const free = corners.find((c) => isFree(c, 12));
    if (free) put(free);
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  return {
    show,
    hide: async () => {
      if (isShown()) steps.vanish();
      return {};
    },
    moveAway,
    close: () => win?.destroy(),
  };
}

module.exports = { createPauseWindow };
