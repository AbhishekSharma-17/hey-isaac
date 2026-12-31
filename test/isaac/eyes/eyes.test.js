// EYE-1 to EYE-7 against the pretend computer. Its picture is a list of everything
// that wasn't blacked out, so a password box that got through is there to read.
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const {
  after,
  asked,
  before,
  button,
  chrome,
  desk,
  password,
  secret,
  shows,
} = require("./desk");

const page = { url: "https://shop.example/cart" };
const web = (more) => ({
  app: chrome,
  page,
  controls: [button("buy", "Buy", 300, { x: 400 })],
  ...more,
});
const top = (more) => ({ x: 0, y: 0, w: 1000, h: 700, title: "Demo", ...more });

test("EYE-1 gives up to 1000 controls, each with a short number, a name and a place", async () => {
  const controls = Array.from({ length: 1000 }, (_, i) =>
    button("b" + i, "Button " + i, 40 + i / 2),
  );
  const { eyes } = desk({ controls });
  const view = await eyes.capture();
  assert.equal(view.controls.length, 1000);
  assert.equal(view.complete, true);
  assert.deepEqual(
    view.controls.map((c) => c.ref),
    Array.from({ length: 1000 }, (_, i) => i + 1),
  );
  assert.equal(view.controls[1].name, "Button 1");
  assert.equal(eyes.latest(), view);
});

test("EYE-1 gives places in pixels of the picture and leaves out what it doesn't show", async () => {
  const { eyes } = desk({
    window: top({ x: -1000, y: 50, modal: false }),
    screen: { x: -1000, y: 0, w: 1000, h: 1000 },
    controls: [
      button("a", "In", 400, { x: -500, w: 100, h: 50 }),
      button("b", "Below", 745),
    ],
  });
  const view = await eyes.capture();
  assert.deepEqual([view.width, view.height], [1000, 700]);
  assert.deepEqual(view.area, { x: -1000, y: 50, w: 1000, h: 700 });
  assert.deepEqual(view.controls, [
    { ref: 1, role: "button", name: "In", x: 500, y: 350, w: 100, h: 50 },
  ]);
});

test("EYE-3 blacks out password boxes and sends the rest", async () => {
  const { eyes, c } = desk({
    controls: [
      button("save", "Save"),
      password(),
      // "Show password" was pressed: a plain text box with a telling name.
      password(300, { ref: "p2", role: "text box", name: "New password" }),
      password(400, {
        ref: "p3",
        role: "text box",
        name: "",
        near: "Passwort",
      }),
    ],
  });
  const view = await eyes.capture();
  assert.match(shows(view), /Save/);
  assert.doesNotMatch(shows(view), /made-up/);
  assert.equal(asked(c, "capture")[0][1].withoutIsaac, true);
});

test("EYE-3 masks a password box beyond the 150 controls", async () => {
  const controls = Array.from({ length: 160 }, (_, i) =>
    button("b" + i, "Button " + i, 40, { x: 600 }),
  );
  const { eyes } = desk({ controls: [...controls, password()] });
  assert.doesNotMatch(shows(await eyes.capture()), /made-up/);
});

test("EYE-3 shows only the window it has read, also with an open menu", async () => {
  const word = (text, x, y) => ({ text, x, y, w: 20, h: 10 });
  const { eyes, c } = desk({
    window: top({ w: 500, h: 400 }),
    controls: [
      button("save", "Save"),
      {
        ref: "m",
        role: "menu item",
        name: "Copy",
        x: 450,
        y: 390,
        w: 100,
        h: 60,
      },
    ],
    words: [
      word("mine", 60, 200),
      word("behind the menu", 520, 420),
      word("behind", 520, 60),
      word("over", 300, 60),
    ],
  });
  const windows = [
    {
      x: 250,
      y: 40,
      w: 200,
      h: 60,
      title: "Small",
      pid: 7,
      layer: 0,
      app: "1Password",
    },
    {
      x: 0,
      y: 0,
      w: 500,
      h: 400,
      title: "Demo",
      id: 1,
      pid: 100,
      layer: 0,
      app: "Demo",
    },
    {
      x: 400,
      y: 0,
      w: 600,
      h: 700,
      title: "Other",
      pid: 8,
      layer: 0,
      app: "Other",
    },
  ];
  c.next("windows.list", { answer: windows }, { answer: windows });
  const view = await eyes.capture();
  assert.match(shows(view), /mine/);
  assert.doesNotMatch(shows(view), /behind|over/);
  assert.deepEqual(view.area, { x: 0, y: 0, w: 500, h: 400 });
  // Its items can still be pressed by number.
  assert.equal(view.controls[1].name, "Copy");
  assert.equal((await eyes.find({ ref: 2 }, 1, "act")).ref, "m");
});

