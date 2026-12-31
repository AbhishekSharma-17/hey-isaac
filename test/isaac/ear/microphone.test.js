// The hidden window that opens the microphone, with a pretend Electron.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createMicrophone } = require("../../../app/isaac/ear/microphone");

function electron({ status = "granted", allows = true } = {}) {
  const windows = [];
  const own = {};
  const worked = []; // seconds of processor time of each window
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        getOSProcessId: () => 100 + windows.indexOf(this),
        setWindowOpenHandler: (f) => (this.opens = f),
      });
      windows.push(this);
    }
    loadFile = async (file) => (this.file = file);
    isDestroyed = () => !!this.gone;
    destroy() {
      this.gone = true;
      this.emit("closed");
    }
  }
  const ipcMain = new EventEmitter();
  const from = (win, frame = win.webContents.mainFrame) => ({
    sender: win.webContents,
    senderFrame: frame,
  });
  return {
    windows,
    worked,
    own,
    ipcMain,
    app: {
      getAppMetrics: () =>
        windows.map((_, i) => ({
          pid: 100 + i,
          cpu: { percentCPUUsage: 0, cumulativeCPUUsage: worked[i] ?? 0 },
        })),
    },
    from,
    BrowserWindow,
    session: {
      fromPartition: (name) =>
        Object.assign(own, {
          name,
          setPermissionRequestHandler: (f) => (own.request = f),
          setPermissionCheckHandler: (f) => (own.check = f),
        }),
    },
    systemPreferences: {
      getMediaAccessStatus: () => status,
      askForMediaAccess: async () => allows,
    },
  };
}
const start = (e) => {
  const heard = [];
  const ends = [];
  const controller = new AbortController();
  const opening = createMicrophone({ electron: e })({
    onBlock: (b) => heard.push(b),
    onEnd: () => ends.push(1),
    signal: controller.signal,
  });
  opening.catch(() => {});
  return { heard, ends, controller, opening };
};
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("the microphone is open when the first sound comes, and closing leaves nothing", async () => {
  const e = electron();
  const m = start(e);
  await turn();
  const [win] = e.windows;
  assert.equal(win.options.show, false);
  assert.equal(win.options.webPreferences.sandbox, true);
  e.ipcMain.emit("isaac:ear-block", e.from(win), new Uint8Array([1, 2]));
  const mic = await m.opening;
  // Only its own page counts.
  e.ipcMain.emit("isaac:ear-block", { sender: {}, senderFrame: {} }, [1]);
  e.ipcMain.emit("isaac:ear-block", e.from(win, {}), [1]);
  assert.equal(m.heard.length, 1);
  mic.close();
  assert.ok(win.gone);
  assert.equal(e.ipcMain.eventNames().length, 0);
  assert.deepEqual(m.ends, []);
});

test("its page may use the microphone and nothing else", async () => {
  const e = electron();
  const { controller } = start(e);
  await turn();
  const [{ webContents }] = e.windows;
  const asks = (contents, what, mediaTypes) => {
    let answer;
    e.own.request(contents, what, (a) => (answer = a), { mediaTypes });
    return answer;
  };
  assert.equal(asks(webContents, "media", ["audio"]), true);
  assert.equal(asks(webContents, "media", ["audio", "video"]), false);
  assert.equal(asks(webContents, "geolocation"), false);
  assert.equal(asks({}, "media", ["audio"]), false);
  assert.equal(
    e.own.check(webContents, "media", "", { mediaType: "video" }),
    false,
  );
  assert.deepEqual(e.windows[0].opens(), { action: "deny" });
  controller.abort();
  assert.ok(e.windows[0].gone);
});

