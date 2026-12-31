// The only door of the browser's bar to the app, see window.js. Websites have none.
const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("browser", {
  platform: process.platform,
  do: (what, value) => ipc.send("browser:do", what, value),
  onState: (listener) => ipc.on("browser:state", (_, state) => listener(state)),
});
