// The only door of the bar, the card and the marks to the app. The app says
// what to show. A page can only tell the names that its own window knows, see
// windows.js, and none of them clicks or approves anything.
const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("app", {
  onView: (show) => {
    ipc.on("show:view", (_, view) => show(view));
  },
  tell: (name, value) => ipc.send("show:tell", name, value),
});
