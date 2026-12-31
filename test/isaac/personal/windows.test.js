const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { test } = require("node:test");
const { createWindows } = require("../../../app/isaac/personal/windows");

test("a window comes up once its page is loaded and drawn, in any order", async () => {
  for (const order of [
    ["loaded", "drawn"],
    ["drawn", "loaded"],
  ]) {
    let shown = 0;
    let win;
    class BrowserWindow extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), {
        setWindowOpenHandler() {},
        insertCSS: async () => "key",
      });
      constructor() {
        super();
        win = this;
      }
      loadFile = async () => {};
      isDestroyed = () => false;
      show = () => shown++;
    }
    const electron = { BrowserWindow, ipcMain: { handle() {} } };
    const personal = { get: () => "graphite", on: () => () => {} };
    const windows = createWindows({
      electron,
      personal,
      desk: {},
      themeCss: () => "",
      tr: (text) => text,
    });
    windows.setup();
    const happens = {
      loaded: () => win.webContents.emit("did-finish-load"),
      drawn: () => win.emit("ready-to-show"),
    };
    const settle = () => new Promise(setImmediate);
    happens[order[0]]();
    await settle();
    assert.equal(shown, 0, order[0]);
    happens[order[1]]();
    await settle();
    assert.equal(shown, 1);
  }
});