test("EYE-3 takes no picture of a password manager, as an app or as a page", async () => {
  for (const start of [
    { app: { pid: 9, name: "1Password", bundle: "com.1password.1password" } },
    { app: { pid: 9, name: "KeePassXC", bundle: "" } },
    web({ page: { url: "https://vault.bitwarden.com/#/vault" } }),
    web({
      app: { pid: 9, name: "LibreWolf", bundle: "org.example.fork" },
      page: { url: "https://vault.bitwarden.com/" },
    }),
    web({ page: { url: "chrome-extension://abcdef/popup.html" } }),
    web({ page: { url: "chrome://password-manager/passwords" } }),
  ]) {
    const { eyes, c } = desk({ words: [{ text: secret, y: 100 }], ...start });
    const got = await eyes.capture();
    assert.equal(got.held, "private", JSON.stringify(start));
    assert.equal(asked(c, "capture").length, 0);
    assert.equal((await eyes.text()).held, "private");
    assert.equal(eyes.latest(), null);
  }
});

test("EYE-3 says private when the computer itself refuses to read", async () => {
  const { eyes, c } = desk();
  c.next("read", { fails: "refused" });
  assert.equal((await eyes.capture()).held, "private");
  c.next("capture", { fails: "refused" });
  assert.equal((await eyes.capture()).held, "private");
});

test("EYE-3 no password box gets through when the screen changes in between", async () => {
  const save = button("save", "Save");
  const later = (ms) => new Promise((done) => setTimeout(done, ms));
  const appears = (c) => () => c.change({ controls: [save, password()] });
  const cases = {
    "a password box appears before the picture": (c) =>
      before(c, "capture", appears(c)),
    "a password box appears while the picture is taken": (c) =>
      after(c, "read", appears(c)),
    "the app reports the box only after the picture": (c) => {
      // The pixels are there first. The list follows a moment later.
      c.change({ words: [{ text: secret, x: 40, y: 200, w: 200, h: 24 }] });
      after(c, "capture", () => void later(5).then(appears(c)));
    },
    "the page scrolls": (c) => {
      c.change({ controls: [save, password(200)] });
      before(c, "capture", () => c.change({ controls: [save, password(260)] }));
    },
    "the box scrolls through and is gone again": (c) => {
      before(c, "capture", () =>
        c.change({ controls: [button("save", "Save", 60), password()] }),
      );
      after(c, "capture", () =>
        c.change({ controls: [button("save", "Save", 40)] }),
      );
    },
    "the page scrolls on by exactly one row": (c) => {
      before(c, "capture", () => c.change({ controls: [password(100)] }));
      after(c, "capture", () =>
        c.change({ controls: [button("next", "Save")] }),
      );
    },
    "a plain box becomes a password box": (c) => {
      const box = password(200, { role: "text box", name: "Code", text: "" });
      c.change({ controls: [save, box] });
      before(c, "capture", () => c.change({ controls: [save, password()] }));
    },
    "another app comes to the front": (c) =>
      before(c, "capture", () =>
        c.change({
          app: { pid: 5, name: "Other", bundle: "test.other" },
          controls: [save, password()],
        }),
      ),
    "the window moves": (c) => {
      c.change({ controls: [save, password()] });
      before(c, "capture", () =>
        c.change({
          window: top({ x: 100 }),
          controls: [{ ...save, x: 140 }, password(200, { x: 140 })],
        }),
      );
    },
    "a password manager opens on top": (c) => {
      const at = { x: 300, y: 300, w: 200, h: 200 };
      before(c, "capture", () => {
        c.change({ words: [{ text: secret, x: 350, y: 350, w: 50, h: 10 }] });
        const list = [
          { ...at, title: "", pid: 9, app: "Passwords", layer: 0 },
          { ...top(), id: 1, pid: 100, app: "Demo", layer: 0 },
        ];
        c.next("windows.list", ...Array(8).fill({ answer: list }));
      });
    },
  };
  for (const [name, happens] of Object.entries(cases)) {
    const { eyes, c } = desk({ controls: [save] }, { settleMs: 15 });
    happens(c);
    const taken = [];
    const usual = c.capture;
    c.capture = async (...args) => {
      const shot = await usual(...args);
      taken.push(shows(shot));
      return shot;
    };
    const got = await eyes.capture();
    // The secret really was in a picture, and that one was thrown away.
    assert.match(taken[0], /made-up/, name);
    assert.ok(got.picture, name + ": " + got.message);
    assert.doesNotMatch(shows(got), /made-up/, name);
    assert.match(shows(got), /Save/, name);
  }
});

