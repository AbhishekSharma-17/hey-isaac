// WEB-7: the window around the pages.
const assert = require("node:assert/strict");
const { existsSync, writeFileSync } = require("node:fs");
const { desktopCapturer, nativeTheme, screen } = require("electron");
const { until, pause } = require("./world");

module.exports = {
  async "WEB-7 a click or a key in the page is told, and closing the window too"(
    make,
  ) {
    const w = make();
    await w.go("https://mice.test/controls");
    await w.browser.show(true);
    await pause(300);
    const at = { x: 300, y: 300, button: "left", clickCount: 1 };
    w.input({ type: "mouseMove", ...at });
    await pause(100);
    assert.equal(w.told.UserTookOver.length, 0);
    w.input({ type: "mouseDown", ...at }, { type: "mouseUp", ...at });
    await until("the click", () => w.told.UserTookOver.length === 1);
    w.input({ type: "keyDown", keyCode: "A" });
    await until("the key", () => w.told.UserTookOver.length === 2);
    w.window().close();
    await until("the end", () => w.told.UserTookOver.length === 3);
    assert.equal(w.isOpen(), false);
  },

  async "WEB-7 the bar shows the real host, switches tabs and hides the window"(
    make,
  ) {
    const w = make();
    await w.go("https://mice.test/controls");
    await w.go(
      "https://www.a-very-long-name-that-looks-like-your-bank.evil.test/second",
    );
    await w.browser.show(true);
    const bar = (code) => until(code, () => w.bar(code));
    await bar("document.querySelectorAll('.tab').length === 2");
    await bar(
      "document.querySelector('#where b').textContent.includes('evil.test')",
    );
    await w.bar("document.querySelector('.tab button').click()");
    await until(
      "the first tab",
      async () => (await w.browser.tabs())[0].isActive,
    );
    await w.bar(
      "[...document.querySelectorAll('#bar .btn')].find((b) => b.textContent === 'Hide').click()",
    );
    await until("it to hide", () => !w.window().isVisible());
    assert.equal(w.isOpen(), true);
    // A page has no way to the bar.
    assert.equal(
      await w.js("typeof browser + typeof require"),
      "undefinedundefined",
    );
  },

  async "pictures of the window"(make) {
    if (!existsSync("/pictures") || screen.getPrimaryDisplay().scaleFactor > 1)
      return;
    for (const [theme, source] of [
      ["graphite", "light"],
      ["graphite", "dark"],
    ]) {
      nativeTheme.themeSource = source;
      const w = make({ theme });
      await w.go("https://shop.test/one");
      await w.go("https://search.test/results?q=quiet%20wireless%20mouse");
      await w.browser.show(true);
      await pause(800);
      await shot(w, source + "-tabs");
      await w.browser.act({
        do: "open",
        url: "https://accounts.google.com/v3/signin",
      });
      await pause(800);
      await shot(w, source + "-google");
      await w.close();
    }
  },
};

/** The whole window with its page, from the pretend screen. */
async function shot(w, name) {
  const [{ thumbnail }] = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: screen.getPrimaryDisplay().size,
  });
  const [x, y] = w.window().getPosition();
  const [width, height] = w.window().getSize();
  const picture = thumbnail.crop({ x, y, width, height });
  writeFileSync(`/pictures/${name}.png`, picture.toPNG());
}
