// The one way to a picture of the browser. What may not be seen is black before
// it leaves this file.
const areas = require("../eyes/areas");

const LONGEST = 1280; // as on the screen
const SETTLE_MS = 100;
const BESIDE = 2; // points around a box. A frame or a shadow can lie outside of it

async function shoot(contents) {
  for (let left = 2; ; left--)
    try {
      const image = await contents.capturePage(undefined, { stayHidden: true });
      if (!image.isEmpty()) return image;
      throw Error("empty");
    } catch (error) {
      // A page that was never shown draws itself only after the first try.
      if (!left) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
}

/**
 * A window that nobody sees draws only when it is asked. Until then a click
 * misses whatever is new in it.
 */
async function draw(contents) {
  await shoot(contents).catch(() => {});
}

/** Paints boxes black, in a picture of four bytes a point. */
function blacken({ data, width, height }, area, boxes) {
  const paint = (n, most) => Math.min(most, Math.max(0, n));
  const [sx, sy] = [width / area.w, height / area.h];
  for (const { x, y, w, h } of boxes) {
    const from = paint(Math.floor((x - BESIDE) * sx), width);
    const to = paint(Math.ceil((x + w + BESIDE) * sx), width);
    const last = paint(Math.ceil((y + h + BESIDE) * sy), height);
    for (
      let row = paint(Math.floor((y - BESIDE) * sy), height);
      row < last;
      row++
    )
      for (let p = (row * width + from) * 4; p < (row * width + to) * 4; p += 4)
        data.writeUInt32LE(0xff000000, p);
  }
  return data;
}

/** All its points. On a Retina screen a picture calls itself half as large. */
function pointsOf(image) {
  const scale = Math.max(...image.getScaleFactors());
  const size = image.getSize();
  const [width, height] = [size.width, size.height].map((n) =>
    Math.round(n * scale),
  );
  const data = image.toBitmap({ scaleFactor: scale });
  if (!data.length || data.length !== width * height * 4)
    throw Error("a picture without a clear size"); // or the black would be elsewhere
  return { data, width, height };
}

/**
 * black(): the boxes to hide, read again after the picture was taken.
 * settles: a picture can be older than the moment it is asked for, so one is
 * thrown away and the page has a moment in which nothing may move.
 */
async function takePicture({ nativeImage, contents, area, black, settles }) {
  if (settles) {
    await draw(contents);
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  }
  const image = await shoot(contents);
  const boxes = await black();
  if (!boxes.every(areas.proper)) throw Error("a box without a place");
  const points = pointsOf(image);
  const { width, height } = points;
  const data = blacken(points, area, boxes);
  const whole = nativeImage.createFromBitmap(data, { width, height });
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  const small =
    scale < 1 ? whole.resize({ width: Math.round(width * scale) }) : whole;
  const size = small.getSize();
  return { picture: small.toJPEG(80), ...size, area };
}

module.exports = { draw, takePicture };
