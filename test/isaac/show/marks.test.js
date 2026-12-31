// The marks: what is drawn, where, and for how long.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { FRAME, clock, display, pass, place, setUp } = require("./fakes");
const {
  badgeAt,
  cornerAt,
  overlap,
  shape,
  wordsAt,
} = require("../../../app/isaac/show/shapes");

const start = (settings) => {
  const s = setUp(settings);
  s.show.start("a");
  s.show.append("a", "Here.");
  s.show.end("a");
  return s;
};
const notes = (s) =>
  [...(s.view("bar")?.answers ?? [])].flatMap((a) => a.notes);
const point = { tool: "point", ref: 1, label: "Send" };
const room = { w: 1440, h: 900 };
const thing = { x: 600, y: 300, w: 80, h: 24 };
const isFree = (a, b) => !overlap(a, b);

test("SHW-4 every kind of mark is drawn at its thing with its words", async (t) => {
  clock(t);
  const s = start();
  const kinds = [
    { tool: "point", ref: 1, label: "Here" },
    { tool: "box", ref: 1 },
    { tool: "circle", ref: 1 },
    { tool: "underline", words: "total" },
    { tool: "highlight", words: "total" },
    { tool: "arrow", ref: 1 },
    { tool: "step", ref: 1, n: 2, label: "Then this" },
    { tool: "write", ref: 1, label: "Note" },
  ];
  for (const mark of kinds) s.show.mark("a", mark, place(100, 200, 50, 20));
  const shown = s.marks();
  assert.deepEqual(
    shown.map((m) => m.tool),
    kinds.map((m) => m.tool),
  );
  for (const { box } of shown)
    assert.deepEqual(box, { x: 100, y: 200, w: 50, h: 20 });
  assert.equal(shown[6].n, 2);
  s.show.mark("a", { tool: "clear" });
  assert.equal(s.marks().length, 0);
});

test("SHW-4 a note without a thing goes to the corner that was named, on the display of the picture", async (t) => {
  clock(t);
  const area = { x: -1280, y: 100, w: 1280, h: 800 };
  const s = start({ answers: { eyes: { latest: { ...FRAME, area } } } });
  s.show.mark("a", { tool: "write", corner: "bottom left", label: "Friday" });
  assert.equal(s.marks()[0].corner, "bottom left");
  assert.deepEqual(s.win("marks").at, {
    x: -1280,
    y: 100,
    width: 1280,
    height: 800,
  });
});

test("SHW-4 marks lie on the right spot on every display and at every zoom", async (t) => {
  clock(t);
  for (const scale of [1, 1.25, 1.5, 2, 3]) {
    const displays = [
      display(1, 0, 0, 1440, 900, 2),
      display(2, 1440, -200, 1920, 1080, scale),
      display(3, -1024, 900, 1024, 768, scale),
    ];
    const s = start({ displays });
    s.show.mark("a", point, place(1500, -150, 40, 20));
    s.show.mark("a", point, place(-1000, 910, 40, 20));
    s.show.mark("a", point, place(5, 6, 40, 20));
    const at = (x) => s.all("marks").find((w) => w.at.x === x);
    const boxOf = (w) => w.views.at(-1).marks[0].box;
    assert.deepEqual(boxOf(at(1440)), { x: 60, y: 50, w: 40, h: 20 });
    assert.deepEqual(boxOf(at(-1024)), { x: 24, y: 10, w: 40, h: 20 });
    assert.deepEqual(boxOf(at(0)), { x: 5, y: 6, w: 40, h: 20 });
  }
});

test("SHW-4 a window that the system put elsewhere doesn't shift the marks", async (t) => {
  clock(t);
  const s = start();
  s.show.mark("a", point, place(100, 200, 50, 20));
  const w = s.win("marks");
  w.win.bounds = () => ({ x: 0, y: 24, width: 1440, height: 876 });
  s.show.mark("a", point, place(300, 200, 50, 20));
  assert.deepEqual(
    s.marks().map((m) => m.box.y),
    [176, 176],
  );
});

test("SHW-4 marks follow when the system moves their window", async (t) => {
  clock(t);
  const s = start();
  s.show.mark("a", point, place(100, 200, 50, 20));
  const w = s.win("marks");
  w.win.bounds = () => ({ x: 0, y: 24, width: 1440, height: 876 });
  w.moved();
  assert.equal(s.marks()[0].box.y, 176);
});

