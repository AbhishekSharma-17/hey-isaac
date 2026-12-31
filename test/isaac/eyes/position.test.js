// LOC-4 and LOC-5: when a position counts, and when nothing is clicked.
const test = require("node:test");
const assert = require("node:assert/strict");
const { at, button, desk, seen, word } = require("./desk");

const all = { x: 0, y: 0, w: 1000, h: 700 };
const isSame = async (eyes, id, place = all) =>
  (await eyes.same(id, [place]))[0];

test("LOC-4 a bare position counts only on the newest, unchanged picture", async () => {
  const start = {
    controls: [button("save", "Save")],
    words: [word("Chart", 500, 400)],
  };
  const { eyes, c, view } = await seen(start);
  const bare = { x: 600, y: 500, effect: "none" };
  assert.equal((await eyes.find(bare, 1, "act")).by, "pixels");
  // Whether it may be done is for the gate to ask, and not for Eyes.
  assert.equal(
    (await eyes.find({ ...bare, effect: "pay" }, 1, "act")).by,
    "pixels",
  );

  for (const [change, answer] of [
    [{ words: [word("Other", 500, 400)] }, "unsure"],
    [{ app: { pid: 8, name: "Other", bundle: "x" } }, "unsure"],
    [{ window: { x: 5, y: 0, w: 1000, h: 700, title: "Demo" } }, "unsure"],
    // Something far away from the place, while the place itself looks the same.
    [{ controls: [button("save", "Save", 110)] }],
    [{ controls: [button("save", "Save", 100, { state: { value: "on" } })] }],
  ]) {
    const before = c.now();
    c.change(change);
    const { none } = await eyes.find(bare, 1, "act");
    assert.equal(none, answer, JSON.stringify(change));
    // The same goes for a mark there (SHW-7).
    const there = { x: 560, y: 460, w: 80, h: 80 };
    assert.equal(await isSame(eyes, 1, there), !answer, JSON.stringify(change));
    c.change(before);
    assert.equal(await isSame(eyes, 1), true);
  }
  await eyes.capture();
  assert.deepEqual(await eyes.find(bare, 1, "act"), { none: "unsure" });
  assert.equal((await eyes.find(bare, 2, "act")).place.frameId, 2);
  // A named target of the older picture is still found.
  assert.equal(
    (await eyes.find({ ref: 1, ...at(view, 1) }, 1, "act")).ref,
    "save",
  );
});

test("LOC-4 a newer picture during the check ends an old position", async () => {
  const { eyes, c } = await seen({});
  c.next("capture", { late: 30 });
  const waiting = eyes.find({ x: 600, y: 500, effect: "none" }, 1, "act");
  await eyes.capture();
  assert.deepEqual(await waiting, { none: "unsure" });
});

test("LOC-4 not knowing counts as changed", async () => {
  const { eyes, c } = await seen({}, { limitMs: 40 });
  assert.equal(await isSame(eyes, 5), false);
  c.next("capture", { never: true });
  assert.equal(await isSame(eyes, 1), false);
  c.next("read", { fails: "timeout" });
  assert.equal(await isSame(eyes, 1), false);
  // A failed look: nobody knows what is there, so no bare position either.
  c.next("read", { fails: "timeout" });
  await eyes.capture();
  assert.equal(
    (await eyes.find({ x: 9, y: 9, effect: "none" }, 1, "act")).none,
    "unsure",
  );
});

test("LOC-4 a blinking cursor is no change, an icon is", async () => {
  // Pictures here are lists of dark pixels in a white picture of 100 by 100.
  const pixels = (picture) => {
    const data = Buffer.alloc(40_000, 255);
    data.fill(0, 0, picture.length === 1 ? 0 : Number(picture) * 4);
    return { width: 100, height: 100, data };
  };
  const { eyes, c } = desk({}, { pixels });
  const { area } = await c.capture({ area: { x: 0, y: 0, w: 1000, h: 700 } });
  const shot = (dark) => ({
    answer: {
      picture: Buffer.from(String(dark)),
      width: 100,
      height: 100,
      area,
      hidden: 0,
    },
  });
  c.next("capture", shot(10), shot(50), shot(400));
  await eyes.capture();
  assert.equal(await isSame(eyes, 1), true);
  assert.equal(await isSame(eyes, 1), false);
  // Without a way to compare them, other bytes are a change.
  const plain = desk();
  plain.c.next("capture", shot(10), shot(11));
  await plain.eyes.capture();
  assert.equal(await isSame(plain.eyes, 1), false);
});

