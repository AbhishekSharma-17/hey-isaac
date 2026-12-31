// EYE-7: what is in a text box goes out only when a step needs it.
const test = require("node:test");
const assert = require("node:assert/strict");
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

test("EYE-7 tells the name of a box and that it is filled, never with what", async () => {
  const { eyes, c } = desk({
    controls: [
      { ...password(100), role: "text box", name: "City" },
      password(200),
      button("size", "Size", 300, {
        state: { value: secret, focused: true, extra: secret },
      }),
      button("bold", "Bold", 350, { state: { value: "on" } }),
    ],
  });
  // A library that says too much.
  const seen = await c.read();
  const list = {
    ...seen,
    controls: seen.controls.map((k) => ({ ...k, value: secret })),
  };
  c.next("read", { answer: list }, { answer: list });
  const { picture, ...view } = await eyes.capture();
  assert.doesNotMatch(JSON.stringify(view), /made-up/);
  assert.equal(view.controls[0].name, "City");
  assert.equal(view.controls[0].filled, true);
  assert.equal(view.controls[1].filled, true);
  assert.deepEqual(view.controls[2].state, { focused: true });
  assert.deepEqual(view.controls[3].state, { value: "on" });
});

test("EYE-7 reads contents only when asked, and never a password box", async () => {
  const { eyes, c } = desk({
    controls: [
      {
        ...password(100),
        ref: "city",
        role: "text box",
        name: "City",
        text: "Pune",
      },
      password(200),
      password(300, { ref: "shown", role: "text box" }),
    ],
  });
  await eyes.capture();
  assert.equal(asked(c, "readText").length, 0);
  assert.deepEqual(await eyes.text(1), { text: "Pune", whole: true });
  assert.deepEqual(await eyes.text("city"), { text: "Pune", whole: true });
  for (const ref of [2, 3, "pw", "shown"])
    assert.equal((await eyes.text(ref)).held, "private");
  assert.equal((await eyes.text(9)).held, "failed");
  assert.equal((await eyes.text("unknown")).held, "failed");
  // It turns into a password box, or goes away, while it is read.
  before(c, "readText", () =>
    c.change({ controls: [password(100, { ref: "city" })] }),
  );
  assert.equal((await eyes.text(1)).held, "private");
  c.change({
    controls: [
      { ...password(100), ref: "city", role: "text box", name: "City" },
    ],
  });
  after(c, "readText", () => c.change({ controls: [] }));
  c.next("readText", { answer: { text: secret, whole: true } });
  assert.equal((await eyes.text(1)).held, "failed");
});

test("EYE-7 the text of a window has its words and names, not what was typed", async () => {
  const { eyes } = desk({
    words: [
      { text: "Total ₹799", x: 40, y: 60, w: 80, h: 10 },
      { text: "Pay", x: 40, y: 100, w: 30, h: 10 },
    ],
    controls: [
      button("pay", "Pay"),
      password(200),
      { ...password(300), role: "text box", name: "City" },
    ],
  });
  assert.deepEqual(await eyes.text(), {
    text: "Total ₹799\nPay\nPassword\nCity",
    whole: true,
  });
});

test("an address goes out without the name and password in it", async () => {
  const { eyes } = desk(
    web({ page: { url: "https://me:" + secret + "@shop.example/a" } }),
  );
  assert.equal((await eyes.capture()).page, "https://shop.example/a");
});

test("EYE-7 text obeys the same rules as a picture", async () => {
  const box = {
    ...password(300),
    ref: "note",
    role: "text box",
    name: "Note",
    x: 400,
  };
  const { eyes, c } = desk(web({ controls: [box] }));
  await eyes.capture();
  assert.equal((await eyes.text(1)).text, secret);
  // The same box, but by now it belongs to a password manager.
  c.change({ page: { url: "https://vault.bitwarden.com/" } });
  assert.equal((await eyes.text(1)).held, "private");
  assert.equal((await eyes.text()).held, "private");
  // A page that nobody could read must not look like an empty one.
  c.change({ page: null });
  assert.equal((await eyes.text()).held, "unchecked");
  assert.equal((await eyes.text(1)).held, "unchecked");
  c.change(web({ controls: [button("back", "Back", 40)], web: "empty" }));
  assert.equal((await eyes.text()).held, "unchecked");
  // The words beside a box can say that it is one for passwords.
  const near = desk({
    controls: [{ ...box, name: "Required", near: "Password" }],
  });
  assert.doesNotMatch(shows(await near.eyes.capture()), /made-up/);
  assert.equal((await near.eyes.text(1)).held, "private");
  assert.equal((await desk({ controls: [] }).eyes.text()).whole, false);
});

test("EYE-3 titles of tabs only from a window that Eyes may show, and none of a password page", async () => {
  const all = [
    "News",
    "Passwords",
    "Vault | Bitwarden Web Vault",
    "Google Password Manager",
    "How to reset a password",
  ];
  const { eyes, c } = desk(web());
  assert.deepEqual(await eyes.titles("tabs", 300, all), {
    titles: ["News", "How to reset a password"],
  });
  c.change({ page: { url: "https://vault.bitwarden.com/" } });
  assert.equal((await eyes.titles("tabs", 300, all)).held, "private");
  c.change({ page: { url: "https://example.com/" }, web: "unread" });
  assert.equal((await eyes.titles("tabs", 300, all)).held, "unchecked");
  // An empty new tab in front hides none of the others.
  c.change({ page: { url: "chrome://newtab/" }, web: "empty" });
  assert.deepEqual(await eyes.titles("tabs", 300, all), {
    titles: ["News", "How to reset a password"],
  });
});

test("EYE-3 the menus of a browser are never told, because its history is in them", async () => {
  const { eyes, c } = desk(web());
  const titles = ["Export…", "Print…"];
  assert.equal((await eyes.titles("menu", 300, titles)).held, "private");
  c.change({
    app: { pid: 5, name: "Notes", bundle: "test.notes" },
    page: null,
  });
  assert.deepEqual(await eyes.titles("menu", 5, titles), { titles });
});

test("EYE-3 the menu of an icon is told, but never what was copied or in a password manager", async () => {
  const { eyes } = desk({
    icons: [
      { pid: 41, name: "Tailscale" },
      { pid: 42, name: "Maccy" },
      { pid: 43, name: "Bitwarden" },
    ],
  });
  const titles = ["Connect"];
  assert.deepEqual(await eyes.titles("icon", 41, titles), { titles });
  for (const pid of [42, 43, 44])
    assert.equal((await eyes.titles("icon", pid, titles)).held, "private");
});
