// LOC-1 to LOC-3 against the pretend computer. The real library answers `stale`
// for a control that is gone or has another name.
const test = require("node:test");
const assert = require("node:assert/strict");
const { asked, at, button, chrome, desk, seen, word } = require("./desk");

test("LOC-1 one format for clicking and drawing: number, then words, then position", async () => {
  const { eyes, view } = await seen({
    controls: [button("save", "Save"), button("open", "Open", 300)],
    words: [word("Total", 400, 500)],
  });
  const step = {
    action: "press",
    effect: "none",
    ref: 2,
    words: "Open",
    ...at(view, 2),
  };
  const mark = { tool: "circle", ref: 2, words: "Open", ...at(view, 2) };
  for (const [target, use] of [
    [step, "act"],
    [mark, "show"],
  ])
    assert.deepEqual(await eyes.find(target, 1, use), {
      place: { x: 40, y: 300, w: 80, h: 24, frameId: 1 },
      by: "element",
      ref: "open",
      name: "Open",
    });
  const total = await eyes.find({ words: "Total" }, 1, "act");
  assert.equal(total.by, "words");
  assert.equal(total.place.x, 400);
  const bare = await eyes.find({ ...at(view, 1), effect: "none" }, 1, "act");
  assert.equal(bare.by, "pixels");
  assert.equal(bare.name, "Save"); // for the gate
  assert.deepEqual(await eyes.find({ words: " " }, 1, "act"), {
    none: "unsure",
  });
  assert.deepEqual(await eyes.find({ ref: 1 }, 7, "act"), { none: "unsure" });
  assert.deepEqual(await eyes.find({ ref: 9 }, 1, "act"), { none: "unsure" });
});

test("LOC-2 turns pixels into points on every display and zoom level", async () => {
  for (const [screen, window] of [
    [
      { x: 0, y: 0, w: 1440, h: 900 },
      { x: 0, y: 0, w: 1440, h: 900 },
    ],
    [
      { x: 0, y: 0, w: 3008, h: 1692 },
      { x: 211, y: 97, w: 2503, h: 1409 },
    ],
    [
      { x: -1920, y: -300, w: 1920, h: 1080 },
      { x: -1700, y: -250, w: 333, h: 777 },
    ],
    [
      { x: 1440, y: 200, w: 5120, h: 1440 },
      { x: 1440, y: 200, w: 5120, h: 1440 },
    ],
  ]) {
    // Tiny targets in the corners and the middle.
    const spots = [
      [3, 40],
      [window.w - 15, 40],
      [3, window.h - 15],
      [window.w - 15, window.h - 15],
      [window.w / 2, window.h / 2],
    ];
    const controls = spots.map(([x, y], i) => ({
      ref: "t" + i,
      role: "button",
      name: "T" + i,
      x: window.x + Math.round(x),
      y: window.y + Math.round(y),
      w: 12,
      h: 12,
    }));
    const { eyes, view } = await seen({
      screen,
      window: { ...window, title: "Demo" },
      controls,
    });
    for (const [i, c] of controls.entries()) {
      const { place, name } = await eyes.find(
        { ...at(view, i + 1), effect: "none" },
        1,
        "act",
      );
      assert.equal(name, c.name);
      assert.ok(
        Math.hypot(place.x - c.x - 6, place.y - c.y - 6) < 4,
        JSON.stringify([screen, c, place]),
      );
    }
    assert.deepEqual(
      await eyes.find({ x: view.width + 5, y: 5, effect: "none" }, 1, "act"),
      { none: "unsure" },
    );
  }
});

test("LOC-2 the display with most of the window counts", async () => {
  // The computer cuts the picture at the edge of that display and says so.
  const { eyes, c } = desk({
    window: { x: 1500, y: 0, w: 1000, h: 600, title: "Demo" },
    controls: [
      button("in", "In", 100, { x: 1900 }),
      button("out", "Out", 100, { x: 2200 }),
    ],
  });
  const area = { x: 1500, y: 0, w: 500, h: 600 };
  c.next("capture", {
    answer: {
      picture: Buffer.from("x"),
      width: 1000,
      height: 1200,
      area,
      hidden: 0,
    },
  });
  const view = await eyes.capture();
  assert.deepEqual(
    view.controls.map((k) => [k.name, k.x]),
    [["In", 800]],
  );
});

