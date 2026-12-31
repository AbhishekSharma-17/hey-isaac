// Text from a model stays text, and what the bar and the card make of it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const format = require("../../../app/isaac/show/format");
const { blocks, fitsBar, length, plain, sentenceEnd } = format;
const { cardAt, keepInside } = require("../../../app/isaac/show/layout");
const { costText } = require("../../../app/isaac/show/facts");

test("SHW-3 every half-written answer can be shown, also in the middle of a mark", () => {
  const text =
    "# Head\n\nSome **bold** and `code`.\n\n1. One\n   - deep\n2. Two\n\n```js\nlet a = 1;\n```\n> quote\n| a | b |\n|---|---|";
  for (let i = 0; i <= text.length; i++) {
    const part = text.slice(0, i);
    for (const b of blocks(part))
      assert.ok(b.items?.length || typeof b.text === "string", part);
    plain(part);
  }
  assert.deepEqual(
    blocks(text).map((b) => b.kind),
    ["head", "p", "ol", "code", "quote", "code"],
  );
});

test("SHW-2 the length counts what a person sees, not the signs around it", () => {
  assert.ok(fitsBar("**" + "x".repeat(120) + "**"));
  assert.ok(!fitsBar("x".repeat(121)));
  assert.equal(length("👋🏽".normalize()), 2);
  assert.ok(fitsBar("😀".repeat(120)));
  assert.ok(!fitsBar("```\nls\n```"));
});

test("SHW-2 Copy gives plain text with its lists", () => {
  assert.equal(
    plain("## Hi\n3. a **b**\n4. c\n   - d\n\nend"),
    "Hi\n\n3. a b\n4. c\n  - d\n\nend",
  );
  assert.equal(plain("2024. A year isn’t a list"), "2024. A year isn’t a list");
});

test("SHW-2 code between fences on one line is not lost", () => {
  assert.equal(
    plain("Run this:\n```npm test``` then tell me."),
    "Run this:\nnpm test then tell me.",
  );
});

test("SET-5 a screen reader gets whole sentences only", () => {
  assert.equal(sentenceEnd("One. Two and"), 5);
  assert.equal(sentenceEnd("No end yet"), 0);
  assert.equal(sentenceEnd("Version 2.5 is"), 0);
});

test("a card takes the first corner that covers nothing, and grows inside the screen", () => {
  const area = { x: 0, y: 24, width: 1440, height: 876 };
  const size = { width: 380, height: 420 };
  const right = cardAt(area, size, []);
  assert.deepEqual([right.x, right.y], [1044, 40]);
  const low = cardAt(area, size, [{ x: 1400, y: 60, width: 10, height: 10 }]);
  assert.deepEqual([low.x, low.y], [1044, 464]);
  const grown = keepInside(area, { x: 1200, y: 700 }, size, false);
  assert.deepEqual([grown.x, grown.y], [1060, 480]);
});

test("a price nobody knows never looks like nothing", () => {
  assert.equal(costText({ usd: 0, unknown: 0, planCalls: 0 }), "");
  assert.equal(
    costText({ usd: 0.004, unknown: 0, planCalls: 0 }),
    "under $0.01",
  );
  assert.equal(
    costText({ usd: 1.2, unknown: 1, planCalls: 2 }),
    "$1.20 + price unknown + ChatGPT plan",
  );
});
