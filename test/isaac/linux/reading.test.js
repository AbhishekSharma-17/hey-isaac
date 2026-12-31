// What reading a window says when the app says little. “I don’t know” must stay
// that, because the parts above decide by it whether a picture is safe.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createReader } = require("../../../app/isaac/linux/reader");
const { state, wordFor } = require("../../../app/isaac/linux/roles");
const { blacken, lay, matches } = require("../../../app/isaac/linux/picture");
const { places } = require("../../../app/isaac/linux/windows");

const window = {
  id: 5,
  pid: 7,
  layer: 0,
  title: "Shop",
  x: 0,
  y: 0,
  w: 400,
  h: 300,
};
window.full = window;
const seen = [state.showing, state.visible, state.enabled, state.sensitive];
const all = { x: 0, y: 0, w: 400, h: 300 };
const node = (role, name, more = {}) => ({ role, name, place: all, ...more });
const button = (name) =>
  node(43, name, { place: { x: 10, y: 10, w: 60, h: 20 } });

/** An app that says exactly this about itself. */
function reading({
  tree,
  tops = tree ? [tree] : [],
  engine = null,
  focused = null,
  front = window,
  windows = [window],
  isSandboxed = false,
}) {
  let count = 0;
  const known = new Map();
  const add = (one) => {
    const e = [":1.7", `/${++count}`];
    const states = new Set([...(one.states ?? seen), ...(one.more ?? [])]);
    const it = { ...one, e, has: (bit) => states.has(bit), attributes: {} };
    it.children = (one.inner ?? []).map(add);
    known.set(e[1], it);
    return e;
  };
  const roots = tops.map(add);
  const about = (e, { web = false } = {}) => {
    const it = known.get(e[1]);
    if (it.fails) throw Object.assign(Error("slow"), { code: "timeout" });
    return { ...it, web, word: wordFor({ ...it, web }) };
  };
  const focus =
    focused && [...known.values()].find((it) => it.name === focused).e;
  const reader = createReader({
    screen: {
      front: async () => front,
      windows: async () => windows,
      keyboard: async () => window.pid,
      place: async () => all,
      at: async () => window,
    },
    apps: {
      mayTouch: async () => {},
      about: async (pid) => ({ pid, name: "App", bundle: "app" }),
      engine: async () => engine,
      isSandboxed: async () => isSandboxed,
    },
    atspi: {
      appsOf: async () => (tops.length ? [[":1.7", "/root"]] : []),
      children: async (e) => (e[1] === "/root" ? roots : about(e).children),
      info: async (e, options) => about(e, options),
      focused: () => focus,
      nameOf: async () => "",
      letters: async () => 3,
      address: async (e) => about(e).url ?? null,
      actions: async () => [],
      maybe: async (question) => question,
      // Only what lies at the left edge is found there, as in a real app.
      ask: async (e, _, method, __, [x, y] = []) => {
        if (method !== "GetAccessibleAtPoint") return null;
        const hit = about(e).children.find((c) => {
          const { place } = about(c);
          return (
            x >= place.x &&
            x < place.x + place.w &&
            y >= place.y &&
            y < place.y + place.h
          );
        });
        return hit ? [hit] : null;
      },
      get: async () => null,
      parent: async () => null,
    },
    things: { ref: (c) => "e" + c.e[1].slice(1) },
  });
  const call = { left: () => 5000, began: 0 };
  return {
    ...reader,
    look: (options) => reader.read(7, { budgetMs: 1000, ...options }, call),
  };
}
const frame = (...inner) => node(23, "Shop", { inner, more: [state.active] });
const page = (...inner) =>
  node(95, "", { url: "https://shop.example/", inner });

test("EYE-1 PLT-2 a window with its buttons and boxes", async () => {
  const { look } = reading({ tree: frame(button("Send"), node(61, "Name")) });
  const found = await look();
  assert.deepEqual(
    found.controls.map(({ role, name, filled }) => [role, name, filled]),
    [
      ["button", "Send", undefined],
      ["text box", "Name", true],
    ],
  );
  assert.equal(found.complete, true);
  assert.equal(found.web, null);
  assert.equal(found.passwordActive, false);
  assert.doesNotMatch(JSON.stringify(found), /contents/);
});

test("EYE-3 PLT-2 password boxes are told, however they are dressed up", async () => {
  const { look } = reading({
    engine: "chromium",
    tree: frame(
      page(node(40, "Password"), node(43, "Card", { more: [state.editable] })),
    ),
    focused: "Password",
  });
  const found = await look();
  assert.deepEqual(
    found.controls.map((c) => [c.role, c.name, c.filled]),
    [
      ["password box", "Password", undefined],
      ["password box", "Card", undefined],
    ],
  );
  assert.equal(found.passwordActive, true);
  assert.equal(found.web, "read");
});

