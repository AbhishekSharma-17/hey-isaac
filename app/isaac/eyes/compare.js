// Do two pictures of the same area show the same?
const DIFFERENT = 40; // of 255. Less is only the compression
const FEW = 150; // pixels. A blinking cursor
const LEAST = 40;

/** Only in the app. Tests hand in their own. */
function decode(picture) {
  const { nativeImage } = require("electron");
  const image = nativeImage.createFromBuffer(picture);
  return { ...image.getSize(), data: image.toBitmap() };
}

/** For each part, in the points of the picture: does it look the same in both? */
function sameParts(a, b, pixels = decode, parts) {
  if (Buffer.compare(a, b) === 0) return parts.map(() => true);
  const [one, two] = [a, b].map(pixels);
  const { width, data } = one;
  // An empty one is a picture that could not be read.
  if (!data.length || data.length !== two.data.length || width !== two.width)
    return parts.map(() => false);
  const height = data.length / 4 / width;
  return parts.map((part) => {
    const [left, top] = [part.x, part.y].map((v) => Math.max(0, v));
    const right = Math.min(width, part.x + part.w);
    const bottom = Math.min(height, part.y + part.h);
    // A name has few pixels, so in a small place fewer count.
    const few = Math.min(FEW, Math.max(LEAST, (part.w * part.h) / 25));
    let count = 0;
    for (let y = top; y < bottom; y++)
      for (let x = left; x < right; x++) {
        const i = (y * width + x) * 4;
        const far = [0, 1, 2].some(
          (c) => Math.abs(data[i + c] - two.data[i + c]) > DIFFERENT,
        );
        if (far && ++count > few) return false;
      }
    return true;
  });
}
/** part: only this much of both. */
function isSame(a, b, pixels, part) {
  const all = { x: 0, y: 0, w: Infinity, h: Infinity };
  return sameParts(a, b, pixels, [part ?? all])[0];
}

module.exports = { isSame, sameParts };
