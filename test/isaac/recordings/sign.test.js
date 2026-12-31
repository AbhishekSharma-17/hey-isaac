const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createSign } = require("../../../app/isaac/recordings/sign");
const { english } = require("../../../app/isaac/personal/texts");

/** The sign with a pretend Electron. */
function open() {
  const ipcMain = new EventEmitter();
  const wins = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      Object.assign(this, { options, isShown: false, isGone: false });
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        setWindowOpenHandler() {},
        send: (...sent) => (this.sent = sent),
      });
      wins.push(this);
    }
    loadFile = async () => {};
    setAlwaysOnTop = (...how) => (this.top = how);
    showInactive = () => (this.isShown = true);
    isVisible = () => this.isShown;
    moveTop() {}
    getBounds = () => ({ x: 0, y: 0, width: 1, height: 1 });
    setBounds() {}
    isDestroyed = () => this.isGone;
    destroy() {
      this.isGone = true;
      this.emit("closed");
    }
  }
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const told = [];
  const everywhere = [];
  const sign = createSign({
    electron: {
      BrowserWindow,
      ipcMain,
      screen: {
        getCursorScreenPoint: () => ({ x: 1, y: 1 }),
        getDisplayNearestPoint: () => ({ workArea: area }),
        getDisplayMatching: () => ({ workArea: area }),
      },
    },
    everywhere: (win) => everywhere.push(win),
    tr: english,
  });
  const tell = (channel, how, more) => {
    const { webContents } = wins.at(-1);
    ipcMain.emit(
      channel,
      {
        sender: webContents,
        senderFrame: webContents.mainFrame,
        ...more,
      },
      how,
    );
  };
  const act = Object.fromEntries(
    ["finish", "cancel", "gone"].map((name) => [name, () => told.push(name)]),
  );
  return { sign, act, told, tell, everywhere, win: () => wins.at(-1) };
}

test("REC-1 the red sign counts as shown only once it can be seen, above everything and on every desktop", async () => {
  const s = open();
  let isThere = false;
  const shown = s.sign.show(s.act).then(() => (isThere = true));
  await new Promise(setImmediate);
  assert.equal(isThere, false);
  s.tell("isaac:recording-shown", undefined, { sender: {} });
  assert.equal(s.win().isShown, false, "another page can’t say so");
  s.tell("isaac:recording-shown");
  await shown;
  assert.equal(s.win().isShown, true);
  assert.deepEqual(s.win().top, [true, "screen-saver"]);
  assert.deepEqual(s.everywhere, [s.win()]);
  assert.equal(s.win().options.focusable, false);
  assert.equal(s.win().sent[1].title, "Recording");
});

test("REC-1 only the sign’s own page can end a recording, and one that closes by itself ends it", async () => {
  const s = open();
  const shown = s.sign.show(s.act);
  s.tell("isaac:recording-shown");
  await shown;
  s.tell("isaac:recording-end", "finish", { senderFrame: {} });
  s.tell("isaac:recording-end", "gone");
  assert.deepEqual(s.told, []);
  s.tell("isaac:recording-end", "finish");
  assert.deepEqual(s.told, ["finish"]);
  s.win().webContents.emit("render-process-gone");
  assert.deepEqual(s.told, ["finish", "gone"]);
  assert.equal(s.win().isGone, true);
});

test("REC-1 a sign that is covered for a moment stays, and one that stays hidden ends it", async (t) => {
  const s = open();
  const shown = s.sign.show(s.act);
  s.tell("isaac:recording-shown");
  await shown;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  s.win().isShown = false;
  s.win().emit("hide");
  t.mock.timers.tick(1000);
  s.win().isShown = true; // the other app is full screen now
  t.mock.timers.tick(5000);
  assert.deepEqual(s.told, []);
  assert.equal(s.win().isGone, false);
  s.win().isShown = false;
  s.win().emit("hide");
  t.mock.timers.tick(2000);
  assert.deepEqual(s.told, ["gone"]);
  assert.equal(s.win().isGone, true);
});

test("REC-1 a sign that breaks before it is seen lets nothing begin, and hiding it isn’t a loss", async () => {
  const s = open();
  const shown = s.sign.show(s.act);
  s.win().emit("closed");
  await assert.rejects(shown, /nothing is recorded/);
  const again = s.sign.show(s.act);
  s.tell("isaac:recording-shown");
  await again;
  s.told.length = 0;
  s.sign.hide();
  assert.deepEqual(s.told, []);
  assert.equal(s.win().isGone, true);
});

test("REC-1 ended while the sign was still opening, nothing hangs", async () => {
  const s = open();
  const shown = s.sign.show(s.act);
  s.sign.hide();
  await assert.rejects(shown, /ended/);
  assert.equal(s.win().isGone, true);
});

test("REC-1 the sign can say that watching didn’t stop, also if it was closed", async () => {
  const s = open();
  const shown = s.sign.show(s.act);
  s.tell("isaac:recording-shown");
  await shown;
  s.sign.warn("It goes on.");
  assert.deepEqual(s.win().sent[1], { title: "It goes on." });
  s.win().emit("closed");
  const lost = s.win();
  s.sign.warn("It goes on.");
  assert.notEqual(s.win(), lost);
  await new Promise(setImmediate);
  assert.deepEqual(s.win().sent[1], { title: "It goes on." });
  s.tell("isaac:recording-shown");
  assert.equal(s.win().isShown, true);
  s.sign.hide();
  assert.equal(s.win().isGone, true);
});
