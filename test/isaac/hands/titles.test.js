// The name of a tab is the title of a page, and says nothing about the press.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./gate-setup");

const dia = { pid: 100, name: "Dia", bundle: "company.thebrowser.dia" };
const window = { x: 0, y: 0, w: 1200, h: 800, title: "Orders" };
const shop = {
  app: dia,
  window,
  page: { url: "https://shop.example.com/orders" },
  pageAt: { x: 250, y: 60, w: 950, h: 740 }, // the tabs are in a list on the left
};
const at = { ref: "e1", y: 300, w: 200, h: 30 };
const press = (more, page = shop) => {
  const s = setup({ ...page, controls: [{ ...at, ...more }] });
  return s
    .perform({ action: "press", ref: 1, effect: "none" })
    .then(({ status }) => ({ status, asked: s.asked.map((q) => q.kind) }));
};

for (const role of ["button", "tab", "row", "link"])
  test(`a ${role} beside the page with the title “Buy iPhone 17 - Apple” only opens it`, async () => {
    const name = "Buy iPhone 17 - Apple (IN)";
    assert.deepEqual(await press({ role, name, x: 20 }), {
      status: "done",
      asked: [],
    });
  });

test("the same words in the page, in a dialog or without a known page still ask", async () => {
  const name = "Buy iPhone 17 for ₹82,900";
  const one = { role: "button", name };
  for (const [what, page, x] of [
    ["in the page", shop, 400],
    ["a dialog", { ...shop, window: { ...window, modal: true } }, 20],
    ["no page known", { ...shop, page: null }, 20],
    ["another app", { ...shop, app: { ...dia, bundle: "com.example.x" } }, 20],
  ])
    assert.deepEqual((await press({ ...one, x }, page)).asked, ["pay"], what);
  const short = { role: "button", name: "Buy now", x: 20 };
  assert.deepEqual((await press(short)).asked, ["pay"]);
});
