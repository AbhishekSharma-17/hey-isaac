// The black boxes, point by point, as Electron hands pictures over on an
// ordinary screen and on a Retina one.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { takePicture } = require("../../../app/isaac/browser/picture");

const area = { x: 0, y: 0, w: 100, h: 50 };
/** A white picture. scale: how many points it has in one of the page's. */
function image({ scale = 1, isMarked = true, lost = 0 } = {}) {
  const [width, height] = [area.w * scale, area.h * scale];
  const shown = isMarked ? scale : 1;
  return {
    isEmpty: () => false,
    getScaleFactors: () => [shown],
    getSize: () => ({ width: width / shown, height: height / shown }),
    toBitmap: () => Buffer.alloc(width * height * 4 - lost, 255),
  };
}
async function take(given, black) {
  let painted;
  const made = {
    createFromBitmap(data, size) {
      painted = { data, ...size };
      return { getSize: () => size, toJPEG: () => Buffer.from("jpeg") };
    },
  };
  const contents = { capturePage: async () => given };
  await takePicture({
    nativeImage: made,
    contents,
    area,
    black: async () => black,
  });
  return ([x, y]) => painted.data[(y * painted.width + x) * 4] === 0;
}

test("WEB-5 a box is black where it is, also on a Retina screen", async () => {
  const box = { x: 20, y: 10, w: 30, h: 10 };
  for (const [scale, isMarked] of [
    [1, true],
    [2, true],
    [2, false],
    [1.5, true],
  ]) {
    const isBlack = await take(image({ scale, isMarked }), [box]);
    const at = (x, y) =>
      isBlack([Math.floor(x * scale), Math.floor(y * scale)]);
    for (const inside of [
      [20, 10],
      [49, 19],
      [35, 15],
    ])
      assert.ok(at(...inside), `${scale}: ${inside}`);
    for (const outside of [
      [15, 15],
      [55, 15],
      [35, 5],
      [35, 25],
      [0, 0],
      [99, 49],
    ])
      assert.ok(!at(...outside), `${scale}: ${outside}`);
  }
});

test("WEB-5 no picture if its size or a box isn't clear", async () => {
  await assert.rejects(take(image({ lost: 4 }), []));
  await assert.rejects(take(image(), [{ x: NaN, y: 0, w: 10, h: 10 }]));
});