test("SHW-5 it draws nothing when it isn't sure and says why", async (t) => {
  clock(t);
  const cases = [
    [{ none: "unsure" }, /not sure where “Send” is, so I drew nothing/],
    [{ none: "disagree" }, /not sure/],
    [{ none: "several", matches: 3 }, /there 3 times, so I marked none/],
    [{ none: "gone" }, /can’t see “Send” here, so I drew nothing/],
    [null, /not sure/],
    [undefined, /not sure/],
    [place(9000, 9000, 10, 10), /not sure/], // on no display
  ];
  for (const [found, words] of cases) {
    const s = start();
    s.show.mark("a", point, found);
    await pass(t);
    assert.equal(s.marks().length, 0);
    assert.match(notes(s).join(), words);
  }
});

test("SHW-5 a guess on a chart is always a loose circle that says “around here”", async (t) => {
  clock(t);
  const s = start();
  const loose = place(500, 400, 0, 0, { by: "pixels", loose: true });
  s.show.mark("a", { ...point, label: "Highest" }, loose);
  const [mark] = s.marks();
  assert.equal(mark.label, "Highest · around here");
  for (const tool of ["point", "box", "arrow", "step", "underline"]) {
    const { draw } = shape({ ...mark, tool }, room);
    assert.equal(draw.kind, "ring");
    assert.ok(draw.loose && draw.rx >= 30);
  }
});

test("SHW-5 a broken mark costs one sentence, never the answer", async (t) => {
  clock(t);
  const s = start();
  s.show.mark("a", point, { place: { x: NaN, y: 1, w: 1, h: 1 } });
  await pass(t);
  assert.equal(s.marks().length, 0);
  assert.equal(s.view("bar").answers[0].text, "Here.");
  assert.match(notes(s).join(), /couldn’t draw/);
});

test("SHW-10 “where is…” never scrolls or opens anything, it names how to get there", async (t) => {
  clock(t);
  const s = start();
  s.show.mark("a", point, { none: "offscreen", ref: "x" });
  await pass(t);
  assert.equal(s.marks().length, 0);
  assert.match(notes(s).join(), /“Send” is out of view. Say “take me there”/);
  // Everything that Show ever asks of the others, and none of it acts.
  const asked = Object.entries({
    tasks: s.tasks,
    eyes: s.eyes,
    gate: s.gate,
    ear: s.ear,
  }).flatMap(([name, p]) => p.calls.map(([f]) => `${name}.${f}`));
  assert.deepEqual(
    [...new Set(asked)].filter((f) => !f.endsWith(".on")),
    [],
  );
});

test("SHW-7 the marks go as soon as the screen is no longer the same", async (t) => {
  clock(t);
  let isOld = false;
  const s = start({
    answers: { eyes: { same: (_, places) => places.map(() => !isOld) } },
  });
  s.show.mark("a", point, place(10, 10, 20, 20));
  await pass(t, 5000);
  assert.equal(s.marks().length, 1);
  isOld = true;
  await pass(t, 900);
  assert.equal(s.marks().length, 0);
  assert.equal(s.win("marks").isShown, false);
});

test("SHW-7 if nobody can say whether the screen is the same, the marks go", async (t) => {
  clock(t);
  for (const what of [{ never: true }, { fails: "gone" }]) {
    const s = start();
    s.eyes.next("same", what);
    s.show.mark("a", point, place(10, 10, 20, 20));
    await pass(t, 3500);
    assert.equal(s.marks().length, 0, JSON.stringify(what));
  }
});

test("SHW-7 marks of a new picture are watched too, and the old ones go alone", async (t) => {
  clock(t);
  const s = start({
    answers: { eyes: { same: (id, places) => places.map(() => id !== 7) } },
  });
  s.show.mark("a", point, place(10, 10, 20, 20));
  const next = place(50, 10, 20, 20);
  s.show.mark(
    "a",
    { ...point, label: "New" },
    {
      ...next,
      place: { ...next.place, frameId: 8 },
    },
  );
  await pass(t, 1000);
  assert.deepEqual(
    s.marks().map((m) => m.label),
    ["New"],
  );
});

