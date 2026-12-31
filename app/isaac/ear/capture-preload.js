// The only two things the microphone's window can tell Isaac.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("ear", {
  block: (sound) => ipcRenderer.send("isaac:ear-block", sound),
  ended: (why) => ipcRenderer.send("isaac:ear-ended", why),
});
