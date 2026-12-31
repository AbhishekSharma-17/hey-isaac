// Who reads what was said on this computer: Whisper base, or the model that the
// user chose. Whisper stays beside it. It takes over while the other one loads
// or if that one fails.
const { within } = require("./wait");

const patience = 2000; // ms for the other one, and then Whisper reads it
const pause = 30_000; // ms before it is started again if that went wrong

/**
 * whisper, other: see local.js. isOn(): the user chose the other one, and it is there.
 */
function createReader({ whisper, other, isOn }) {
  let triedAt = -Infinity;
  function prepare() {
    if (performance.now() - triedAt < pause) return;
    triedAt = performance.now();
    other.warm().catch(() => {}); // it says itself what went wrong
  }

  return {
    available: () => isOn() || whisper.available(),
    async warm() {
      if (!isOn()) return whisper.warm();
      if (!other.isWarm()) whisper.warm().catch(() => {});
      return other.warm().catch(() => whisper.warm());
    },
    async read(pcm, options = {}) {
      if (!isOn()) return whisper.read(pcm, options);
      if (!(await whisper.available())) return other.read(pcm, options);
      if (!other.isWarm()) {
        prepare();
        return whisper.read(pcm, options);
      }
      try {
        // A long sentence may take longer, for as long as it is itself.
        const ms = patience + pcm.length / 32;
        return await within(ms, other.read(pcm, options));
      } catch (error) {
        if (options.signal?.aborted || !(await whisper.available()))
          throw error;
        return whisper.read(pcm, options);
      }
    },
    hasTime: (isShort) =>
      whisper.hasTime(isShort) &&
      (!isOn() || !other.isWarm() || other.hasTime(isShort)),
  };
}

module.exports = { createReader };
