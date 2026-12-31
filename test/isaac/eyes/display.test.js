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

test("EYE-3 a browser’s own list of saved logins is in the picture, any other window like it is not", async () => {
  const chrome = { pid: 100, name: "Chrome", bundle: "com.google.Chrome" };
  const page = { url: "https://www.shop.example/login" };
  const list = { x: 650, y: 380, w: 286, h: 144, layer: 102 };
  const words = [word("Saved account", 700, 400)];
  for (const [app, pid, isThere] of [
    [chrome, 100, true],
    [chrome, 3, false],
    [{ ...chrome, name: "Demo", bundle: "test.demo" }, 100, false],
  ]) {
    const { eyes } = wide({ app, page, words }, { over: [win(pid, list)] });
    const text = shows(await eyes.capture());
    assert.equal(text.includes("Saved account"), isThere, `${app.name} ${pid}`);
  }
});

test("EYE-3 the window for choosing a file is seen in a browser, a dialog whose page can’t be read is not", async () => {
  const chrome = { pid: 100, name: "Chrome", bundle: "com.google.Chrome" };
  const words = [word("Mango.jpg", 300, 300)];
  const window = { ...front, title: "", modal: true };
  for (const [web, passwordActive, isSeen] of [
    [null, false, true], // as the library says it for the system's own window
    ["empty", null, false],
  ]) {
    const { eyes, c } = wide({ app: chrome, page: null, window, words });
    const { read } = c;
    c.read = async (...given) => {
      const seen = await read(...given);
      return seen.app.pid === 100
        ? { ...seen, web, webAreas: [], passwordActive }
        : seen;
    };
    const view = await eyes.capture();
    assert.equal(!!view.picture, isSeen, view.message);
    if (isSeen) assert.match(shows(view), /Mango/);
  }
});

/** Another app with a window of its own, as the library reads it. */
const ask = { x: 650, y: 380, w: 300, h: 200 };
const ok = button("ok", "OK", 520, { x: 800 });
function besides(all, more = {}) {
  const { read } = all.c;
  all.c.read = async (pid, options) =>
    pid === 2
      ? {
          texts: [],
          complete: true,
          web: null,
          webAreas: [],
          passwordActive: false,
          app: { pid: 2, name: "Updater", bundle: "test.updater" },
          window: { ...ask, id: 2, title: "", modal: false },
          controls: [ok],
          ...more,
        }
      : read(pid, options);
  const { frame } = all.c;
  all.c.frame = async (ref) =>
    ref === "ok" ? { ...ok, visible: true } : frame(ref);
  return all;
}

test("EYE-1 what another app shows above the window can be seen and pressed", async () => {
  const words = [word("Update ready", 700, 440)];
  const { eyes } = besides(wide({ words }, { over: [win(2, ask)] }));
  const view = await eyes.capture();
  assert.match(shows(view), /Update ready/);
  const at = view.controls.findIndex((c) => c.name === "OK");
  assert.equal(view.controls[at].near, "Updater");
  for (const target of [{ ref: at + 1 }, { words: "OK" }]) {
    const found = await eyes.find(target, 1, "act");
    assert.deepEqual([found.ref, found.pid], ["ok", 2], JSON.stringify(found));
  }
});

test("EYE-1 a window that lies over all of the one in front is what is seen", async () => {
  const all = { ...front, x: 90, w: 1100 };
  const { eyes } = besides(wide({}, { over: [win(2, all)] }), {
    window: { ...all, id: 2, title: "", modal: false },
  });
  const view = await eyes.capture();
  const names = view.controls.map((c) => c.name);
  assert.ok(names.includes("OK") && !names.includes("Save"), String(names));
});

test("EYE-1 the second window of the app in front is seen too", async () => {
  const words = [word("Allow this?", 700, 440)];
  const all = wide({ words }, { over: [win(100, { ...ask, id: 2 })] });
  const { read } = all.c;
  all.c.read = async (pid, options) => {
    const seen = await read(pid, options);
    return options.at?.x === ask.x
      ? {
          ...seen,
          window: { ...ask, id: 2, title: "Question" },
          controls: [ok],
        }
      : seen;
  };
  const view = await all.eyes.capture();
  assert.match(shows(view), /Allow this/);
  assert.ok(view.controls.some((c) => c.name === "OK"));
  assert.ok(view.controls.some((c) => c.name === "Save"));
});