test("LOC-3 finds a control again at its new place, and says when it is gone", async () => {
  const { eyes, c } = await seen({ controls: [button("save", "Save")] });
  c.change({ controls: [button("save", "Save", 400)] });
  assert.equal((await eyes.find({ ref: 1 }, 1, "act")).place.y, 400);
  assert.deepEqual(asked(c, "frame").at(-1), ["frame", "save"]);
  // Renamed or gone: the library knows the old one no longer.
  c.change({ controls: [button("save2", "Save as")] });
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), { none: "gone" });
  assert.deepEqual(await eyes.find({ words: "Save" }, 1, "act"), {
    none: "gone",
  });
  c.next("frame", { fails: "timeout" });
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), { none: "unsure" });
});

test("LOC-3 looks for words on the screen as it is now", async () => {
  const { eyes, c } = await seen({
    controls: [button("a", "Save"), button("b", "Open", 200)],
  });
  c.change({ controls: [button("c", "SAVE ", 500)] });
  const got = await eyes.find({ words: "Save" }, 1, "act");
  assert.deepEqual([got.ref, got.place.y], ["c", 500]);
  // The app has gone, and another one says the same.
  c.next("read", { fails: "not_found" });
  c.change({ app: { pid: 9, name: "Other", bundle: "x" }, controls: [] });
  assert.equal((await eyes.find({ words: "Save" }, 1, "act")).none, "gone");
});

test("LOC-3 the same words on another page are gone", async () => {
  const buy = button("buy", "Buy", 300, { x: 400 });
  const start = {
    app: chrome,
    page: { url: "https://a.example/1" },
    controls: [buy],
  };
  const { eyes, c } = await seen(start);
  assert.equal((await eyes.find({ words: "Buy" }, 1, "act")).by, "element");
  c.change({ page: { url: "https://a.example/2" } });
  assert.deepEqual(await eyes.find({ words: "Buy" }, 1, "act"), {
    none: "gone",
  });
});

test("LOC-3 tabs and the address bar stay the same ones while the page changes", async () => {
  const tab = (ref, name, x) => button(ref, name, 10, { role: "tab", x });
  const { eyes, c } = await seen({
    app: chrome,
    page: { url: "https://a.example/1" },
    controls: [
      tab("t1", "One", 40),
      tab("t2", "Two", 140),
      tab("t3", "Two", 240),
    ],
  });
  const { read } = c;
  c.read = async (...a) => {
    const all = await read(...a);
    const webAreas = all.webAreas.map((w) => ({ ...w, y: 100, h: 600 }));
    return { ...all, webAreas };
  };
  const { eyes: again } = await seen({}, { computer: c });
  c.change({ page: { url: "https://a.example/2" } });
  assert.equal((await again.find({ words: "One" }, 1, "act")).ref, "t1");
  // Two of that name: nobody can tell which one was meant.
  assert.equal((await again.find({ words: "Two" }, 1, "act")).none, "gone");
  // Here the whole window is the page, so it could be anything.
  c.read = read;
  c.change({ page: { url: "https://a.example/3" } });
  assert.equal((await eyes.find({ words: "One" }, 1, "act")).none, "gone");
});