test("a microphone that is unplugged ends once, one that never works fails with the reason", async () => {
  const e = electron();
  const m = start(e);
  await turn();
  const [win] = e.windows;
  e.ipcMain.emit("isaac:ear-block", e.from(win), new Uint8Array(2));
  await m.opening;
  e.ipcMain.emit("isaac:ear-ended", e.from(win), "unplugged");
  win.webContents.emit("render-process-gone");
  assert.deepEqual(m.ends, [1]);
  assert.ok(win.gone);

  const denied = electron();
  const n = start(denied);
  await turn();
  const [other] = denied.windows;
  denied.ipcMain.emit("isaac:ear-ended", denied.from(other), "no_permission");
  await assert.rejects(n.opening, { code: "no_permission" });
  assert.deepEqual(n.ends, []);
  assert.ok(other.gone);
});

test("on a Mac the system’s own answer comes first", async (t) => {
  t.mock.property(process, "platform", "darwin");
  for (const e of [
    electron({ status: "denied" }),
    electron({ status: "not-determined", allows: false }),
  ]) {
    await assert.rejects(start(e).opening, { code: "no_permission" });
    assert.equal(e.windows.length, 0);
  }
  const e = electron({ status: "not-determined" });
  const { controller } = start(e);
  await turn();
  assert.equal(e.windows.length, 1);
  controller.abort();
});

/** An open microphone, a minute at a time. */
async function running(t) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const e = electron();
  const m = start(e);
  const sound = (i, n) =>
    e.ipcMain.emit("isaac:ear-block", e.from(e.windows[i]), [n]);
  await turn();
  sound(0, 1);
  const mic = await m.opening;
  const minute = async (...worked) => {
    e.worked.splice(0, worked.length, ...worked);
    t.mock.timers.tick(60_000);
    await turn();
  };
  return {
    ...e,
    ...m,
    mic,
    sound,
    minute,
    said: () => m.heard.flatMap((b) => [...b]),
  };
}

test("a window that takes a whole core is replaced, and no word is lost or heard twice", async (t) => {
  const m = await running(t);
  await m.minute(3);
  await m.minute(33); // exactly half a core
  assert.equal(m.windows.length, 1);
  await m.minute(93);
  assert.equal(m.windows.length, 2);
  m.sound(0, 2); // the old one counts until the new one hears something
  assert.ok(!m.windows[0].gone);
  m.sound(1, 3);
  await turn();
  assert.ok(m.windows[0].gone);
  m.sound(0, 4);
  m.sound(1, 5);
  assert.deepEqual(m.said(), [1, 2, 5]);
  // The new one is measured by its own work.
  await m.minute(93, 2);
  assert.equal(m.windows.length, 2);
  assert.deepEqual(m.ends, []);
  m.mic.close();
  assert.ok(m.windows[1].gone);
  assert.equal(m.ipcMain.eventNames().length, 0);
  await m.minute(93, 90);
  assert.equal(m.windows.length, 2);
});

test("if the new window doesn’t work, the old one goes on and it is tried again", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const m = await running(t);
  await m.minute(60);
  m.ipcMain.emit("isaac:ear-ended", m.from(m.windows[1]), "failed");
  await turn();
  assert.ok(m.windows[1].gone);
  assert.equal(log.mock.callCount(), 1);
  m.sound(0, 2);
  assert.deepEqual(m.said(), [1, 2]);
  assert.deepEqual(m.ends, []);
  await m.minute(120);
  assert.equal(m.windows.length, 3);
});

test("switched off or unplugged while a new window opens, both are gone", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  for (const [stop, ends] of [
    [(m) => m.controller.abort(), []],
    [(m) => m.mic.close(), []],
    [
      (m) =>
        m.ipcMain.emit("isaac:ear-ended", m.from(m.windows[0]), "unplugged"),
      [1],
    ],
  ]) {
    const m = await running(t);
    await m.minute(60);
    stop(m);
    await turn();
    assert.deepEqual(
      m.windows.map((w) => !!w.gone),
      [true, true],
    );
    assert.equal(m.ipcMain.eventNames().length, 0);
    assert.deepEqual(m.ends, ends);
    t.mock.timers.reset();
  }
  assert.equal(log.mock.callCount(), 0);
});
