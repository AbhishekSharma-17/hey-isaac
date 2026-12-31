// Freehand (SHW-11): the wish for it in words, and from points to a calm line.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { clock, display, pass, setUp } = require("./fakes");
const { asksForSketch } = require("../../../app/isaac/show/sketch-wish");
const { calm } = require("../../../app/isaac/show/sketch");
const { requests } = require("./sketch-requests.json");
const { pathOf, shape } = require("../../../app/isaac/show/shapes");

test("SHW-11 the code knows a wish for a sketch from any other request", () => {
  const wishes = [
    "Sketch a lighthouse in the empty space",
    "Sketch for me a cat",
    "sketch how the water flows here",
    "Hey Isaac, can you sketch the route on the map?",
    "Could you please doodle a hat on the photo",
    "Please scribble a star next to the total.",
    "Draw me a quick sketch of a boat",
    "Draw a sketch",
    "Make a rough little sketch of the kitchen here",
    "Give me a doodle of a cat",
    "I’d like a sketch of the stage",
    "I want you to sketch the way to the library",
    "Draw freehand around the three cheapest ones",
    "Draw a line by hand from the café to the station",
    "Draw a freehand circle around it",
    "Freehand circle around the total, please",
    "Zoom in and sketch a path to the door",
    "Find the bakery on the map, then sketch the way there",
    "Show me with a sketch how this works",
    "Why don’t you sketch it?",
    "No, sketch it",
    "A quick sketch of the poster, please",
    "Don’t draw a box, sketch it",
    "Draw a sketch and label it",
    "Draw me a sketch and explain it",
    "I want a sketch and a short text",
    "Can you make a quick sketch and add the names",
    "Give me a doodle or two",
    "Would you mind sketching it?",
    "Would you mind making a sketch of it?",
    "I’d love a sketch of it",
    "Circle the total\nSketch a star next to it",
  ];
  const others = [
    "Draw a circle around it",
    "Draw a box around the total",
    "Circle the cheapest one",
    "Draw an arrow to the button",
    "Underline the date and highlight the price",
    "Where is the export button?",
    "Open Sketch",
    "Open Figma and Sketch",
    "Sketch is not opening, restart it",
    "Sketch and Figma are both open, close them",
    "Close Figma and Sketch or Photoshop",
    "Would you mind not sketching?",
    "Compare Figma and Sketch for me",
    "Open the sketch from Priya",
    "Send the sketch to Marta",
    "Find the sketches folder",
    "Rename this file to sketch 2",
    "Draw a circle around the doodle",
    "Make a doodle poll for the dinner",
    "Tell Priya to sketch the new kitchen",
    "Type “sketch a cat” into the search box",
    "Search for how to draw freehand",
    "Which tool draws freehand in Preview?",
    "Don’t sketch, just circle it",
    "Circle it without a sketch",
    "No sketch please",
    "Stop sketching",
  ];
  for (const text of wishes) assert.equal(asksForSketch([text]), true, text);
  for (const text of others) assert.equal(asksForSketch([text]), false, text);
});

test("SHW-11 the ten requests for the test with a real AI all ask for a sketch", () => {
  assert.equal(new Set(requests.map((r) => r.screen)).size, 10);
  for (const { request, look } of requests) {
    assert.equal(asksForSketch([request]), true, request);
    assert.ok(look);
  }
});

test("SHW-11 of a request and its corrections the last word on sketching counts", () => {
  assert.equal(asksForSketch(["Circle the total", "no, sketch it"]), true);
  assert.equal(asksForSketch(["Sketch a star", "a bit larger"]), true);
  assert.equal(
    asksForSketch(["Sketch a star", "don’t sketch, circle it"]),
    false,
  );
});

const round = (n, r, at = { x: 200, y: 200 }, shake = () => 0) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const turn = (2 * Math.PI * i) / n;
    const far = r + shake(i);
    return { x: at.x + far * Math.cos(turn), y: at.y + far * Math.sin(turn) };
  });
/** Points on the drawn curve itself, ten for each piece. */
function drawn(path) {
  const n = path.match(/-?[\d.]+/g).map(Number);
  const all = [];
  for (let i = 0; i + 8 <= n.length; i += 6)
    for (let t = 0; t <= 1; t += 0.1) {
      const u = 1 - t;
      const on = (k) =>
        u ** 3 * n[i + k] +
        3 * u * u * t * n[i + 2 + k] +
        3 * u * t * t * n[i + 4 + k] +
        t ** 3 * n[i + 6 + k];
      all.push({ x: on(0), y: on(1) });
    }
  return all;
}
const far = (p, c = { x: 200, y: 200 }) => Math.hypot(p.x - c.x, p.y - c.y);

test("SHW-11 a few points of a circle become round, and many shaky ones become calm", () => {
  for (const p of drawn(pathOf(calm(round(8, 100)))))
    assert.ok(Math.abs(far(p) - 100) < 2, `${far(p)}`);
  const shaky = round(400, 100, undefined, (i) => 2 * Math.sin(i * 37));
  const line = calm(shaky);
  assert.ok(line.length < 150, `${line.length} points are left`);
  for (const p of drawn(pathOf(line)))
    assert.ok(Math.abs(far(p) - 100) < 1, `${far(p)}`);
  // It bends one way only, so no wave is left to see.
  const turns = line
    .slice(4, -4)
    .map((p, i, all) => [all[i - 1], p, all[i + 1]])
    .filter(([a, , b]) => a && b)
    .map(([a, p, b]) => (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x));
  assert.ok(turns.filter((turn) => turn < 0).length < turns.length / 10);
  // Small things, such as an eye, keep their size.
  for (const p of drawn(pathOf(calm(round(40, 8)))))
    assert.ok(Math.abs(far(p) - 8) < 2, `${far(p)}`);
});