test("LOC-3 doesn't choose between equal names", async () => {
  const row = (ref, y) => button(ref, "Delete", y);
  const { eyes, c, view } = await seen({
    controls: [row("r1", 100), row("r2", 140)],
    words: [word("Hello", 300, 60), word("Hello", 300, 90)],
  });
  assert.deepEqual(await eyes.find({ words: "Delete" }, 1, "act"), {
    none: "several",
    matches: 2,
  });
  assert.equal(
    (await eyes.find({ words: "Delete", ...at(view, 2) }, 1, "act")).ref,
    "r2",
  );
  const hello = {
    words: "Hello",
    x: (330 * view.width) / 1000,
    y: (96 * view.height) / 700,
  };
  assert.deepEqual(await eyes.find({ words: "Hello" }, 1, "act"), {
    none: "several",
    matches: 2,
  });
  assert.equal(
    (await eyes.find({ ...hello, y: hello.y + 20 }, 1, "act")).place.y,
    90,
  );
  // Scrolled by one row: the old position now lies on the wrong one.
  c.change({ controls: [row("r2", 100), row("r3", 140)] });
  assert.equal(
    (await eyes.find({ words: "Delete", ...at(view, 2) }, 1, "act")).place.y,
    100,
  );
  assert.equal(
    (await eyes.find({ words: "Delete", ...at(view, 1) }, 1, "act")).none,
    "gone",
  );
  assert.equal(
    (await eyes.find({ ...hello, y: hello.y + 20 }, 1, "act")).none,
    "several",
  );
});

test("LOC-3 a row and its only button with the same name are one", async () => {
  const { eyes } = await seen({
    controls: [
      button("row", "Inbox", 100, { role: "row", w: 300 }),
      button("inner", "Inbox", 100),
    ],
  });
  assert.equal((await eyes.find({ words: "Inbox" }, 1, "act")).ref, "inner");
});

test("a mark may be loose, and says so", async () => {
  const { eyes, view, c } = await seen({
    controls: [button("save", "Save")],
    words: [word("Chart", 500, 400)],
  });
  const show = (target) => eyes.find(target, 1, "show");
  assert.equal((await show({ ref: 1, words: "Chart" })).loose, true);
  assert.equal((await show({ ref: 1 })).loose, undefined);
  assert.equal((await show({ words: "Chart", x: 5, y: 5 })).loose, true);
  const scale = view.width / view.area.w;
  const box = await show({
    x: 400 * scale,
    y: 300 * scale,
    x2: 200 * scale,
    y2: 350 * scale,
  });
  assert.deepEqual([box.loose, box.by], [undefined, "pixels"]);
  for (const [side, value] of Object.entries({ x: 200, y: 300, w: 200, h: 50 }))
    assert.ok(Math.abs(box.place[side] - value) < 1e-6);
  c.change({ controls: [button("save", "Save", 100, { hidden: true })] });
  assert.equal((await show({ ref: 1 })).none, "offscreen");
  c.change({ controls: [button("save", "Save", 300)] });
  const { picture, ...shot } = view;
  const other = { ...shot, picture: Buffer.from("other"), hidden: 0 };
  c.next("capture", { answer: other });
  assert.equal((await show({ x: 400, y: 300 })).none, "unsure");
});

