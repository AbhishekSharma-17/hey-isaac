// Runs inside the Pause window. A button counts as soon as the mouse goes down
// on it, not when the finger lifts.
const { ipcRenderer } = require("electron");
const get = (id) => document.getElementById(id);

ipcRenderer.on("isaac:pause", (_, words) => {
  for (const id of ["main", "side"]) {
    get(id).textContent = words[id];
    get(id).hidden = !words[id];
  }
  const { width, height } = document
    .querySelector("main")
    .getBoundingClientRect();
  ipcRenderer.send("isaac:pause-size", Math.ceil(width), Math.ceil(height));
});

addEventListener("DOMContentLoaded", () => {
  let last = null; // where the mouse was while the window is being moved
  document.onpointerdown = (event) => {
    if (!event.isTrusted || event.button !== 0) return;
    const button = event.target.closest("button")?.id;
    if (button) return ipcRenderer.send("isaac:pause-press", button);
    last = event;
    document.body.setPointerCapture(event.pointerId);
  };
  document.onpointermove = (event) => {
    if (!last || !event.buttons) return void (last = null);
    ipcRenderer.send(
      "isaac:pause-move",
      event.screenX - last.screenX,
      event.screenY - last.screenY,
    );
    last = event;
  };
  document.onpointerup = () => (last = null);
});
