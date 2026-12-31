// The only door of the settings and setup pages to the app, see windows.js.
const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("isaac", {
  ask: (name, ...args) => ipc.invoke("personal:ask", name, ...args),
  onChange: (listener) => ipc.on("personal:changed", (_, key) => listener(key)),
  onSection: (listener) =>
    ipc.on("personal:section", (_, name) => listener(name)),
});