test("SHW-4 a mark takes the exact edges of the thing that a model points at", async () => {
  const { eyes, view } = await seen({
    controls: [
      button("row", "Anna Lee, Berlin", 100, { role: "row", w: 400, h: 60 }),
      button("save", "Save", 110, { x: 300 }),
    ],
    words: [
      word("Chart", 500, 400),
      word("Total", 200, 500),
      word("Total", 600, 500),
    ],
  });
  const scale = view.width / view.area.w;
  const at = (x, y, x2, y2) => ({
    x: x * scale,
    y: y * scale,
    ...(x2 && { x2: x2 * scale, y2: y2 * scale }),
  });
  const show = async (target) => {
    const { place, loose } = await eyes.find(target, 1, "show");
    return [place.x, place.y, place.w, place.h, !!loose].map((v) =>
      typeof v === "number" ? Math.round(v) : v,
    );
  };
  // A few points beside it, and roughly drawn around it.
  assert.deepEqual(await show(at(296, 120)), [300, 110, 80, 24, false]);
  assert.deepEqual(await show(at(290, 104, 385, 140)), [
    300,
    110,
    80,
    24,
    false,
  ]);
  assert.deepEqual(await show(at(100, 130)), [40, 100, 400, 60, false]);
  // Nothing is known there.
  assert.deepEqual(await show(at(800, 600)), [800, 600, 0, 0, true]);
  // A picture has no edges, so the area counts as it was given.
  assert.deepEqual(await show(at(700, 300, 900, 450)), [
    700,
    300,
    200,
    150,
    false,
  ]);
  // An arrow from an empty place to a thing points at the thing.
  const arrow = { tool: "arrow", ...at(800, 600, 330, 120) };
  assert.deepEqual(await show(arrow), [300, 110, 80, 24, false]);
  // Misread words, and words that stand there twice: the place decides.
  assert.deepEqual(await show({ words: "Sve", ...at(330, 120) }), [
    300,
    110,
    80,
    24,
    false,
  ]);
  assert.deepEqual(await show({ words: "Total", ...at(620, 505) }), [
    600,
    500,
    60,
    12,
    false,
  ]);
  const twice = await eyes.find({ words: "Total" }, 1, "show");
  assert.deepEqual(twice, { none: "several", matches: 2 });
  // For a click nothing of this holds.
  const click = await eyes.find({ words: "Sve", ...at(330, 120) }, 1, "act");
  assert.ok(click.none);
});

test("words the reader isn't sure of don't count", async () => {
  const { eyes, c } = await seen({});
  c.next("findWords", { answer: [{ ...word("Send", 10, 10), sure: 0.3 }] });
  assert.deepEqual(await eyes.find({ words: "Send" }, 1, "act"), {
    none: "gone",
  });
  assert.deepEqual(Object.keys(asked(c, "findWords")[0][3]), ["mask"]);
});

test("only the last pictures are kept", async () => {
  const { eyes } = await seen({});
  for (let i = 0; i < 8; i++) await eyes.capture();
  assert.equal((await eyes.find({ ref: 1 }, 1, "act")).none, "unsure");
  assert.equal((await eyes.find({ ref: 1 }, 2, "act")).ref, "save");
});

test("LOC-2 of a control larger than the window, the part in it counts", async () => {
  const long = { ref: "long", role: "text box", name: "Letter" };
  const box = { x: 100, y: -1500, w: 600, h: 4000 };
  const { eyes, c, view } = await seen({ controls: [{ ...long, ...box }] });
  const { x, y, w, h } = view.controls[0];
  const scale = view.width / 1000;
  assert.deepEqual(
    [x, y, w, h],
    [100, 0, 600, 700].map((n) => n * scale),
  );
  // The Mac calls it not visible, because its middle is outside the window.
  const frame = { ...box, y: -2500, visible: false };
  c.next(
    "frame",
    { answer: frame },
    { answer: { ...box, y: 900, visible: false } },
  );
  const { place } = await eyes.find(
    { ref: 1, words: "Letter", ...at(view, 1) },
    1,
    "act",
  );
  assert.deepEqual(place, { x: 100, y: 0, w: 600, h: 700, frameId: 1 });
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), {
    none: "offscreen",
    ref: "long",
  });
});

test("LOC-3 a strip of a button that scrolled out is not enough", async () => {
  const { eyes, c } = await seen({ controls: [button("a", "Save")] });
  const out = { x: 40, y: -20, w: 80, h: 24, visible: false };
  c.next("frame", { answer: out });
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), {
    none: "offscreen",
    ref: "a",
  });
  c.change({ controls: [button("a", "Save", -20)] });
  assert.deepEqual((await eyes.capture()).controls, []);
});

test("LOC-3 the usable part ends where the display does", async () => {
  // The right half of the window hangs off the display.
  const area = { x: 1500, y: 0, w: 500, h: 700 };
  const { eyes, c } = desk({
    window: { x: 1500, y: 0, w: 1000, h: 700, title: "Demo" },
    controls: [button("wide", "Letter", 100, { x: 1500, w: 1000, h: 300 })],
  });
  const picture = Buffer.from("x");
  c.next("capture", {
    answer: { picture, width: 500, height: 700, area, hidden: 0 },
  });
  assert.equal((await eyes.capture()).controls[0].w, 500);
  const { place } = await eyes.find({ ref: 1 }, 1, "act");
  assert.deepEqual([place.x, place.w], [1500, 500]);
});