test("SHW-7 of several marks only the one goes whose own thing changed", async (t) => {
  clock(t);
  const same = (_, places) => places.map((p) => p.x > 40);
  const s = start({ answers: { eyes: { same } } });
  s.show.mark("a", { ...point, label: "Old" }, place(10, 10, 20, 20));
  s.show.mark("a", { ...point, label: "Still there" }, place(90, 10, 20, 20));
  await pass(t, 1000);
  assert.deepEqual(
    s.marks().map((m) => m.label),
    ["Still there"],
  );
});

test("SHW-7 a mark whose answer was never shown doesn't stay for ever", async (t) => {
  clock(t);
  const s = setUp();
  s.show.start("a");
  s.show.mark("a", point, place(10, 10, 20, 20));
  await pass(t, 29_000);
  assert.equal(s.marks().length, 1);
  await pass(t, 3000);
  assert.equal(s.marks().length, 0);
});

test("SHW-4 the tip of an arrow touches its thing and never lies on it", () => {
  const boxes = [
    thing,
    { x: 2, y: 2, w: 30, h: 20 },
    { x: 1400, y: 870, w: 38, h: 28 },
    { x: 0, y: 860, w: 1440, h: 40 },
  ];
  for (const box of boxes)
    for (const tool of ["point", "arrow"]) {
      const { start, end } = shape({ tool, box }, room).draw;
      const far = (v, low, size) => Math.max(low - v, v - low - size, 0);
      const gap = Math.max(far(end.x, box.x, box.w), far(end.y, box.y, box.h));
      assert.equal(gap, 3);
      for (const p of [start, end])
        assert.ok(p.x >= 0 && p.y >= 0 && p.x <= room.w && p.y <= room.h);
    }
});

test("SHW-4 the words stay on the screen and off the marked thing", () => {
  const size = { w: 160, h: 26 };
  for (const tool of ["point", "arrow", "box", "circle", "underline", "step"])
    for (const x of [0, 5, 700, 1300, 1400])
      for (const y of [0, 5, 450, 860, 875]) {
        const box = { x, y, w: 38, h: 20 };
        const at = wordsAt(shape({ tool, box }, room), size, room, []);
        assert.ok(at.x >= 0 && at.x + at.w <= room.w, `${tool} ${x} ${y}`);
        assert.ok(at.y >= 0 && at.y + at.h <= room.h, `${tool} ${x} ${y}`);
        assert.ok(isFree(at, box), `${tool} ${x} ${y} covers its thing`);
      }
});

test("SHW-4 a circle around a name hugs it and cuts through nothing beside it", () => {
  const name = { x: 300, y: 200, w: 180, h: 18 };
  const { draw, area } = shape({ tool: "circle", box: name }, room);
  assert.equal(draw.round, area.h / 2, "round at both ends");
  assert.ok(area.x < name.x && area.x + area.w > name.x + name.w);
  assert.ok(area.h <= name.h + 16, "the lines above and below stay free");
  // What is about as high as wide gets a real circle.
  const icon = shape({ tool: "circle", box: { ...thing, w: 30 } }, room).draw;
  assert.equal(icon.kind, "ring");
});

test("SHW-4 words, numbers and notes keep off each other", () => {
  const size = { w: 100, h: 26 };
  const made = shape({ tool: "box", box: thing }, room);
  const first = wordsAt(made, size, room, []);
  assert.ok(isFree(wordsAt(made, size, room, [first]), first));
  const a = cornerAt("top right", size, room, []);
  const b = cornerAt("top right", size, room, [a]);
  assert.ok(isFree(a, b));
  const edge = badgeAt({ x: -3, y: -3 }, 24, room);
  assert.deepEqual([edge.x, edge.y], [2, 2]);
});

test("SHW-4 an arrow with two ends runs from one thing to the other", async (t) => {
  clock(t);
  const s = start();
  const to = { x: 600, y: 200, w: 50, h: 20, frameId: FRAME.frameId };
  const found = { ...place(100, 200, 50, 20), to };
  s.show.mark("a", { tool: "arrow", ref: 1, x2: 1, y2: 1 }, found);
  const [mark] = s.marks();
  const { draw } = shape(mark, room);
  assert.deepEqual([draw.start.y, draw.end.y], [210, 210]);
  assert.ok(Math.abs(draw.start.x - 153) < 1e-6 && draw.end.x === 597);
});