test("SHW-11 a real corner stays a corner, and a line keeps both ends", () => {
  const house = [
    { x: 100, y: 300 },
    { x: 100, y: 200 },
    { x: 200, y: 120 },
    { x: 300, y: 200 },
    { x: 300, y: 300 },
    { x: 100, y: 300 },
  ];
  const line = calm(house);
  assert.deepEqual(line, house);
  for (const { x, y } of drawn(pathOf(line)))
    assert.ok(x >= 99.9 && x <= 300.1 && y >= 119.9 && y <= 300.1);
  const long = Array.from({ length: 500 }, (_, i) => ({ x: i, y: i / 2 }));
  assert.deepEqual([calm(long)[0], calm(long).at(-1)], [long[0], long[499]]);
});

test("SHW-11 without a real line there is nothing to draw", () => {
  const spot = { x: 5, y: 5 };
  for (const points of [
    [],
    [spot],
    Array(500).fill(spot),
    [spot, { x: 7, y: 6 }],
  ])
    assert.equal(calm(points), null);
});

const start = (settings) => {
  const s = setUp(settings);
  s.show.start("a");
  s.show.append("a", "Here.");
  s.show.end("a");
  return s;
};
const notes = (s) => s.view("bar").answers.flatMap((a) => a.notes);
const sketch = {
  tool: "freehand",
  points: [
    { x: 100, y: 50 },
    { x: 200, y: 150 },
    { x: 300, y: 50 },
  ],
};
/** As Eyes answers for a place in a picture. */
const area = (x, y, w, h) => ({
  place: { x, y, w, h, frameId: 7 },
  by: "pixels",
  loose: true,
});

test("SHW-11 the points lie on the right spot on every display and at every zoom", async (t) => {
  clock(t);
  for (const scale of [1, 1.5, 2]) {
    const displays = [
      display(1, 0, 0, 1440, 900, 2),
      display(2, -1280, 100, 1280, 800, scale),
    ];
    const s = start({ displays });
    // Twice as wide and half as high on the screen as in the picture.
    s.show.mark(
      "a",
      { ...sketch, label: "This way" },
      area(-1000, 200, 400, 50),
    );
    const [mark] = s.marks();
    assert.deepEqual(mark.line, [
      { x: 280, y: 100 },
      { x: 480, y: 150 },
      { x: 680, y: 100 },
    ]);
    assert.equal(
      mark.label,
      "This way",
      "it is drawn as meant, not “around here”",
    );
    const { draw } = shape(mark, { w: 1280, h: 800 });
    assert.deepEqual([draw.kind, draw.line], ["sketch", mark.line]);
  }
});

test("SHW-11 a straight line stays straight", async (t) => {
  clock(t);
  const s = start();
  const points = [10, 60, 110].map((x) => ({ x, y: 40 }));
  s.show.mark("a", { tool: "freehand", points }, area(5, 20, 50, 0));
  assert.deepEqual(
    s.marks()[0].line.map(({ x, y }) => [x, y]),
    [
      [5, 20],
      [30, 20],
      [55, 20],
    ],
  );
});

test("SHW-11 a sketch goes with its window, with its answer and with “clear”", async (t) => {
  clock(t);
  let isOld = false;
  const s = start({
    answers: { eyes: { same: (_, places) => places.map(() => !isOld) } },
  });
  const again = () => s.show.mark("a", sketch, area(10, 10, 200, 100));
  again();
  again();
  assert.equal(s.marks().length, 2, "a sketch can have several lines");
  s.show.mark("a", { tool: "clear" });
  assert.equal(s.marks().length, 0);
  again();
  isOld = true;
  await pass(t, 900);
  assert.equal(s.marks().length, 0);
  isOld = false;
  again();
  s.show.clear("a");
  assert.equal(s.marks().length, 0);
});

test("SHW-11 a sketch without a line or without a place isn’t drawn and says so", async (t) => {
  clock(t);
  const dot = { x: 1, y: 1 };
  for (const [mark, found, words] of [
    [{ ...sketch, points: [] }, undefined, /couldn’t draw that sketch/],
    [{ tool: "freehand" }, undefined, /couldn’t draw/],
    [{ ...sketch, points: [dot, dot] }, area(1, 1, 0, 0), /couldn’t draw/],
    [sketch, undefined, /couldn’t draw/],
    [sketch, { none: "unsure" }, /couldn’t draw/],
    [sketch, { none: "gone" }, /screen changed/],
    [sketch, area(9000, 9000, 10, 10), /couldn’t draw/], // on no display
  ]) {
    const s = start();
    s.show.mark("a", mark, found);
    await pass(t);
    assert.equal(s.marks().length, 0);
    assert.match(notes(s).join(), words);
    assert.equal(s.view("bar").answers[0].text, "Here.");
  }
});
