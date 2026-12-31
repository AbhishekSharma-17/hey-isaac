// How loud a block of sound is, and how loud the room is by itself.
/** A WAV file. The microphone sends blocks of 20 ms, mono, 16 bits a sample. */
function wavFile(data, rate) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
const wave = (data, rate = 24000) =>
  "data:audio/wav;base64," + wavFile(data, rate).toString("base64");
const audible = 380 ** 2;
function power(data, ceiling = Infinity) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 2)
    sum += Math.min(data.readInt16LE(i) ** 2, ceiling);
  return sum / (data.length / 2);
}
function isLoud(data) {
  return power(data) > audible;
}
// A fan or a hissing headset can stay above the fixed limit all day, and then
// no request ever seems to end. Speech always has gaps, so the quietest moments
// of the last three seconds are the room itself.
class Room {
  levels = [];
  floor = 0;
  limit = audible;
  // A single hit on a key can carry more energy than a whole vowel. When
  // waiting for speech to begin, cap what its peak counts for. The audio itself
  // stays the same.
  loud(data, limitPeaks) {
    const level = power(data);
    this.levels.push(level);
    if (this.levels.length > 150) {
      this.levels.shift();
      this.floor = this.levels.toSorted((a, b) => a - b)[7];
      // Three times the room, but never more than clear speech, or nobody
      // could make a spoken “stop” heard. A room that is about as loud as
      // clear speech needs a little more than itself, or no request would end.
      this.limit = Math.max(
        audible,
        Math.min(
          this.floor * 3 ** 2,
          Math.max(4096 ** 2, this.floor * 1.7 ** 2),
        ),
      );
    }
    const { limit } = this;
    return (limitPeaks ? power(data, limit * 4 ** 2) : level) > limit;
  }
}
module.exports = { Room, audible, isLoud, power, wave, wavFile };
