const test = require("node:test");
const assert = require("node:assert/strict");
const {
  language,
  translate,
  translateDocument,
  translations,
} = require("../../../app/isaac/show/i18n");

// Isaac ships in English only. One made-up table keeps the way in open for
// another language, without a translation nobody here can check.
test.before(() => {
  translations.xx = {
    Settings: "SETTINGS",
    "Start listening": "LISTEN",
    "{service} didn’t accept your key": "KEY REFUSED: {service}",
  };
});
test.after(() => delete translations.xx);

test("a language without a table falls back to English", () => {
  for (const locale of ["en", "ko-KR", "zh-Hant", "", null, undefined])
    assert.equal(language(locale), "en");
  for (const locale of ["constructor", "__proto__"])
    assert.equal(language(locale), "en");
  for (const locale of ["xx", "xx-YY", "XX_yy"])
    assert.equal(language(locale), "xx");
});

test("text without a translation stays as it is", () => {
  assert.equal(translate("en", "Start listening"), "Start listening");
  assert.equal(translate("xx", "Start listening"), "LISTEN");
  assert.equal(translate("xx", "External diagnostic"), "External diagnostic");
  assert.equal(translate("xx", "constructor"), "constructor");
  assert.equal(translate("xx", undefined), undefined);
});

test("a value is never read as another gap to fill in", () => {
  const text = "{service} didn’t accept your key";
  const service = "NotAllowedError {service}";
  assert.equal(
    translate("en", text, { service }),
    "NotAllowedError {service} didn’t accept your key",
  );
  assert.equal(
    translate("xx", text, { service }),
    "KEY REFUSED: NotAllowedError {service}",
  );
  assert.equal(translate("en", text), text);
});

test("the page gets its text and labels translated, but not values or scripts", () => {
  const label = {
    data: "  Settings\n",
    parentElement: { closest: () => null },
  };
  const script = { data: "Settings", parentElement: { closest: () => true } };
  const attrs = new Map([
    ["value", "Settings"],
    ["title", "Settings"],
    ["aria-label", "Start listening"],
  ]);
  const element = {
    hasAttribute: (name) => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name),
  };
  const nodes = [label, script];
  const doc = {
    documentElement: {},
    body: {},
    createTreeWalker: () => ({ nextNode: () => nodes.shift() }),
    querySelectorAll: () => [element],
  };
  translateDocument(doc, "en");
  assert.equal(doc.documentElement.lang, "en");
  assert.equal(label.data, "  Settings\n");
  translateDocument(doc, "xx");
  assert.equal(doc.documentElement.lang, "xx");
  assert.equal(label.data, "SETTINGS");
  assert.equal(script.data, "Settings");
  assert.equal(attrs.get("title"), "SETTINGS");
  assert.equal(attrs.get("aria-label"), "LISTEN");
  assert.equal(attrs.get("value"), "Settings");
});
