// The window around the tabs. Its bar is a page of Isaac's own, and only the
// main process fills it, so a website can't draw there.
const { join } = require("node:path");

const BAR = 84; // points
const NOTE = 40; // more, while there is something to say
const channel = "browser:do";

/**
 * createWindow({ electron, tr, dress, onDo(what, value), onClosed }). onDo gets
 * what the user does in the bar. The window begins hidden.
 */
function createWindow({ electron, tr, dress, onDo, onClosed }) {
  const { BrowserWindow, ipcMain } = electron;
  const win = new BrowserWindow({
    title: tr("Isaac’s browser"),
    width: 1200,
    height: 860,
    minWidth: 620,
    minHeight: 420,
    show: false,
    autoHideMenuBar: true,
    fullscreenable: false,
    ...(process.platform === "darwin" && {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 14 },
    }),
    webPreferences: {
      preload: join(__dirname, "pages", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu?.();
  const bar = win.webContents;
  let shown = null; // the view of the active tab
  let state = {};

  bar.on("will-navigate", (event) => event.preventDefault());
  bar.setWindowOpenHandler(() => ({ action: "deny" }));
  dress(win);
  const isMine = (event) =>
    event.sender === bar && event.senderFrame === bar.mainFrame;
  const heard = (event, what, value) => {
    if (!isMine(event)) return;
    if (what === "ready") bar.send("browser:state", state);
    else onDo(what, value);
  };
  ipcMain.on(channel, heard);
  win.on("page-title-updated", (event) => event.preventDefault());
  win.loadFile(join(__dirname, "pages", "bar.html")).catch((error) => {
    if (!win.isDestroyed()) console.error("The browser’s bar:", error);
  });

  // The keyboard went from here to Isaac's bar, so this is still what they look at.
  let isBehindBar = false;
  win.on("focus", () => (isBehindBar = false));
  win.on("blur", () =>
    setImmediate(() => (isBehindBar = !!BrowserWindow.getFocusedWindow?.())),
  );

  const size = () => {
    const [width, height] = win.getContentSize();
    const top = BAR + (state.note ? NOTE : 0);
    return { x: 0, y: top, width, height: Math.max(1, height - top) };
  };
  const fit = () => {
    if (shown) shown.setBounds(size());
  };
  win.on("resize", fit);
  win.once("closed", () => {
    ipcMain.removeListener(channel, heard);
    onClosed();
  });

  return {
    window: win,
    size: () => {
      const { width: w, height: h } = size();
      return { w, h };
    },
    /** Puts this tab's page into the window. */
    put(view) {
      if (view === shown) return;
      if (shown) win.contentView.removeChildView(shown);
      shown = view;
      if (view) win.contentView.addChildView(view);
      fit();
    },
    tell(next) {
      const isTaller = !!next.note !== !!state.note;
      state = next;
      bar.send("browser:state", state);
      if (isTaller) fit();
    },
    /** In sight, but without the keyboard: the user may be typing elsewhere. */
    show: () => win.showInactive(),
    hide: () => win.hide(),
    isShown: () => win.isVisible() && !win.isMinimized(),
    /** It has the keyboard, or only Isaac's bar took that from it. */
    isFront: () =>
      win.isFocused() || (isBehindBar && !!BrowserWindow.getFocusedWindow?.()),
    /** Where its page lies on the screen. */
    pageArea() {
      const { x, y } = win.getContentBounds();
      const { y: top, width: w, height: h } = size();
      return { x, y: y + top, w, h };
    },
    close() {
      if (!win.isDestroyed()) win.destroy();
    },
  };
}

module.exports = { createWindow };
