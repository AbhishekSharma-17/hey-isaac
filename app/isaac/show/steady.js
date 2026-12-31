// On X11 the window manager hears a moment late that a window was hidden. If it
// is shown again by then, it stays away for good, while Electron says that it is
// there: no Stop, and what the user types goes to the app behind.
const moment = 100; // ms

/** Shows and hides this window, with a moment in between where that is needed. */
function steady(win, platform = process.platform) {
  let hiddenAt = -Infinity;
  let wish = null; // the last one to show it that still waits
  return {
    isShown: () => !!wish || win.isVisible(),
    /** `show` runs at once, or a moment later if it was hidden just now. */
    async appear(show) {
      const mine = (wish = {});
      const left = hiddenAt + moment - performance.now();
      if (platform === "linux" && left > 0)
        await new Promise((resolve) => setTimeout(resolve, left));
      if (wish !== mine) return; // hidden again, or shown in another way
      wish = null;
      if (!win.isDestroyed()) show();
    },
    vanish() {
      wish = null;
      if (win.isVisible()) hiddenAt = performance.now();
      win.hide();
    },
  };
}

module.exports = { steady };