test("EYE-3 sends nothing while the screen never holds still", async () => {
  const { eyes, c } = desk();
  let y = 100;
  after(
    c,
    "read",
    () =>
      c.change({
        controls: [button("save", "Save", (y += 5)), password(y + 60)],
      }),
    99,
  );
  const got = await eyes.capture();
  assert.equal(got.held, "unchecked");
  assert.match(got.message, /keeps changing/);
  assert.equal(eyes.latest(), null);
});

test("EYE-3 sends nothing when the computer didn't black out everything", async () => {
  const { eyes, c } = desk({ controls: [button("save", "Save"), password()] });
  const shot = await c.capture();
  c.next("capture", { answer: { ...shot, area: top(), hidden: 0 } });
  assert.equal((await eyes.capture()).held, "failed");
  // Or showed more than was asked for.
  c.next("capture", { answer: { ...shot, hidden: 9 } });
  assert.equal((await eyes.capture()).held, "failed");
});

test("EYE-3 no picture and no text of a computer that can't answer the four questions", async () => {
  const without = (key) => (answer) => {
    const { [key]: _, ...rest } = answer;
    return rest;
  };
  for (const [name, change] of [
    ["read", without("web")],
    ["read", without("webAreas")],
    ["read", without("passwordActive")],
    ["read", without("complete")],
    ["windows.list", (all) => all.map(without("layer"))],
  ]) {
    const { eyes, c, gate } = desk({ controls: [button("save", "Save")] });
    const [on, key] = name === "read" ? [c, name] : [c.windows, "list"];
    const usual = on[key];
    on[key] = async (...args) => change(await usual(...args));
    const got = await eyes.capture();
    assert.equal(got.held, "unchecked", String(change));
    assert.match(got.message, /can’t check .* for passwords/);
    assert.equal((await eyes.text()).held, "unchecked");
    assert.equal(asked(c, "capture").length, 0);
    assert.equal(gate.calls.length, 0);
  }
});

test("EYE-3 the Dock’s see-through window hides nothing, every other window does", async () => {
  const over = { x: 0, y: 0, w: 2000, h: 1000, pid: 2, layer: 20 };
  const act = (d) => d.eyes.find({ ref: 1 }, 1, "act");
  // The pretend Mac always has one, like a real one.
  const plain = desk();
  const [bar, dock] = await plain.c.windows.list();
  assert.deepEqual([bar.layer, dock.clear], [24, true]);
  assert.ok((await plain.eyes.capture()).picture);
  assert.deepEqual(asked(plain.c, "capture")[0][1].mask, []);
  assert.equal((await act(plain)).ref, "save");
  const solid = desk({ over: [over] });
  assert.match((await solid.eyes.capture()).message, /covers this one/);
});

