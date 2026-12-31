// The microphone that goes on because Isaac was opened (CAL-6), and goes off with
// the bar again. One that the user turned on is never touched.
// Short, so that they fit into the bar.
const reasons = {
  no_permission:
    "I can’t listen yet, but you can type. Allow the microphone in Settings, under Privacy.",
  other_app:
    "Another app uses the microphone, so I don’t listen. You can type.",
  locked: "This computer was locked, so I don’t listen. You can type.",
  no_speech:
    "The speech program isn’t running, so I don’t listen. You can type.",
  error: "The microphone isn’t ready, so I don’t listen. You can type.",
};

/**
 * mic(): the last MicState. mayListen(): false if the system would have to ask first.
 */
function createListening({ ear, mic, mayListen, say }) {
  let mine = null; // our turn, while we turned it on. Null: it isn't ours

  return {
    async start() {
      const was = mic();
      if (was.on) return;
      if (!mayListen()) return say(reasons.no_permission);
      // It was on before, and comes back by itself when the other app is done.
      if (was.reason === "other_app") return say(reasons.other_app);
      const opened = (mine = {});
      const { on, reason } = await ear
        .mic(true)
        .catch(() => ({ on: false, reason: "error" }));
      if (mine !== opened || on) return;
      mine = null;
      // Or it would go on by itself later, when nobody expects it.
      if (was.reason !== "error") await ear.mic(false).catch(() => {});
      if (Object.hasOwn(reasons, reason)) say(reasons[reason]);
    },
    async stop() {
      const opened = mine;
      mine = null;
      if (opened) await ear.mic(false);
    },
    /** The user switched it off, or the Mac did. What comes next is their own. */
    heard({ on, reason }) {
      if (!on && ["user", "locked"].includes(reason)) mine = null;
    },
  };
}

module.exports = { createListening };
