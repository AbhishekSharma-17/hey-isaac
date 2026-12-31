// While Isaac works, macOS may not suspend it. Without this, the timers of an
// app that nobody sees stop, and a job in the background with them.

/** blocker: Electron's powerSaveBlocker. Returns keep(isBusy). */
function createAwake(blocker) {
  let id = null;
  return (isBusy) => {
    if (isBusy && id === null) id = blocker.start("prevent-app-suspension");
    if (!isBusy && id !== null) {
      blocker.stop(id);
      id = null;
    }
  };
}

module.exports = { createAwake };