test("EYE-3 behind Isaac’s own window comes the first normal one, not the menu bar", async () => {
  const { eyes, c } = desk();
  c.next("read", { fails: "refused" });
  c.next("apps.front", { answer: null });
  assert.ok((await eyes.capture()).picture);
  assert.equal(asked(c, "read")[1][1], 100);
});

test("EYE-3 of two windows that look the same the title tells, else the upper one counts", async () => {
  const twin = { ...top(), id: 7, pid: 100 };
  const same = { ...top({ modal: false }), id: null };
  const upper = desk({ window: same, over: [{ ...twin, title: same.title }] });
  assert.ok((await upper.eyes.capture()).picture);
  const other = desk({ window: same, over: [{ ...twin, title: "Other" }] });
  assert.ok((await other.eyes.capture()).message?.includes("covers this one"));
  // Its number says which one it is.
  const known = desk({ over: [{ ...twin, x: 990 }] });
  assert.ok((await known.eyes.capture()).picture);
});

test("EYE-3 a password manager in a frame of a page counts too", async () => {
  const { eyes } = desk({
    web: "read",
    frames: ["https://a.example/", "https://vault.bitwarden.com/#/vault"],
  });
  assert.equal((await eyes.capture()).held, "private");
});

test("EYE-3 there is no second way", () => {
  // Every file that Eyes can load, and who asks the computer for something to see.
  const folder = join(__dirname, "../../../app/isaac/eyes");
  const files = new Set(["index.js"]);
  for (const file of files)
    for (const [, next] of readFileSync(join(folder, file), "utf8").matchAll(
      /require\("(\.(?!\.\/sign-in")[^"]+)"\)/g, // that one only holds sentences
    ))
      files.add(join(next) + ".js");
  assert.ok(
    files.size > 4 && [...files].every((f) => readdirSync(folder).includes(f)),
  );
  for (const [name, times] of [
    ["capture", 1],
    ["findWords", 1],
    ["readText", 1],
    ["read", 4], // the app in front, or the one behind Isaac's own window, the others, and the Dock
  ]) {
    const found = [...files].flatMap((file) =>
      [
        ...readFileSync(join(folder, file), "utf8").matchAll(
          RegExp(`computer\\.${name}\\(`, "g"),
        ),
      ].map(() => file),
    );
    assert.deepEqual(found, Array(times).fill("sight.js"), name);
  }
});