test("LOC-5 doesn't click when number, words and position disagree", async () => {
  const { eyes, view, c } = await seen({
    controls: [
      button("save", "Save"),
      button("all", "Delete all", 200),
      button("one", "Delete", 300),
      button("icon", "", 400),
      button("aria", "Compose", 500),
      button("dont", "Don't Discard", 550),
    ],
    words: [word("New mail", 45, 505), word("Discard", 50, 556)],
  });
  const act = (target) => eyes.find(target, 1, "act");
  for (const target of [
    { ref: 1, words: "Delete" },
    { ref: 2, words: "Delete" }, // another one has exactly this name
    { ref: 3, words: "Delete all" },
    { ref: 1, ...at(view, 3) },
    { ref: 1, words: "Save", ...at(view, 3) },
    { words: "Save", ...at(view, 3) },
    { ref: 4, words: "Share" },
    { ref: 6, words: "Discard" },
    { ref: 4, words: "+" },
    { ref: 1, x: view.width + 50, y: 10 },
  ])
    assert.deepEqual(
      await act(target),
      { none: "disagree" },
      JSON.stringify(target),
    );
  assert.equal(
    (await act({ ref: 2, words: "Delete all", ...at(view, 2) })).ref,
    "all",
  );
  // The visible words are others than the name, but they are written on it.
  assert.equal((await act({ ref: 5, words: "New mail" })).ref, "aria");
  c.next("findWords", { fails: "not_ready" });
  assert.equal((await act({ ref: 5, words: "New mail" })).none, "unsure");
  // A pixel or two beside it is no disagreement.
  const { x, y } = view.controls[0];
  assert.equal((await act({ ref: 1, x: x - 4, y: y - 4 })).ref, "save");
});

test("LOC-4 the gate learns the name of what lies there, also beyond the 150", async () => {
  const controls = Array.from({ length: 520 }, (_, i) =>
    button("b" + i, "B" + i, 100, { x: 5 + i * 1.9, w: 1.8 }),
  );
  const { eyes, view } = await seen({ controls });
  const x = (5 + 510 * 1.9 + 0.9) * (view.width / 1000);
  const y = 110 * (view.height / 700);
  assert.equal(
    (await eyes.find({ x, y, effect: "none" }, 1, "act")).name,
    "B510",
  );
});

test("LOC-5 nothing under a dialog of the same app is clicked", async () => {
  const dialog = {
    x: 0,
    y: 50,
    w: 300,
    h: 100,
    pid: 100,
    app: "Demo",
    layer: 0,
  };
  const { eyes, c } = desk({
    controls: [
      button("cancel", "Cancel"),
      button("copy", "Copy", 100, { role: "menu item" }),
      button("free", "Free", 400),
    ],
  });
  const own = { ...c.now().window, id: 1, pid: 100, app: "Demo", layer: 0 };
  c.windows.list = async () => [dialog, own];
  const view = await eyes.capture();
  const act = (target) => eyes.find(target, 1, "act");
  const unsure = { none: "unsure" };
  assert.deepEqual(await act({ ref: 1 }), unsure);
  assert.deepEqual(await act({ words: "Cancel" }), unsure);
  assert.deepEqual(await act({ words: "Cancel", ...at(view, 1) }), unsure);
  assert.deepEqual(await act({ ...at(view, 1), effect: "none" }), unsure);
  assert.equal((await act({ ref: 2 })).ref, "copy");
  assert.equal((await act({ words: "Copy" })).ref, "copy");
  assert.equal((await act({ ref: 3 })).ref, "free");
  assert.equal((await act({ ...at(view, 3), effect: "none" })).by, "pixels");
  assert.equal((await eyes.find({ ref: 1 }, 1, "show")).ref, "cancel");
  // The window was moved, and then nobody knows which one it is.
  c.windows.list = async () => [{ ...own, x: 20 }];
  assert.equal((await act({ ref: 3 })).ref, "free");
  c.windows.list = async () => [{ ...own, w: 700 }];
  assert.deepEqual(await act({ ref: 3 }), unsure);
});

test("LOC-5 a row may be named by some of its words, a button only by its first", async () => {
  const name = "Alice Invoice March 10:02";
  const { eyes } = await seen({
    controls: [
      button("row", name, 100, { role: "row" }),
      button("item", name + " (2)", 200, { role: "item" }),
      button("button", name + " (3)", 300),
    ],
    words: [word("Invoice March", 45, 305)],
  });
  const act = (ref, words) => eyes.find({ ref, words }, 1, "act");
  assert.equal((await act(1, "Invoice March")).ref, "row");
  assert.equal((await act(2, "Invoice March")).ref, "item");
  assert.equal((await act(3, "Invoice March")).none, "disagree");
  assert.equal((await act(1, "voice March")).none, "disagree");
  assert.equal((await act(1, "Bob")).none, "disagree");
});

test("LOC-5 a second window of the same size on top counts as a cover", async () => {
  const { eyes, c } = await seen({ controls: [button("a", "Save")] });
  const own = { ...c.now().window, id: 1, pid: 100, app: "Demo", layer: 0 };
  const act = () => eyes.find({ ref: 1 }, 1, "act");
  for (const x of [0, 20]) {
    c.windows.list = async () => [{ ...own, x, title: "Second" }, own];
    assert.deepEqual(await act(), { none: "unsure" });
  }
  // The same title as well: nobody can tell them apart.
  c.windows.list = async () => [{ ...own, x: 20 }, own];
  assert.deepEqual(await act(), { none: "unsure" });
  c.windows.list = async () => [own, { ...own, x: 20, title: "Second" }];
  assert.equal((await act()).ref, "a");
});

test("LOC-5 a list item with a No in its name isn't the thing without it", async () => {
  const item = { role: "item" };
  const { eyes } = await seen({
    controls: [
      button("no", "Now: Don't Save", 100, item),
      button("cant", "You can’t Save", 200, item),
    ],
    words: [word("Save", 60, 105)],
  });
  for (const ref of [1, 2])
    assert.deepEqual(await eyes.find({ ref, words: "Save" }, 1, "act"), {
      none: "disagree",
    });
});
