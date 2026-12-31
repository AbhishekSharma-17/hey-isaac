// “Always allow” beside “Allow once” (SAF-1).
const test = require("node:test");
const assert = require("node:assert/strict");
const { chrome, finder, setup, wait } = require("./gate-setup");
const { wording } = require("../../../app/isaac/hands/question-window");

const place = { x: 100, y: 100, w: 80, h: 30 };
const button = (name, more) => ({
  ref: "e1",
  role: "button",
  name,
  ...place,
  ...more,
});
const always = async ({ onAnswer }) => {
  await wait(420);
  onAnswer({ answer: "yes", lasts: "always" });
};
/** Presses that button. saved: what was allowed for good before. */
async function press(name, { saved = [], perform, ...shows } = {}) {
  const settings = { asks: "never", alwaysAllowed: saved };
  const s = setup({
    settings,
    controls: [button(name)],
    answer: always,
    ...shows,
  });
  const result = await s.perform({ action: "press", ref: 1 }, perform);
  const [, , kept] = s.personal.calls.find(([n]) => n === "set") ?? [];
  return { ...s, result, kept };
}
const deleting = { kind: "delete", app: "com.apple.finder", name: "Finder" };

test("SAF-1 “always” is offered, done, saved, and not asked again", async () => {
  const first = await press("Delete", { app: finder });
  assert.deepEqual(first.asked[0].offers, ["always"]);
  assert.ok(first.did().length);
  assert.deepEqual(first.kept, [deleting]);
  const next = await press("Delete", { app: finder, saved: first.kept });
  assert.equal(next.asked.length, 0);
  assert.ok(next.did().length);
});

test("SAF-1 it holds for one kind, one app and one site", async () => {
  const web = { app: chrome };
  const shop = { ...web, page: { url: "https://www.shop.example/a" } };
  const first = await press("Delete", shop);
  assert.equal(first.kept[0].site, "shop.example");
  const { kept: saved } = first;
  assert.equal((await press("Delete", { ...shop, saved })).asked.length, 0);
  const other = { ...web, page: { url: "https://other.example/" }, saved };
  assert.equal((await press("Delete", other)).asked.length, 1);
  assert.equal((await press("Accept", { ...shop, saved })).asked.length, 1);
  assert.equal((await press("Delete", { app: finder, saved })).asked.length, 1);
});

test("SAF-1 never for paying, and never on the word of a page or another program", async () => {
  const all = ["pay", "delete"].map((kind) => ({ ...deleting, kind }));
  const pay = await press("Buy now", { app: finder, saved: all });
  assert.equal(pay.asked[0].offers, undefined);
  assert.equal(pay.kept, undefined, "a click that nobody offered counts once");
  for (const foreign of [{ from: "tool" }, { perform: { origin: "screen" } }]) {
    const s = await press("Delete", { app: finder, saved: all, ...foreign });
    assert.equal(s.asked.length, 1);
    assert.equal(s.asked[0].offers, undefined);
    assert.equal(s.kept, undefined);
  }
});

test("SAF-1 without a known site a browser offers only “once”", async () => {
  const s = await press("Delete", { app: chrome, page: null });
  assert.equal(s.asked[0].offers, undefined);
});

test("SAF-1 the button says what it covers", () => {
  const tr = (text, given = {}) =>
    text.replace(/\{(\w+)\}/g, (_, key) => given[key]);
  const ask = {
    kind: "delete",
    app: "Finder",
    target: "",
    content: "x",
    receipt: [],
    offers: ["always"],
  };
  const label = (always) => wording({ ...ask, always }, tr).offers[0].label;
  const where = { app: "f", name: "Finder" };
  assert.equal(
    label({ ...where, kinds: ["delete", "move"] }),
    "Always allow deleting, moving and renaming in Finder",
  );
  assert.equal(
    label({ ...where, kinds: ["send"], site: "shop.example" }),
    "Always allow sending in shop.example",
  );
  assert.equal(label(undefined), "Always allow in this folder");
});
