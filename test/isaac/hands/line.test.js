const test = require("node:test");
const assert = require("node:assert/strict");
const { lineThrough } = require("../../../app/isaac/hands/line");

const gaps = (line) =>
  line.slice(1).map((p, i) => Math.hypot(p.x - line[i].x, p.y - line[i].y));

test("a circle of twelve points is drawn round and closed", () => {
  const at = (i) => (i / 12) * 2 * Math.PI;
  const points = Array.from({ length: 13 }, (_, i) => ({
    x: 300 + 100 * Math.cos(at(i)),
    y: 300 + 100 * Math.sin(at(i)),
  }));
  const line = lineThrough(points);
  for (const p of line) {
    const r = Math.hypot(p.x - 300, p.y - 300);
    assert.ok(Math.abs(r - 100) < 1.5, `${r}`); // straight pieces: 3.4 off
  }
  assert.ok(Math.max(...gaps(line)) < 6);
});

test("a square keeps its corners and straight sides", () => {
  const line = lineThrough([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
    { x: 0, y: 0 },
  ]);
  const off = ({ x, y }) =>
    Math.min(...[x, y].map((v) => Math.min(Math.abs(v), Math.abs(v - 100))));
  assert.ok(line.every((p) => off(p) < 0.01));
  assert.ok(line.every((p) => p.x > -0.01 && p.x < 100.01));
});

test("a long line has no endless number of steps, and equal points do no harm", () => {
  const p = (x) => ({ x, y: x });
  assert.ok(lineThrough([p(0), p(9000)]).length <= 1002);
  const line = lineThrough([p(5), p(5), p(50), p(50)]);
  assert.ok(line.every((q) => Number.isFinite(q.x)));
  assert.equal(lineThrough([p(5), p(5)]).length, 1);
});
