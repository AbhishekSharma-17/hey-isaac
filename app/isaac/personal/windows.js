// The two windows of this part: Settings and the setup. Their pages can only
// ask for what desk.js offers, and only these two pages can ask.
const { join } = require("node:path");

const pages = {
  settings: { file: "settings.html", width: 920, height: 680 },
  setup: { file: "setup.html", width: 680, height: 740 },
};
// On the Mac the page reaches up to the top, with the three buttons on it, and
// the desktop shines softly through the sidebar. Elsewhere it is an ordinary frame.
const macFrame = (name) => ({
  titleBarStyle: "hiddenInset",
  trafficLightPosition: { x: 19, y: 19 },
  ...(name === "settings" && {
    vibrancy: "sidebar",
    backgroundColor: "#00000000",
  }),
});
const channel = "personal:ask";
const technical = new Set([TypeError, RangeError, ReferenceError, SyntaxError]);

/**
 * createWindows({ electron, personal, desk, themeCss, tr, onSetUp }) -> { settings(section?), setup(), changed(key), close }.
 * themeCss(name): the colours of a theme, from Show. onSetUp(): the setup is
 * done and its window is gone.
 */
function createWindows({
  electron = require("electron"),
  personal,
  desk,
  themeCss,
  tr,
  onSetUp = () => {},
}) {
  const { BrowserWindow, ipcMain } = electron;
  const open = new Map(); // name -> window
  const css = new WeakMap(); // webContents -> the key of its theme

  async function dress({ webContents }) {
    const old = css.get(webContents);
    css.set(
      webContents,
      await webContents.insertCSS(themeCss(personal.get("theme"))),
    );
    if (old) await webContents.removeInsertedCSS(old);
  }
  const everyone = (act) => {
    for (const win of open.values()) if (!win.isDestroyed()) act(win);
  };
  const dressAll = () =>
    everyone((win) => dress(win).catch((error) => report(error)));
  const report = (error) => console.error("Settings:", error);

  ipcMain.handle(channel, async (event, name, ...args) => {
    const isMine = [...open.values()].some(
      (win) =>
        !win.isDestroyed() &&
        event.sender === win.webContents &&
        event.senderFrame === win.webContents.mainFrame,
    );
    if (!isMine) return { error: "" };
    try {
      if (name === "finish") {
        const setup = open.get("setup");
        setup?.once("closed", onSetUp);
        return { value: setup?.close() };
      }
      if (!Object.hasOwn(desk, name)) throw TypeError("No such function");
      return { value: await desk[name](...args) };
    } catch (error) {
      // Our own sentences are for people. The others hold names and paths.
      const isOurs = !error.syscall && !technical.has(error.constructor);
      if (!isOurs) report(error);
      return {
        error: isOurs
          ? error.message
          : tr("That didn’t work. Try again, or restart Isaac."),
      };
    }
  });
  const off = personal.on("change", (key) => {
    if (key === "theme") dressAll();
    everyone((win) => win.webContents.send("personal:changed", key));
  });

  function show(name, section) {
    const old = open.get(name);
    if (old && !old.isDestroyed()) {
      if (section) old.webContents.send("personal:section", section);
      old.show();
      old.focus();
      return old;
    }
    const { file, width, height } = pages[name];
    const win = new BrowserWindow({
      width,
      height,
      minWidth: 620,
      minHeight: 480,
      show: false,
      autoHideMenuBar: true,
      ...(process.platform === "darwin" && macFrame(name)),
      title: name === "setup" ? tr("Set up Isaac") : tr("Isaac Settings"),
      webPreferences: {
        preload: join(__dirname, "pages", "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    open.set(name, win);
    const { webContents } = win;
    webContents.on("will-navigate", (event) => event.preventDefault());
    webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // A loaded page isn't drawn yet, and would come up empty for a moment.
    const drawn = new Promise((resolve) => win.once("ready-to-show", resolve));
    webContents.on("did-finish-load", async () => {
      await dress(win).catch(report);
      await drawn;
      if (!win.isDestroyed()) win.show();
    });
    win.on("closed", () => {
      if (open.get(name) === win) open.delete(name);
    });
    win
      .loadFile(join(__dirname, "pages", file), section && { hash: section })
      .catch(report);
    return win;
  }

  return {
    /** The pages show it again if it is about this. */
    changed: (key) =>
      everyone((win) => win.webContents.send("personal:changed", key)),
    settings: (section) => show("settings", section),
    setup: () => show("setup"),
    close() {
      off();
      ipcMain.removeHandler(channel);
      everyone((win) => win.destroy());
    },
  };
}

module.exports = { createWindows };
