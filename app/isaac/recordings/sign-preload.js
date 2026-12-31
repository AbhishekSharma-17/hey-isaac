// Runs inside the red sign. Only a real click ends a recording.
const { ipcRenderer } = require("electron");

ipcRenderer.on("isaac:recording", (_, words) => {
  for (const id of ["title", "finish", "cancel"]) {
    const it = document.getElementById(id);
    it.textContent = words[id] ?? "";
    it.hidden = !words[id]; // a warning has no buttons
  }
  ipcRenderer.send("isaac:recording-shown");
});
addEventListener("DOMContentLoaded", () => {
  document.onclick = (event) => {
    const { id } = event.target.closest("button") ?? {};
    if (event.isTrusted && id) ipcRenderer.send("isaac:recording-end", id);
  };
});
