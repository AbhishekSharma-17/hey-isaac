const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  find,
  holds,
  isFixed,
  withValues,
} = require("../../../app/isaac/recordings/replay");

const control = (ref, name, more) => ({
  ref,
  role: "button",
  name,
  x: ref * 50,
  y: 10,
  w: 40,
  h: 20,
  ...more,
});
const view = (controls, more) => ({
  app: { pid: 1, name: "Books", id: "test.books" },
  window: "Invoices",
  controls,
  complete: true,
  ...more,
});
const step = (target, more) => ({
  id: "2",
  label: "Press it",
  app: "Books",
  window: "Invoices",
  action: "press",
  target: { role: "button", name: "Send", ...target },
  ...more,
});
const ref = (...args) => find(...args).ref;

test("REC-5 a button is found by its role and name wherever it is", () => {
  const moved = control(7, "Send", { x: 900, y: 600, w: 10, h: 10 });
  assert.equal(ref(view([control(1, "Save"), moved]), step()), 7);
  assert.equal(ref(view([control(1, "send ")]), step()), 1);
});

test("REC-5 of two with the same name only the words beside them decide, never which is nearer", () => {
  const rows = [
    control(1, "Send", { near: "Ann" }),
    control(2, "Send", { near: "Bo" }),
  ];
  assert.equal(ref(view(rows), step({ near: "Bo" })), 2);
  assert.equal(ref(view(rows), step({ near: "Cy" })), undefined);
  assert.equal(ref(view(rows), step()), undefined);
  const twins = [rows[1], control(3, "Send", { near: "Bo" })];
  assert.equal(ref(view(twins), step({ near: "Bo" })), undefined);
  // Bo's row is gone, and nothing tells whose button the last one is.
  assert.equal(
    ref(view([control(1, "Send")]), step({ near: "Bo" })),
    undefined,
  );
});

test("REC-6 anything else is not that button", () => {
  const no = (controls, more, s = step()) =>
    assert.equal(ref(view(controls, more), s), undefined);
  no([]);
  no([control(1, "Send now")]);
  no([control(1, "Send", { role: "link" })]);
  no([control(1, "Send", { state: { disabled: true } })]);
  no([control(1, "Send")], { window: "Send money?" });
  no([control(1, "Send")], { app: { pid: 2, name: "Mail", id: "x" } });
  // There may be a second one that the list doesn't have.
  no([control(1, "Send")], { complete: false });
  // A tick that is there already would be taken away.
  const tick = step({ role: "check box", state: "off" });
  const box = (value) =>
    control(1, "Send", { role: "check box", state: { value } });
  no([box("on")], {}, tick);
  assert.equal(ref(view([box("off")]), tick), 1);
});

test("REC-5 the title of a window may count or change with the document of this run", () => {
  const send = [control(1, "Send")];
  const mail = { app: { pid: 1, name: "Books", id: "com.apple.mail" } };
  assert.equal(
    ref(view(send, { ...mail, window: "• Invoices (4)" }), step()),
    1,
  );
  // A page tells what is unread at the start of its title.
  const site = "https://docs.example";
  const page = {
    app: { pid: 1, name: "Books", id: "com.google.chrome" },
    page: site,
  };
  const docs = (window) => step({}, { site, window });
  const tab = (window) => view(send, { ...page, window });
  assert.equal(ref(tab("(3) Invoices"), docs("Invoices")), 1);
  assert.equal(
    ref(tab("Contract (2) - Docs"), docs("Contract (1) - Docs")),
    undefined,
  );
  // Elsewhere a number names another document.
  for (const [recorded, now] of [
    ["Contract (1).docx", "Contract (2).docx"],
    ["Backup 09:15", "Backup 14:30"],
  ]) {
    const mine = step({}, { window: recorded });
    assert.equal(ref(view(send, { window: now }), mine), undefined, now);
  }
  // The step before was in the same window as this one, and still is.
  const before = { recorded: "Invoices", window: "Invoices 2027" };
  const now = view(send, { window: "Invoices 2027" });
  assert.equal(ref(now, step(), before), 1);
  assert.equal(ref(now, step()), undefined);
});

test("REC-6 what must be there or gone after a step is checked without AI", () => {
  const now = view([control(1, "Sent")], { window: "Invoice" });
  assert.equal(holds(now, { there: "sent" }), true);
  assert.equal(holds(now, { there: "Invoice" }), true);
  assert.equal(holds(now, { there: "Paid" }), false);
  assert.equal(holds(now, { gone: "Draft" }), true);
  assert.equal(holds(now, { gone: "Sent" }), false);
  assert.equal(holds({ ...now, complete: false }, { gone: "Draft" }), false);
});

test("REC-9 the words of this run take their places", () => {
  const given = step(
    { name: "Open {i1}" },
    {
      window: "{i1} - Books",
      inputId: "i2",
      expect: { there: "{i1} is open" },
    },
  );
  const now = withValues(given, { i1: "May {i2}", i2: "250" });
  assert.equal(now.target.name, "Open May {i2}", "words are never a gap");
  assert.equal(now.window, "May {i2} - Books");
  assert.equal(now.text, "250");
  assert.deepEqual(now.expect, { there: "May {i2} is open" });
});

test("REC-6 a step without a name is for the AI", () => {
  assert.equal(isFixed(step()), true);
  assert.equal(isFixed(step({ name: undefined })), false);
  assert.equal(isFixed(step({}, { action: "fill" })), false);
  assert.equal(isFixed(step({}, { action: "fill", text: "" })), true);
  assert.equal(isFixed({ ...step(), target: undefined }), false);
  const open = { ...step(), target: undefined, action: "open" };
  assert.equal(isFixed(open), false, "a file that only Isaac had a name for");
  assert.equal(isFixed({ ...open, input: { address: "a.example" } }), true);
  const menu = { ...open, action: "choose_menu" };
  assert.equal(isFixed({ ...menu, path: ["File", "Save"] }), true);
  assert.equal(isFixed(menu), false);
});

test("REC-5 a step from a website is done on exactly that website", () => {
  const send = [control(1, "Send")];
  const chrome = { pid: 1, name: "Books", id: "com.google.chrome" };
  const on = (page) => view(send, { app: chrome, page });
  const mine = step({}, { site: "https://staging.shop.example" });
  assert.equal(ref(on("https://staging.shop.example/a?b=c"), mine), 1);
  for (const page of [
    "https://shop.example/a",
    "http://staging.shop.example/a",
    "https://staging.shop.example:8443/a",
    undefined,
  ])
    assert.equal(ref(on(page), mine), undefined, page);
  // Without a known site the AI looks at it.
  assert.equal(ref(on("https://shop.example"), step()), undefined);
});
