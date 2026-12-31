// Opens the microphone in a window that nobody sees, and closes both together.
// So nothing of it is left while the microphone is off.
const path = require("node:path");
const { within } = require("./wait");

const startWithin = 8000;
const lookEvery = 60_000;
// Seconds of processor time in that minute, so half a core. Normal is about 2.
// Electron's own percentage is no use: it is divided by the number of cores.
const mostWork = 30;
const fault = (code) =>
  Object.assign(Error("The microphone doesn’t work: " + code), { code });

function createMicrophone({ electron = require("electron") } = {}) {
  const { app, BrowserWindow, ipcMain, session, systemPreferences } = electron;

  async function allowed() {
    if (process.platform !== "darwin") return;
    const status = systemPreferences.getMediaAccessStatus("microphone");
    if (status === "granted") return;
    if (
      status !== "not-determined" ||
      !(await systemPreferences.askForMediaAccess("microphone"))
    )
      throw fault("no_permission");
  }

  async function openWindow({ onBlock, onEnd, signal }) {
    await allowed();
    signal.throwIfAborted();
    const own = session.fromPartition("isaac-ear"); // in memory only
    const win = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        preload: path.join(__dirname, "capture-preload.js"),
        session: own,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
        backgroundThrottling: false,
        autoplayPolicy: "no-user-gesture-required",
      },
    });
    const { webContents } = win;
    const isOurs = (contents) => contents === webContents;
    own.setPermissionRequestHandler((contents, what, answer, { mediaTypes }) =>
      answer(
        isOurs(contents) &&
          what === "media" &&
          !!mediaTypes?.length &&
          mediaTypes.every((type) => type === "audio"),
      ),
    );
    own.setPermissionCheckHandler(
      (contents, what, _, { mediaType }) =>
        isOurs(contents) && what === "media" && mediaType === "audio",
    );

    const first = Promise.withResolvers();
    let closed = false;
    let works = false;
    const mine = (event) =>
      !closed &&
      isOurs(event.sender) &&
      event.senderFrame === webContents.mainFrame;
    const heard = (event, sound) => {
      if (!mine(event)) return;
      works = true;
      first.resolve();
      onBlock(new Uint8Array(sound));
    };
    const ended = (event, why) => mine(event) && gone(String(why));
    ipcMain.on("isaac:ear-block", heard);
    ipcMain.on("isaac:ear-ended", ended);

    function close() {
      if (closed) return;
      closed = true;
      ipcMain.off("isaac:ear-block", heard);
      ipcMain.off("isaac:ear-ended", ended);
      signal.removeEventListener("abort", close);
      first.reject(fault("stopped"));
      if (!win.isDestroyed()) win.destroy();
    }
    function gone(why) {
      if (closed) return;
      first.reject(fault(why));
      close();
      if (works) onEnd();
    }
    signal.addEventListener("abort", close);
    win.on("closed", () => gone("failed"));
    webContents.on("render-process-gone", () => gone("failed"));
    webContents.on("will-navigate", (event) => event.preventDefault());
    webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win
      .loadFile(path.join(__dirname, "capture.html"))
      .catch(() => gone("failed"));
    try {
      await within(startWithin, first.promise);
    } catch (error) {
      close();
      throw error;
    }
    const pid = webContents.getOSProcessId();
    const worked = () =>
      app.getAppMetrics().find((process) => process.pid === pid)?.cpu
        .cumulativeCPUUsage;
    return { close, worked, before: 0 };
  }

  /** onBlock(sound): 20 ms, mono, 16 bits, 16,000 a second. onEnd(): it is gone. */
  return async function open({ onBlock, onEnd, signal }) {
    const closing = new AbortController();
    const either = AbortSignal.any([signal, closing.signal]);
    let current = null;
    let timer = null;
    function close() {
      clearInterval(timer);
      closing.abort(); // also closes a window that is still opening
    }
    /** The window before goes on until the new one hears something. */
    async function bring() {
      let mine = null;
      const counts = () => current === mine;
      mine = await openWindow({
        signal: either,
        onBlock: (sound) => counts() && onBlock(sound),
        onEnd() {
          if (!counts()) return;
          close();
          onEnd();
        },
      });
      current?.close();
      current = mine;
    }
    // On a Mac, Electron 45.7.0 can start to take a whole core after about 20
    // minutes, until the window is closed.
    async function look() {
      const worked = current.worked();
      const tooMuch = worked - current.before > mostWork;
      current.before = worked;
      if (!tooMuch) return;
      try {
        await bring();
      } catch (error) {
        if (!either.aborted)
          console.error("No new window for the microphone:", error);
      }
    }
    await bring();
    timer = setInterval(look, lookEvery);
    timer.unref?.();
    signal.addEventListener("abort", close);
    return { close };
  };
}

module.exports = { createMicrophone };
