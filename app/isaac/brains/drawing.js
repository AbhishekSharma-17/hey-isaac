// The test pictures for a model nobody knows: six coloured shapes on white.
const { deflateSync, crc32 } = require("node:zlib");

const colours = {
  red: [220, 30, 30],
  blue: [30, 70, 220],
  green: [20, 150, 60],
  black: [0, 0, 0],
  orange: [255, 140, 0],
  purple: [130, 40, 170],
};
const names = Object.keys(colours);

/** Six shapes, circles and squares, each { name, x, y, size } around its centre. */
const shapes = (places) =>
  places.map(([x, y, size], i) => ({
    name: `${names[i]} ${i % 2 ? "square" : "circle"}`,
    colour: colours[names[i]],
    round: i % 2 === 0,
    x,
    y,
    size,
  }));

const inside = (s, x, y) => {
  const [dx, dy] = [x - s.x, y - s.y];
  return s.round
    ? dx * dx + dy * dy <= s.size * s.size
    : Math.max(Math.abs(dx), Math.abs(dy)) <= s.size;
};

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A PNG with the shapes on white. */
function draw(width, height, all) {
  const row = 1 + width * 3; // a filter byte, then red, green and blue
  const pixels = Buffer.alloc(row * height, 255);
  for (let y = 0; y < height; y++) pixels[y * row] = 0;
  for (const s of all)
    for (let y = s.y - s.size; y <= s.y + s.size; y++)
      for (let x = s.x - s.size; x <= s.x + s.size; x++)
        if (inside(s, x, y)) pixels.set(s.colour, y * row + 1 + x * 3);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8); // 8 bits each, colours without transparency
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const scene = (width, height, places) => {
  const all = shapes(places);
  return { width, height, shapes: all, picture: draw(width, height, all) };
};
// Some lie beyond 1000 pixels and none on a diagonal, so that each way of
// counting gives a different place.
const first = () =>
  scene(1400, 900, [
    [1250, 130, 40],
    [200, 620, 40],
    [1120, 480, 35],
    [330, 210, 35],
    [820, 790, 30],
    [610, 330, 30],
  ]);
const second = () =>
  scene(1100, 760, [
    [140, 520, 35],
    [960, 260, 35],
    [480, 660, 30],
    [1030, 610, 30],
    [300, 130, 30],
    [700, 400, 30],
  ]);

module.exports = { first, second, inside };
