// The question window. It shows the facts the gate has read, and only a real
// click with the mouse on Allow says yes. No key ever does, whoever pressed it, and
// no screen reader, because every program can press like one. The window doesn't
// take the keyboard either, except for people who use VoiceOver and for those who go
// to it with a key of their own (SET-5). Keys can then read, scroll and say no.
const path = require("node:path");
const { visible } = require("./question");

const size = { width: 384, height: 260 };
const titles = {
  pay: "Pay for this?",
  delete: "Delete this?",
  record: "Record this?",
  share: "Share this?",
  accept: "Agree to this?",
  unclear: "Do this?",
  run: "Run this?",
  command: "Run this command?",
  admin: "Run this as administrator?",
  code_ask: "Claude Code asks for permission",
  address: "Open this address?",
  share_pictures: "Share pictures of this app?",
  over_limit: "Go over your monthly limit?",
  send: "Send this?",
  move: "Move or rename this?",
  start_waiting: "Start the waiting task?",
  password: "Fill in this login?",
  download: "Download this file?",
  caller: "Let this program use Isaac?",
  hand_over: "Give this to the other program?",
};
const longer = { today: "Allow today", always: "Always allow in this folder" };
// “Always allow” names what it covers, because it holds for everything of that kind.
const doing = {
  delete: "deleting",
  accept: "agreeing",
  run: "opening programs",
  record: "recording",
  share: "sharing",
  download: "downloading",
  address: "opening addresses",
  send: "sending",
  move: "moving and renaming",
  unclear: "steps Isaac can’t judge",
};
const alwaysLabel = ({ kinds, name, site }, tr) =>
  tr("Always allow {what} in {where}", {
    what: kinds.map((k) => tr(doing[k])).join(", "),
    where: visible(site ?? name),
  });

const capital = (word) => word && word[0].toUpperCase() + word.slice(1);

/** Everything the window shows, as plain text with nothing hidden in it. */
function wording(ask, tr, picture) {
  const say = (word) => tr("Say “{word}”, or click.", { word });
  // This yes is remembered (EYE-5), so the button must say so.
  const isForApp = ask.kind === "share_pictures";
  const how = isForApp
    ? `${say(tr("yes"))} ${tr("You can change it later in Settings, under Privacy.")}`
    : ask.answers === "click_then_system"
      ? tr("Click Allow. Then your Mac asks for your password.")
      : ask.answers !== "click_or_voice"
        ? ask.picks
          ? tr("Click the one you want. Voice can’t approve this.")
          : tr("Click Allow. Voice can’t approve this.")
        : say(
            ask.anyYes
              ? tr("yes")
              : [tr("Allow"), capital(ask.sayWord)].filter(Boolean).join(" "),
          );
  const target = visible(ask.target);
  return {
    title: tr(ask.picks ? "Fill in one of these logins?" : titles[ask.kind]),
    where: visible([ask.app, target].filter(Boolean).join(" · ")),
    content: visible(ask.content),
    receipt: ask.receipt.map(({ label, value }) => ({
      label: visible(label),
      value: visible(value),
    })),
    offers: (ask.offers ?? []).map((lasts) => ({
      lasts,
      label:
        lasts === "always" && ask.always
          ? alwaysLabel(ask.always, tr)
          : tr(longer[lasts]),
    })),
    ...(ask.picks && { picks: ask.picks.map(visible) }),
    how,
    scroll: tr("Scroll to the end to allow it."),
    yes: isForApp ? tr("Allow for this app") : tr("Allow once"),
    no: tr("Don’t allow"),
    ...(picture && {
      picture: {
        x: picture.x,
        y: picture.y,
        source: `data:image/jpeg;base64,${Buffer.from(picture.bytes).toString("base64")}`,
      },
    }),
  };
}

/**
 * everywhere(win): shows it on every desktop and over full-screen apps.
 * dress(win): its theme. byKeyboard(): does this person use VoiceOver?
 * Returns open(), with open.focus(): gives the keyboard to the open question, and
 * says whether there is one.
 */
function createQuestionWindow({
  electron = require("electron"),
  everywhere,
  dress = () => {},
  byKeyboard = () => false,
  tr,
}) {
  const { BrowserWindow, ipcMain, screen } = electron;
  let toKeyboard = null;

  function open(ask, given) {
    let hasKeys = byKeyboard();
    let shown = show(ask, given, hasKeys);
    toKeyboard = () => {
      if (hasKeys) return shown.focus();
      // A window can't become one that takes the keyboard, so there is a new one.
      hasKeys = true;
      shown.close();
      shown = show(ask, given, hasKeys);
    };
    return {
      close() {
        toKeyboard = null;
        shown.close();
      },
      tell: (words) => shown.tell(words),
      /** They said yes, but not in the way this question needs. */
      remind: () => shown.tell(wording(ask, tr).how),
    };
  }
  open.focus = () => {
    toKeyboard?.();
    return !!toKeyboard;
  };
  return open;

  /** keys: it takes the keyboard. */
  function show(ask, { picture, onShown, onFailed, onAnswer }, keys) {
    const { workArea } = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint(),
    );
    const win = new BrowserWindow({
      ...size,
      x: Math.round(workArea.x + (workArea.width - size.width) / 2),
      y: workArea.y + 72,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // It must never take the keyboard from the app one is writing in.
      focusable: keys,
      acceptFirstMouse: true, // or a Mac takes the first click only as “to the front”
      ...(process.platform === "darwin" && { type: "panel" }),
      webPreferences: {
        preload: path.join(__dirname, "question-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    const { webContents } = win;
    const mine = (event) =>
      event.sender === webContents &&
      event.senderFrame === webContents.mainFrame;
    let closed = false;

    const painted = (event, height) => {
      if (!mine(event) || closed) return;
      const most = Math.min(640, workArea.height - 96);
      win.setSize(
        size.width,
        Math.min(most, Math.max(140, Number(height) | 0)),
      );
      if (keys) {
        win.show();
        win.focus();
      } else win.showInactive();
      onShown();
    };
    const answered = (event, answer, lasts, pick) => {
      if (mine(event) && !closed)
        onAnswer({ answer, lasts, ...(ask.picks && { pick }) });
    };
    ipcMain.on("isaac:question-painted", painted);
    ipcMain.on("isaac:question-answer", answered);

    const close = () => {
      if (closed) return;
      closed = true;
      ipcMain.off("isaac:question-painted", painted);
      ipcMain.off("isaac:question-answer", answered);
      if (!win.isDestroyed()) win.destroy();
    };
    // A window that is gone or broken has said nothing.
    const broken = () => {
      if (closed) return;
      onFailed(Error("The question window closed"));
    };
    win.on("closed", broken);
    webContents.on("render-process-gone", broken);
    if (!keys)
      webContents.on("before-input-event", (event) => event.preventDefault());
    webContents.on("will-navigate", (event) => event.preventDefault());
    webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    everywhere(win);
    dress(win);
    win.setAlwaysOnTop(true, "pop-up-menu");
    webContents.once("did-finish-load", () => {
      if (closed) return;
      const words = wording(ask, tr, picture);
      if (keys)
        words.how += " " + tr("Keys and screen readers can only say no.");
      webContents.send("isaac:question", { ...words, keys });
    });
    win.loadFile(path.join(__dirname, "question.html")).catch(broken);
    return {
      close,
      focus: () => win.focus(),
      tell: (words) => closed || webContents.send("isaac:question-note", words),
    };
  }
}

module.exports = { createQuestionWindow, wording };