test("EYE-4 sends nothing and says why when something can't be checked", async () => {
  const shown = { x: 400, y: 300, w: 80, h: 24 };
  for (const [name, start, happens, why] of [
    ["no page", web({ page: null }), null, /web page/],
    [
      "only the toolbar",
      web({ controls: [button("back", "Back", 40)], web: "empty" }),
      null,
      /web page/,
    ],
    [
      "a new tab in Dia, which has no page at all",
      web({
        controls: [button("back", "Back", 40)],
        web: "empty",
        webAreas: [],
        page: null,
      }),
      null,
      /no web page in this window, as in a new tab/,
    ],
    [
      "a list that isn't complete",
      {},
      (c) => {
        const list = {
          app: c.now().app,
          window: c.now().window,
          controls: [{ ref: "a", role: "button", ...shown }],
          complete: false,
        };
        c.next("read", ...Array(9).fill({ answer: list }));
      },
      /all of this window/,
    ],
    [
      "a password box without a place",
      {},
      (c) => {
        const list = {
          app: c.now().app,
          window: c.now().window,
          controls: [{ ref: "a", role: "button", ...shown }, password(null)],
          complete: true,
        };
        c.next("read", ...Array(9).fill({ answer: list }));
      },
      /all of this window/,
    ],
    [
      "only a bar at the bottom",
      web({
        controls: [button("all", "Show all downloads", 660, { x: 400 })],
        web: null,
      }),
      null,
      /web page/,
    ],
    ["an empty page in any app", { web: "empty" }, null, /web page/],
    [
      "a password box that nobody finds",
      { passwordActive: true },
      null,
      /password box/,
    ],
    [
      "a browser that can't say if a password box is in use",
      web({ passwordActive: null }),
      null,
      /web page/,
    ],
    [
      "no answer from the app",
      {},
      (c) => c.next("read", { fails: "timeout" }),
      /didn’t answer/,
    ],
    [
      "no address from the browser",
      web(),
      (c) => c.next("page.address", { fails: "timeout" }),
      /didn’t answer/,
    ],
    [
      "a window on top of everything",
      {},
      (c) => {
        const list = [
          { ...top(), pid: 3, app: "Veil", layer: 0 },
          { ...top(), id: 1, pid: 100, app: "Demo", layer: 0 },
        ];
        c.next("windows.list", ...Array(9).fill({ answer: list }));
      },
      /covers/,
    ],
    [
      "a window that isn't in the list",
      {},
      (c) => c.next("windows.list", ...Array(9).fill({ answer: [] })),
      /which window/,
    ],
  ]) {
    const { eyes, c, gate } = desk(start);
    happens?.(c);
    const got = await eyes.capture();
    assert.equal(got.held, "unchecked", name);
    assert.match(got.message, why, name);
    assert.equal(asked(c, "capture").length, 0, name);
    assert.equal(gate.calls.length, 0, name);
  }
});

test("EYE-4 knows a browser by its whole name only", () => {
  const { isBrowser } = require("../../../app/isaac/eyes/private");
  for (const name of [
    "Google Chrome",
    "Firefox",
    "LibreWolf",
    "Tor Browser",
    "Avast Secure Browser",
    "Epic Privacy Browser",
  ])
    assert.equal(isBrowser({ name }), true, name);
  for (const name of ["Database Browser", "File Browser", "Opera Tickets"])
    assert.equal(isBrowser({ name }), false, name);
});

test("EYE-4 waits for a page that is just opening", async () => {
  const { eyes, c } = desk(web({ controls: [] }));
  after(c, "read", () => c.change(web()));
  assert.equal((await eyes.capture()).page, page.url);
});

test("EYE-4 a silent computer ends in a clear answer, and a late one is dropped", async () => {
  const { eyes, c } = desk({}, { limitMs: 40 });
  c.next("read", { never: true });
  assert.equal((await eyes.capture()).held, "unchecked");
  c.next("capture", { late: 80 });
  assert.equal((await eyes.capture()).held, "unchecked");
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(eyes.latest(), null);
  assert.equal((await eyes.capture()).frameId, 1);
});

test("EYE-4 says which permission is missing, and never throws", async () => {
  const { eyes, c } = desk({ permissions: { screen: false } });
  assert.equal((await eyes.capture()).held, "no_permission");
  c.change({ permissions: { control: false } });
  assert.equal((await eyes.capture()).held, "no_permission");
  assert.equal((await eyes.capture({ where: "browser" })).held, "failed");
  c.change({ permissions: {} });
  c.next("windows.list", { answer: null });
  assert.equal((await eyes.capture()).held, "failed");
});

test("EYE-6 looks at the app behind Isaac's own window", async () => {
  const { eyes, c } = desk();
  c.next("read", { fails: "refused" }, {}, { fails: "refused" });
  c.next("apps.front", { answer: null }, { answer: null });
  assert.equal((await eyes.capture()).app.pid, 100);
  assert.equal(asked(c, "read")[1][1], 100);
});

test("a page scrolling with only text is noticed too", async () => {
  const words = (y) => ({
    words: [{ text: "Long story", x: 40, y, w: 80, h: 10 }],
  });
  const { eyes, c } = desk({ controls: [], ...words(300) });
  before(c, "capture", () => c.change(words(200)));
  await eyes.capture();
  assert.equal(asked(c, "capture").length, 2);
});