test("LOC-3 a row that is gone isn't replaced by its words elsewhere", async () => {
  const row = button("r", "Alice Invoice March", 100, { role: "row" });
  const words = [word("Invoice March", 400, 400)];
  const { eyes, c } = await seen({ controls: [row], words });
  c.change({ controls: [button("x", "Other")] });
  assert.deepEqual(await eyes.find({ words: "Invoice March" }, 1, "act"), {
    none: "gone",
  });
});

test("LOC-3 a renamed button isn't replaced by the same word elsewhere", async () => {
  const words = [word("Send", 400, 60)];
  const { eyes, c } = await seen({ controls: [button("b", "Send")], words });
  c.change({ controls: [button("b", "Delete draft")] });
  assert.deepEqual(await eyes.find({ words: "Send" }, 1, "act"), {
    none: "gone",
  });
});

test("LOC-3 a longer name that changed isn't replaced by its first word elsewhere", async () => {
  const words = [word("Send", 400, 60)];
  const start = { controls: [button("b", "Send to Priya")], words };
  const { eyes, c } = await seen(start);
  assert.equal((await eyes.find({ words: "Send" }, 1, "act")).by, "words");
  c.change({ controls: [button("b", "Send to all")] });
  assert.deepEqual(await eyes.find({ words: "Send" }, 1, "act"), {
    none: "gone",
  });
});

test("LOC-3 a button that now belongs to another row is gone", async () => {
  const row = (near) => ({ controls: [button("d", "Delete", 100, { near })] });
  const { eyes, c } = await seen(row("Old draft"));
  assert.equal((await eyes.find({ ref: 1 }, 1, "act")).ref, "d");
  c.change(row("Tax return"));
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), { none: "gone" });
});

test("LOC-3 a control that is covered or scrolled away is no place, one in a menu is", async () => {
  const menu = { role: "menu item", hidden: true };
  const { eyes, c } = await seen({
    controls: [button("a", "Save"), button("m", "Copy", 200, menu)],
  });
  const own = { ...c.now().window, pid: 100, app: "Demo" };
  const other = { x: 0, y: 50, w: 300, h: 100, pid: 7, app: "Other" };
  c.next("windows.list", { answer: [other, own] });
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), { none: "gone" });
  assert.equal((await eyes.find({ ref: 1 }, 1, "act")).ref, "a");
  assert.equal((await eyes.find({ ref: 2 }, 1, "act")).ref, "m");
  c.change({ controls: [button("a", "Save", 100, { hidden: true })] });
  assert.deepEqual(await eyes.find({ ref: 1 }, 1, "act"), {
    none: "offscreen",
    ref: "a",
  });
});

test("LOC-3 one match in a list that isn't complete is not enough", async () => {
  const { eyes, c } = await seen({ controls: [button("d", "Delete")] });
  c.next("read", { answer: { ...(await c.read()), complete: false } });
  assert.deepEqual(await eyes.find({ words: "Delete" }, 1, "act"), {
    none: "unsure",
  });
});

test("two searches for words wait for each other", async () => {
  // The Mac has one text reader and refuses a second search while it works.
  const { eyes, c } = await seen({
    words: [word("One", 400, 60), word("Two", 400, 90)],
  });
  const usual = c.findWords;
  let busy = false;
  c.findWords = async (...args) => {
    if (busy) throw Object.assign(Error("busy"), { code: "not_ready" });
    busy = true;
    await new Promise((done) => setTimeout(done, 5));
    busy = false;
    return usual(...args);
  };
  const both = await Promise.all(
    ["One", "Two"].map((words) => eyes.find({ words }, 1, "show")),
  );
  assert.deepEqual(
    both.map((f) => f.by),
    ["words", "words"],
  );
});
