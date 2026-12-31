// The windows of the bar, the cards and the marks. What they may tell the app
// is listed here by name, and nothing in the list approves or clicks anything.
const path = require("node:path");
const { BrowserWindow, nativeTheme } = require("electron");
const { steady } = require("./steady");
const { everywhere, letGo } = require("./visibility");
const { themeCss } = require("./design/themes");

const mac = process.platform === "darwin";
// The keyboard can be offered and taken away again only on these two.
const canRefuse = mac || process.platform === "win32";

const kinds = {
  // From the bottom to the top. The question window lies above all of them.
  marks: { page: "marks.html", level: -2, tells: [] },
  card: {
    page: "card.html",
    level: -1,
    tells: [
      "size",
      "copy",
      "pin",
      "close",
      "next",
      "keep",
      "remove",
      "done",
      "bar",
    ],
  },
  bar: {
    page: "pill.html",
    level: 0,
    tells: [
      "size",
      "typed",
      "draft",
      "keyboard",
      "done",
      "leave",
      "hover",
      "stop",
      "pause",
      "resume",
      "hide",
      "mic",
      "choose",
      "close",
      "keep",
      "card",
      "steps",
    ],
  },
};

let theme = "graphite";
const dressed = new Map(); // contents -> the key of its theme
async function dress(contents) {
  const old = dressed.get(contents);
  const key = await contents.insertCSS(themeCss(theme));
  dressed.set(contents, key);
  if (old) await contents.removeInsertedCSS(old);
}
/** theme: a name of design/themes.json. mode: "light", "dark" or "system". */
function wear(name, mode) {
  nativeTheme.themeSource = ["light", "dark"].includes(mode) ? mode : "system";
  if (name === theme) return;
  theme = name;
  for (const contents of dressed.keys()) dress(contents).catch(() => {});
}

/**
 * openWindow("card", { bounds, on: { size: (value) => … } }) -> what a part of
 * Show needs of a window. Every view is complete, so the page can start late or
 * start again and still shows the right thing.
 */
function openWindow(kind, { bounds, on = {}, moved, left }) {
  const { page, level, tells } = kinds[kind];
  const isMarks = kind === "marks";
  const win = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    resizable: false,
    // The system's shadow follows the shape and doesn't catch clicks.
    hasShadow: mac && !isMarks,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: !canRefuse && !isMarks,
    enableLargerThanScreen: isMarks, // over the menu bar as well
    ...(mac && { type: "panel" }),
    webPreferences: {
      preload: path.join(__dirname, "page-preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false, // a hidden page still has to find its size
      spellcheck: false,
    },
  });
  const { webContents: contents } = win;
  if (isMarks) win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, "floating", level);
  everywhere(win);
  contents.setAudioMuted(true); // Isaac never speaks (SHW-1)
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  // Zoom belongs to all pages of an app. Here it would put marks beside things.
  contents.on("did-finish-load", () => contents.setZoomFactor(1));

  let view = null;
  let isReady = false;
  const load = () => win.loadFile(path.join(__dirname, page)).catch(() => {});
  contents.on("dom-ready", () => dress(contents).catch(() => {}));
  contents.on("did-finish-load", () => {
    isReady = true;
    if (view) contents.send("show:view", view);
  });
  contents.on("render-process-gone", () => {
    isReady = false;
    if (!win.isDestroyed()) load();
  });
  contents.ipc.on("show:tell", (event, name, value) => {
    if (event.senderFrame !== contents.mainFrame) return;
    if (tells.includes(name)) on[name]?.(value);
  });
  win.on("closed", () => dressed.delete(contents));
  // Only these two say when a move is over.
  if (moved) win.on(canRefuse ? "moved" : "move", moved);
  if (left)
    win.on("blur", () => {
      if (canRefuse) win.setFocusable(false);
      left();
    });
  load();

  let last = win.getBounds();
  const { appear, isShown, vanish } = steady(win);
  const does = {
    show(next) {
      view = next;
      if (isReady) contents.send("show:view", view);
    },
    // Without taking the keyboard from the app the user works in.
    reveal: () => isShown() || appear(() => win.showInactive()),
    hide: vanish,
    place: (to) => win.setBounds(to),
    /** Only when the user asked for it: to type, or to read with the keyboard. */
    takeKeyboard() {
      if (canRefuse) win.setFocusable(true);
      appear(() => {
        win.show();
        win.focus();
      });
    },
    giveBack() {
      if (!win.isFocused()) return;
      if (process.platform === "linux") {
        // Only a window that goes away hands the keyboard to the one before it.
        vanish();
        return appear(() => win.showInactive());
      }
      letGo(win);
      if (canRefuse) win.setFocusable(false);
    },
    close: () => win.destroy(),
  };
  // When Isaac ends, a late timer can still ask for something.
  const safe = Object.entries(does).map(([name, run]) => [
    name,
    (...args) => void (win.isDestroyed() || run(...args)),
  ]);
  return {
    ...Object.fromEntries(safe),
    isVisible: () => !win.isDestroyed() && isShown(),
    bounds: () => (win.isDestroyed() ? last : (last = win.getBounds())),
  };
}

module.exports = { kinds, openWindow, wear };
