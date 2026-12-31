// Esc as a shortcut for Pause while Isaac works (CTL-1, CTL-4). The computer's
// own library turns its stop switch before we hear of the key. The buttons for
// Pause and Stop are in the bar.
const { bounded } = require("./time");

const ESC = "isaac-pause";
const LIMIT = 5000;

/** onPause: what Esc means. onTrouble(text): Esc is taken. */
function createStopControls(computer, { onPause, onTrouble }) {
  let wanted = "off";
  let esc = false; // also true if we don't know
  let busy = null;

  computer.on("hotkey", ({ id, phase }) => {
    if (id === ESC && phase === "down" && wanted === "working") onPause("esc");
  });

  async function setEsc(on) {
    if (!on) {
      await bounded(computer.hotkeys.release(ESC), LIMIT);
      esc = false;
      return;
    }
    esc = true;
    try {
      const chord = ["escape", { halts: true }];
      await bounded(computer.hotkeys.register(ESC, ...chord), LIMIT);
    } catch {
      onTrouble("Esc doesn’t work right now. Use Pause in the bar.");
    }
  }

  // Calls go out one after the other, and the last wish wins.
  async function follow() {
    await null; // what is wished in the same moment counts too
    let failed = 0;
    while (esc !== (wanted === "working") && failed < 3)
      await setEsc(wanted === "working").catch(() => failed++);
    busy = null; // right here, or a wish in between would never be done
  }

  function set(mode) {
    wanted = mode;
    busy ??= follow();
    return busy;
  }

  return {
    set,
    /** Resolves once Esc works or the user knows that it doesn't. No step may come before. */
    ready: async () => void (wanted === "working" && (await set("working"))),
  };
}

module.exports = { createStopControls };
