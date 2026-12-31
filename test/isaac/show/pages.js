// Runs the checks of the real windows and pages. Electron runs this file without
// a screen, and window.test.js starts it and reads what it found. In plain node
// it is only the list of the checks.
const checks = { ...require("./pages-text"), ...require("./pages-look") };

async function main() {
  const { app, BrowserWindow, screen } = require("electron");
  const { stage } = require("./stage");
  app.on("window-all-closed", () => {});
  await app.whenReady();
  const only = process.env.ONLY;
  for (const [name, check] of Object.entries(checks)) {
    if (only && !name.includes(only)) continue;
    let wrong = null;
    // A check that hangs must not hide the others.
    const late = new Promise((_, no) => setTimeout(no, 20_000, Error("late")));
    try {
      await Promise.race([check(stage), late]);
    } catch (error) {
      wrong = error.stack;
    }
    console.log("RESULT " + JSON.stringify([name, wrong]));
    screen.removeAllListeners();
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
  }
  app.exit(0);
}

module.exports = { checks };
if (process.versions.electron) main();
