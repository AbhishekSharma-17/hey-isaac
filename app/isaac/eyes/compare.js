// Do two pictures of the same area show the same?
const DIFFERENT = 40; // of 255. Less is only the compression
const FEW = 150; // pixels. A blinking cursor

/** Only in the app. Tests hand in their own. */
function decode(picture) {
  const { nativeImage } = require("electron");
  const image = nativeImage.createFromBuffer(picture);
  return { ...image.getSize(), data: image.toBitmap() };
}

/** part: only this much of both, in the points of the picture. */
function isSame(a, b, pixels = decode, part = null) {
  if (Buffer.compare(a, b) === 0) return true;
  const [one, two] = [a, b].map(pixels);
  // An empty one is a picture that could not be read.
  if (
    !one.data.length ||
    one.data.length !== two.data.length ||
    one.width !== two.width
  )
    return false;
  let count = 0;
  const inPart = (n) => {
    const x = n % one.width;
    const y = Math.floor(n / one.width);
    return (
      x >= part.x && x < part.x + part.w && y >= part.y && y < part.y + part.h
    );
  };
  for (let i = 0; i < one.data.length; i += 4) {
    if (part && !inPart(i / 4)) continue;
    const far = [0, 1, 2].some(
      (c) => Math.abs(one.data[i + c] - two.data[i + c]) > DIFFERENT,
    );
    if (far && ++count > FEW) return false;
  }
  return true;
}

module.exports = { isSame };