test("EYE-6 the names of the other open apps and of the menu bar icons are told", async () => {
  const all = besides(wide({}, { over: [win(2, ask)] }), {
    window: { ...ask, id: 2, title: "Update", modal: false },
  });
  all.c.apps.list = async () => [
    { pid: 100, name: "Demo" },
    { pid: 40, name: "Music" },
    { pid: 2, name: "Updater" },
    { name: "Not open" },
  ];
  all.c.supports = () => true;
  all.c.icons = { list: async () => [{ pid: 50, name: "A VPN" }] };
  const view = await all.eyes.capture();
  assert.deepEqual(view.apps, [
    { name: "Updater", window: "Update" },
    { name: "Music" },
  ]);
  assert.deepEqual(view.icons, ["A VPN"]);
  assert.equal(view.own, undefined);
  // The picture doesn't wait for them, and goes without them.
  all.c.apps.list = () => new Promise(() => {});
  assert.ok((await all.eyes.capture()).picture);
});

test("EYE-3 another window stays black if it wasn’t read or could show a password", async () => {
  const words = [word("Update ready", 700, 440)];
  for (const more of [
    { complete: false },
    { passwordActive: true },
    { passwordActive: null },
    { controls: [ok, password(450, { x: 700 })] },
    { controls: [] }, // it reports nothing
    { app: { pid: 2, name: "1Password", bundle: "com.1password.1password" } },
    { app: { pid: 2, name: "Chrome", bundle: "com.google.Chrome" } }, // no address
    { webAreas: [{ ...ask, url: "https://vault.bitwarden.com/" }] },
    { window: { ...ask, x: 0, id: 2, title: "Private", modal: false } }, // another one
  ]) {
    const all = besides(wide({ words }, { over: [win(2, ask)] }), {
      window: { ...ask, id: 2, title: "Private", modal: false },
      ...more,
    });
    all.c.apps.list = async () => [{ pid: 2, name: "Other" }];
    const { eyes } = all;
    const view = await eyes.capture();
    const what = JSON.stringify(more);
    assert.doesNotMatch(shows(view), /Update ready/, what);
    assert.ok(!view.controls.some((c) => c.name === "OK"), what);
    // Its title is a part of it.
    assert.ok(!JSON.stringify(view.apps ?? []).includes("Private"), what);
  }
});

test("EYE-3 where a window that was read lies over a black one, it is seen", async () => {
  const words = [word("Update ready", 1300, 440)];
  const beside = { ...ask, x: 1200 };
  const { eyes } = besides(
    wide(
      { words },
      { under: [win(2, beside), win(5, { x: 1150, y: 200, w: 400, h: 600 })] },
    ),
    {
      window: { ...beside, id: 2, title: "", modal: false },
      controls: [{ ...ok, x: 1300 }],
    },
  );
  const view = await eyes.capture();
  assert.match(shows(view), /Update ready/);
  assert.ok(view.controls.some((c) => c.name === "OK"));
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
  // Of several marks only the one goes whose thing changed (SHW-7).
  c.next("capture", shot(200, 600));
  const marked = [1000, 650, 200].map((x) => ({ x, y: 600, w: 60, h: 20 }));
  assert.deepEqual(await eyes.same(1, marked), [false, true, false]);
});

test("EYE-3 the desktop needs no question, also with a program’s dialog over it", async () => {
  const dialog = win(7, { x: 600, y: 100, w: 400, h: 480, layer: 8 });
  const { eyes, asked } = wide({ window: null }, { over: [dialog] });
  const view = await eyes.capture();
  assert.ok(view.picture);
  assert.deepEqual(asked ?? [], []);
});

for (const [app, says] of [
  ["UserNotificationCenter", /Say “click Allow” or “click Don’t Allow”/],
  ["SecurityAgent", /only you can answer/],
])
  test(`EYE-3 what macOS asks through ${app} is named, and how to answer it`, async () => {
    const over = [win(7, { ...front, layer: 8, app, title: "" })];
    const { eyes } = wide({}, { over });
    const { held, message } = await eyes.capture();
    assert.equal(held, "mac_asks");
    assert.match(message, says);
  });

test("EYE-1 an extension’s frame in a page is black, and the rest is seen", async () => {
  const url = "chrome-extension://abcdef/list.html";
  const frame = {
    url,
    empty: false,
    closed: true,
    x: 700,
    y: 400,
    w: 300,
    h: 90,
  };
  const words = [word("bo@example.com", 720, 440)];
  const over = [win(2, ask)];
  const { eyes } = besides(wide({ words }, { over }), {
    webAreas: [frame],
    controls: [ok],
  });
  const view = await eyes.capture();
  assert.ok(view.controls.some((c) => c.name === "OK"));
  assert.doesNotMatch(shows(view), /bo@example/);
  // One that was looked into counts as a password manager, as before.
  const opened = besides(wide({ words }, { over }), {
    webAreas: [{ ...frame, closed: false }],
    controls: [ok],
  });
  const other = await opened.eyes.capture();
  assert.ok(!other.controls.some((c) => c.name === "OK"));
});
