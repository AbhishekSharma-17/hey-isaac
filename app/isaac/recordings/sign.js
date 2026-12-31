// The red sign that is there as long as Isaac watches (REC-1). It protects the
// user, so it also stays with “Quiet while sharing” and comes before the first event.
const { join } = require("node:path");

const GAP = 16;
const small = { width: 292, height: 48 };
const wide = { width: 380, height: 56 }; // for a sentence
const patience = 5000; // ms until it must be there
// While an app goes full screen, macOS says for a moment that the sign is hidden.
const blink = 2000; // ms until it must be back

/** createSign({ electron, everywhere, dress, tr }) -> { show({ finish, cancel, gone }), warn(text), hide } */
function createSign({
  electron = require("electron"),
  everywhere,
  dress = () => {},
  tr,
}) {
  const { BrowserWindow, ipcMain, screen } = electron;
  let open = null; // { win, act, isSeen, refuse }

  const mine = (event) =>
    open &&
    event.sender === open.win.webContents &&
    event.senderFrame === open.win.webContents.mainFrame;
  ipcMain.on("isaac:recording-end", (event, how) => {
    if (mine(event) && ["finish", "cancel"].includes(how)) open.act[how]();
  });

  function hide() {
    const { win, refuse } = open ?? {};
    open = null; // first, or its end would count as lost
    refuse?.(Error("The recording ended before its sign was there"));
    if (win && !win.isDestroyed()) win.destroy();
  }

  /** The same sign with a sentence instead of its buttons. */
  function warn(text) {
    if (open?.isSeen) {
      const { win } = open;
      const { x, y } = placeOf(
        wide,
        screen.getDisplayMatching(win.getBounds()),
      );
      win.setBounds({ x, y, ...wide });
      return win.webContents.send("isaac:recording", { title: text });
    }
    if (open) return; // it is on its way
    const nothing = () => {};
    const act = { finish: nothing, cancel: nothing, gone: nothing };
    show(act, { title: text }, wide).catch((error) =>
      console.error("The red sign:", error),
    );
  }

  const placeOf = ({ width, height }, { workArea: area }) => ({
    x: Math.round(area.x + (area.width - width) / 2),
    y: area.y + area.height - height - GAP, // the bar is at the top
  });
  const words = () => ({
    title: tr("Recording"),
    finish: tr("Finish"),
    cancel: tr("Cancel"),
  });

  /** Resolves once it can be seen. act.gone(): it closed or broke by itself. */
  async function show(act, says = words(), size = small) {
    hide();
    const display = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    const win = new BrowserWindow({
      ...size,
      ...placeOf(size, display),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false, // the app that is recorded keeps the keyboard
      acceptFirstMouse: true,
      ...(process.platform === "darwin" && { type: "panel" }),
      webPreferences: {
        preload: join(__dirname, "sign-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    const me = (open = { win, act });
    const { webContents } = win;
    webContents.on("will-navigate", (event) => event.preventDefault());
    webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    everywhere(win);
    dress(win);
    win.setAlwaysOnTop(true, "screen-saver");
    let late;
    try {
      await new Promise((resolve, reject) => {
        me.refuse = reject;
        const broken = () => {
          if (open !== me) return;
          reject(
            Error(tr("The red sign couldn’t open, so nothing is recorded.")),
          );
          hide();
          act.gone();
        };
        late = setTimeout(broken, patience);
        for (const event of ["closed", "minimize"]) win.on(event, broken);
        win.on("hide", () =>
          setTimeout(() => {
            if (open === me && !win.isVisible()) broken();
          }, blink),
        );
        webContents.on("render-process-gone", broken);
        ipcMain.on("isaac:recording-shown", function shown(event) {
          if (open !== me) return ipcMain.off("isaac:recording-shown", shown);
          if (!mine(event)) return;
          ipcMain.off("isaac:recording-shown", shown);
          win.showInactive();
          win.moveTop();
          me.isSeen = true;
          resolve();
        });
        win
          .loadFile(join(__dirname, "sign.html"))
          .then(() => webContents.send("isaac:recording", says))
          .catch(broken);
      });
    } finally {
      clearTimeout(late);
    }
  }

  return { show, warn, hide };
}

module.exports = { createSign };
