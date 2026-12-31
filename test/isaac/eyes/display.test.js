// EYE-1: the picture shows the display: the window in front, the desktop and the Dock.
const test = require("node:test");
const assert = require("node:assert/strict");
const areas = require("../../../app/isaac/eyes/areas");
const { at, button, desk, password, shows, word } = require("./desk");

const display = { x: 0, y: 0, w: 1600, h: 1000 };
const front = { x: 100, y: 50, w: 1000, h: 700, title: "Demo" };
const win = (pid, more) => ({ id: pid, pid, app: "x", layer: 0, ...more });
const strip = { x: 400, y: 920, w: 800, h: 80 };
const icon = (ref, name, x, more) => ({
  ...button(ref, name, 925, { x, w: 70, h: 70, role: "item" }),
  ...more,
});
const dock = [icon("calc", "Calculator", 500), icon("bin", "Bin", 1100)];

/** A desk with a whole display, a Dock and these other windows. */
function wide(start, { over = [], under = [], docked = dock, ...more } = {}) {
  const all = desk(
    {
      window: front,
      screen: display,
      controls: [button("save", "Save", 100, { x: 200 })],
      ...start,
    },
    { displays: () => [{ x: 0, y: 0, width: 1600, height: 1000 }], ...more },
  );
  const { c } = all;
  c.windows.list = async () => [
    win(9, { ...display, layer: 20, clear: true, dock: true }),
    ...over,
    ...(c.now().window && !start?.away ? [win(100, { ...front, id: 1 })] : []),
    ...under,
  ];
  const { read, frame } = c;
  c.read = async (pid, options) =>
    pid === 9
      ? {
          texts: [],
          complete: true,
          web: null,
          webAreas: [],
          passwordActive: false,
          app: { pid: 9, name: "Dock", bundle: "com.apple.dock" },
          window: { ...strip, id: null, title: "", modal: false },
          controls: docked,
        }
      : read(pid, options);
  c.frame = async (ref) => {
    const found = docked.find((d) => d.ref === ref);
    return found
      ? { ...areas.middle(found), ...found, visible: true }
      : frame(ref);
  };
  return all;
}

test("EYE-1 an area without a part of it is what is left around that part", () => {
  const all = { x: 0, y: 0, w: 10, h: 10 };
  const left = areas.without(all, { x: 2, y: 3, w: 4, h: 5 });
  for (let x = 0.5; x < 10; x++)
    for (let y = 0.5; y < 10; y++) {
      const isIn = x > 2 && x < 6 && y > 3 && y < 8;
      const times = left.filter((a) => areas.has(a, { x, y })).length;
      assert.equal(times, isIn ? 0 : 1, `${x} ${y}`);
    }
  assert.deepEqual(areas.without(all, { x: 20, y: 0, w: 5, h: 5 }), [all]);
  assert.deepEqual(areas.without(all, all), []);
});

test("EYE-1 all of the display is in the picture, with the Dock in the list", async () => {
  const { eyes } = wide();
  const view = await eyes.capture();
  assert.deepEqual(view.area, display);
  assert.deepEqual(
    view.controls.map((c) => [c.role, c.name, c.near]),
    [
      ["button", "Save", undefined],
      ["item", "Calculator", "Dock"],
      ["item", "Bin", "Dock"],
    ],
  );
});

test("EYE-3 of other apps’ windows nothing is in the picture, before or behind", async () => {
  const words = [
    word("Behind", 1300, 300),
    word("Under", 300, 700),
    word("Before", 700, 400),
    word("Desktop", 1300, 20),
    word("Notice", 1450, 60),
  ];
  const { eyes } = wide(
    {
      words,
      controls: [
        button("save", "Save", 100, { x: 200 }),
        password(200, { x: 200 }),
      ],
    },
    {
      over: [
        win(3, { x: 1400, y: 40, w: 200, h: 80, layer: 25 }),
        win(2, { x: 650, y: 380, w: 200, h: 100 }),
        win(4, { x: 1000, y: 0, w: 60, h: 24, layer: 25 }), // an icon in the menu bar
      ],
      under: [win(5, { x: 150, y: 200, w: 1400, h: 600 })],
    },
  );
  const view = await eyes.capture();
  const text = shows(view);
  assert.match(text, /Desktop/);
  assert.match(text, /Under/); // it is in the window in front
  assert.match(text, /Save/);
  assert.doesNotMatch(text, /Behind|Before|Notice|made-up-secret|Password/);
});

test("EYE-1 without any window the desktop and the Dock are still there", async () => {
  for (const start of [{ window: null }, { away: true }]) {
    const { eyes } = wide(
      { controls: [], words: [word("Desktop", 300, 300)], ...start },
      { under: [win(5, { x: 800, y: 100, w: 300, h: 300 })] },
    );
    const view = await eyes.capture();
    assert.equal(view.held, undefined, JSON.stringify(view));
    assert.match(shows(view), /Desktop/);
    assert.equal(view.controls[0].name, "Calculator");
  }
});

test("LOC-3 an icon in the Dock is found by number, words and place, with whose it is", async () => {
  const { eyes } = wide();
  const view = await eyes.capture();
  const act = (target) => eyes.find(target, 1, "act");
  for (const target of [
    { ref: 2 },
    { ref: 2, words: "Calculator" },
    { words: "Calculator" },
    { ...at(view, 2), effect: "none" },
  ]) {
    const found = await act({ ...target, x2: 500, y2: 300 });
    assert.equal(found.pid, 9, JSON.stringify(target));
    assert.equal(found.name, "Calculator");
    assert.ok(found.to, "the end of the drag may lie on the window");
  }
  assert.equal((await act({ ref: 1 })).pid, undefined);
});

test("LOC-4 a place counts while it looks the same, whatever goes on elsewhere", async () => {
  // Pictures here are lists of dark pixels in a white picture.
  const size = { width: 1600, height: 1000 };
  const pixels = (picture) => {
    const data = Buffer.alloc(size.width * size.height * 4, 255);
    const [x, y] = JSON.parse(picture);
    for (let row = y; row < y + 200; row++)
      data.fill(
        0,
        (row * size.width + x) * 4,
        (row * size.width + x + 200) * 4,
      );
    return { ...size, data };
  };
  const { eyes, c } = wide({}, { pixels });
  const shot = (x, y) => ({
    answer: {
      picture: Buffer.from(JSON.stringify([x, y])),
      ...size,
      area: display,
      hidden: 0,
    },
  });
  c.next("capture", shot(1000, 600), shot(200, 600), shot(600, 300));
  await eyes.capture();
  const place = { x: 650, y: 350, effect: "none" };
  assert.equal((await eyes.find(place, 1, "act")).by, "pixels");
  assert.equal((await eyes.find(place, 1, "act")).none, "unsure");
});

test("EYE-3 the desktop needs no question, also with a program’s dialog over it", async () => {
  const dialog = win(7, { x: 600, y: 100, w: 400, h: 480, layer: 8 });
  const { eyes, asked } = wide({ window: null }, { over: [dialog] });
  const view = await eyes.capture();
  assert.ok(view.picture);
  assert.deepEqual(asked ?? [], []);
});

test("EYE-3 what macOS asks over the window is named, so that the person can answer it", async () => {
  const over = [
    win(7, { ...front, layer: 8, app: "UserNotificationCenter", title: "" }),
  ];
  const { eyes } = wide({}, { over });
  const { held, message } = await eyes.capture();
  assert.equal(held, "mac_asks");
  assert.match(message, /Your Mac asks something that only you can answer/);
});