test("EYE-4 PLT-2 a browser that says nothing is no window without a page", async () => {
  const found = await reading({ engine: "chromium" }).look();
  assert.equal(found.complete, false);
  assert.equal(found.web, "empty");
  assert.equal(found.passwordActive, null);
  const bare = await reading({
    engine: "chromium",
    tree: frame(button("Back")),
  }).look();
  assert.equal(bare.web, "empty", "only the bar, nothing about a page");
  assert.equal(bare.passwordActive, null);
  const empty = await reading({
    engine: "chromium",
    tree: frame(page()),
  }).look();
  assert.equal(empty.web, "empty");
});

test("EYE-5 PLT-2 an app that says nothing at all is told as such", async () => {
  const { look, cursorOf } = reading({});
  await assert.rejects(look(), { code: "not_found" });
  // It could be anywhere, so nothing is typed there.
  assert.deepEqual(await cursorOf(7), { isPassword: null, e: null });
});

test("EYE-4 PLT-2 a part that doesn’t answer makes the rest incomplete", async () => {
  const broken = node(39, "", { fails: true });
  const found = await reading({ tree: frame(button("Send"), broken) }).look();
  assert.equal(found.controls.length, 1);
  assert.equal(found.complete, false);
  assert.equal(found.passwordActive, null, "the cursor may be in that part");
  const many = Array.from({ length: 60 }, (_, i) => button("B" + i));
  const cut = await reading({ tree: frame(...many) }).look({ max: 3 });
  assert.equal(cut.complete, false);
  assert.equal(cut.why, "many");
});

const rows = (count, make = button) =>
  Array.from({ length: count }, (_, i) => ({
    ...make("Row " + i),
    place: { x: 0, y: i * 30, w: 400, h: 30 },
  }));
const secret = node(40, "Password", {
  place: { x: 250, y: 200, w: 100, h: 30 },
});

test("EYE-3 PLT-2 a password box at the end of a long page is found", async () => {
  const tree = frame(page(...rows(400), secret));
  for (const engine of ["chromium", "gecko", "unknown"]) {
    const found = await reading({ engine, tree }).look({ max: 1000 });
    assert.ok(
      found.controls.some((c) => c.role === "password box"),
      engine,
    );
    assert.equal(found.complete, true);
  }
});

test("EYE-4 PLT-2 a long list of which only a part is read isn’t complete", async () => {
  const list = node(31, "", { inner: [...rows(400), secret] });
  const found = await reading({ tree: frame(list) }).look({ max: 1000 });
  assert.ok(found.controls.length < 100, "only what can be seen");
  assert.deepEqual([found.complete, found.why], [false, "many"]);
  assert.equal(found.passwordActive, null);
});

test("EYE-3 PLT-2 a secret inside a box, a line or a picture of a page is found, and nothing else of it is told", async () => {
  const words = node(116, "private words");
  for (const role of [79, 50, 48, 26]) {
    const tree = frame(page(node(role, "", { inner: [words, secret] })));
    const found = await reading({ engine: "chromium", tree }).look({
      texts: true,
    });
    const boxes = found.controls.filter((c) => c.role === "password box");
    assert.equal(boxes.length, 1, String(role));
    if (role === 79)
      assert.doesNotMatch(JSON.stringify(found), /private words/);
  }
});

test("EYE-4 PLT-2 what an app keeps back makes the rest incomplete", async () => {
  const gaps = node(39, "", { gaps: true });
  const nowhere = { ...secret, place: null };
  for (const [inner, why] of [
    [gaps, "gaps"],
    [page(nowhere), "place"],
    [
      page(page({ ...secret }), { ...page(), states: [state.visible] }),
      "frame",
    ],
  ]) {
    const found = await reading({
      engine: "chromium",
      tree: frame(inner),
    }).look();
    assert.deepEqual([found.complete, found.why], [false, why]);
  }
});

test("EYE-4 PLT-2 an app in a sandbox may not reach us, so its silence says nothing", async () => {
  const app = reading({ isSandboxed: true });
  const found = await app.look();
  assert.deepEqual([found.complete, found.passwordActive], [false, null]);
  assert.equal((await app.cursorOf(7)).isPassword, null);
});

test("EYE-4 PLT-2 “no page” is only said after a look at everything", async () => {
  const many = { ...node(39, ""), inner: rows(1600) };
  const nested = frame(
    many,
    node(39, "", { inner: [node(39, "", { inner: [page()] })] }),
  );
  for (const app of [
    { engine: "gecko" },
    { engine: "gecko", tree: nested },
    { engine: "gecko", tree: frame(node(95, "")) }, // it has no address
  ])
    await assert.rejects(reading(app).pageOf(7), { code: "timeout" });
  assert.equal(await reading({}).pageOf(7), null);
  assert.equal(await reading({ tree: frame() }).pageOf(7), null);
});

test("SAF-6 PLT-2 the terminal inside an app is told as one", async () => {
  const [box] = (await reading({ tree: frame(node(60, "")) }).look()).controls;
  assert.deepEqual([box.role, box.terminal], ["text box", true]);
});

test("EYE-5 PLT-2 an app that talks, but not about this window, is not a silent one", async () => {
  const twin = (name) => ({ ...frame(secret), name, more: [] });
  for (const tops of [
    [twin("Shop"), twin("Shop")], // two that look the same
    [{ ...frame(), fails: true }], // no answer about its only one
  ]) {
    const app = reading({ tops });
    const found = await app.look();
    assert.deepEqual(
      [found.complete, found.web, found.passwordActive],
      [false, null, null],
    );
    assert.equal((await app.cursorOf(7)).isPassword, null);
  }
  const half = reading({ tops: [twin("Other"), { ...frame(), fails: true }] });
  assert.equal((await half.look()).complete, false, "it may be the wrong one");
});

test("EYE-4 PLT-2 a page that is still loading isn’t complete", async () => {
  const busy = { ...page(button("Buy")), more: [state.busy] };
  const found = await reading({ engine: "chromium", tree: frame(busy) }).look();
  assert.equal(found.complete, false);
  assert.equal(found.why, "loading");
});

test("CTL-2 PLT-2 Isaac’s own window is never the app in front", async () => {
  const ours = { ...window, id: 9, pid: 1, isOurs: true };
  const behind = reading({ front: ours, windows: [ours, window] });
  assert.equal((await behind.windowOf(null)).id, 5);
  const alone = reading({ front: ours, windows: [ours] });
  await assert.rejects(alone.windowOf(null), { code: "not_found" });
  await assert.rejects(alone.windowOf(7), { code: "not_found" });
});

// ---- Pictures

const area = { x: 100, y: 50, w: 10, h: 10 };
const black = (picture) => {
  const seen = new Uint32Array(picture.buffer, picture.byteOffset, 100);
  return [...seen]
    .map((colour, i) => colour === 0xff000000 && i)
    .filter((i) => i !== false);
};

test("EYE-3 PLT-2 a secret is black with a small edge around it", () => {
  const picture = Buffer.alloc(400, 0xff);
  assert.equal(blacken(picture, area, { x: 104.4, y: 54.4, w: 1, h: 1 }), true);
  const inside = black(picture);
  assert.ok(inside.includes(44) && inside.includes(11));
  assert.ok(!inside.includes(0) && !inside.includes(9));
  assert.equal(blacken(picture, area, { x: 500, y: 0, w: 5, h: 5 }), false);
});

test("EYE-3 PLT-2 a secret that is only partly in the picture is covered there", () => {
  const picture = Buffer.alloc(400, 0xff);
  blacken(picture, area, { x: 0, y: 0, w: 101, h: 500 });
  const inside = black(picture);
  assert.equal(inside.length, 40);
  assert.ok(inside.every((i) => i % 10 < 4));
});

test("CTL-2 PLT-2 a window covers what is below it, and glass lets it shine through", () => {
  const picture = Buffer.alloc(400);
  const part = { x: 100, y: 50, w: 10, h: 10 };
  lay(picture, area, Buffer.alloc(400, 200), part, false);
  assert.deepEqual([...picture.subarray(0, 4)], [200, 200, 200, 255]);
  lay(picture, area, Buffer.alloc(400, 0), part, true);
  assert.deepEqual([...picture.subarray(0, 4)], [200, 200, 200, 255]);
});

test("EYE-5 PLT-2 a box of a page tells by its id that it holds a password", () => {
  const box = (attributes) =>
    wordFor({ role: 79, has: () => false, web: true, attributes });
  assert.equal(box({ id: "loginPwd" }), "password box");
  assert.equal(box({ "html-input-name": "user_password" }), "password box");
  assert.equal(
    box({ id: "passengerName", "html-input-name": "compass" }),
    "text box",
  );
  const button = { id: "show_password" };
  assert.notEqual(
    wordFor({ role: 43, has: () => false, web: true, attributes: button }),
    "password box",
  );
});

test("PLT-2 words are found as whole words, one after the other", () => {
  const word = (text, left, top = 0) => ({
    text,
    confidence: 0.9,
    rect: { left, top, right: left + 40, bottom: top + 10 },
  });
  const page = [
    word("Sender", 0),
    word("Send", 60),
    word("now", 105),
    word("Send", 0, 50),
  ];
  assert.equal(matches(page, ["send"]).length, 2);
  assert.deepEqual(
    matches(page, ["send", "now"]).map((m) => [
      m.text,
      m.rect.left,
      m.rect.right,
    ]),
    [["Send now", 60, 145]],
  );
  assert.deepEqual(matches(page, ["now", "send"]), []);
});

test("PLT-2 windows go into halves without a gap", () => {
  const screen = { x: 0, y: 30, w: 1441, h: 871 };
  const [l, r] = [places.left(screen), places.right(screen)];
  assert.equal(l.x + l.w, r.x);
  assert.equal(r.x + r.w, 1441);
  const [t, b] = [places.top(screen), places.bottom(screen)];
  assert.equal(t.y + t.h, b.y);
  assert.equal(b.y + b.h, 901);
  assert.deepEqual(places.center(screen, { w: 9999, h: 100 }).w, 1441);
});
