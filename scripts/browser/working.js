// WEB-1 and WEB-2: reading and using pages.
const assert = require("node:assert/strict");
const { BrowserWindow } = require("electron");
const { until, webContents } = require("./world");

module.exports = {
  async "WEB-1 a page is opened, read and used, with its own input events"(
    make,
  ) {
    const w = make();
    const { status, data } = await w.go("https://mice.test/controls");
    assert.deepEqual(
      [status, data],
      ["done", { page: "https://mice.test/controls" }],
    );
    const { controls, texts, webAreas } = await w.read();
    assert.equal(webAreas[0].url, "https://mice.test/controls");
    const list = controls.map((c) => `${c.role}: ${c.name}`);
    for (const one of [
      "button: Next",
      "link: More mice",
      "search box: Search",
      "text box: Note",
      "button: Send it",
      "combo box: Sort by",
      "checkbox: Only in stock",
      "item: Mouse One",
      "text box: Long text",
      "button: At the bottom",
    ])
      assert.ok(list.includes(one), `${one} in ${list}`);
    const by = (name) => controls.find((c) => c.name === name);
    assert.equal(by("More mice").link, "https://mice.test/second");
    assert.equal(by("Note").filled, true);
    assert.equal(by("Search").filled, false);
    assert.equal(by("Only in stock").state.value, "off");
    assert.ok(texts.some((t) => t.text === "Mice"));
    // What stands in a box is no text of the page, only whether it is filled.
    assert.ok(!JSON.stringify({ controls, texts }).includes("old words"));

    assert.equal((await w.act("click", "Next")).status, "done");
    await until("the press", async () =>
      (await w.js("document.title")).includes("press:true"),
    );
    assert.equal(
      (await w.act("fill", "Search", { text: "quiet mouse" })).status,
      "done",
    );
    assert.match(await w.js("document.title"), /typed:true/);
    const box = await w.control("Search");
    assert.deepEqual(await w.browser.text(box.ref), {
      text: "quiet mouse",
      whole: true,
    });
    await w.act("fill", "Search", { text: "other" });
    assert.equal((await w.browser.text(box.ref)).text, "other");
    await w.act("fill", "Search", { text: "" });
    assert.equal(await w.js("q.value"), "");
    await w.act("fill", "Long text", { text: "one\ntwo" });
    assert.equal(
      await w.js("document.querySelector('textarea').value"),
      "one\ntwo",
    );
    assert.equal(
      (await w.act("fill", "Sort by", { text: "cheapest" })).status,
      "done",
    );
    assert.equal(
      await w.js("document.querySelector('select').value"),
      "Cheapest",
    );
    assert.equal(
      (await w.act("fill", "Sort by", { text: "nothing" })).status,
      "failed",
    );
    assert.equal((await w.act("click", "Sort by")).status, "failed");
    await w.act("click", "Only in stock");
    assert.equal((await w.control("Only in stock")).state.value, "on");
    await w.act("click", "Mouse One");
    assert.match(await w.js("document.title"), /card/);
  },

  async "WEB-1 keys, scrolling, and Enter is named after the button it presses"(
    make,
  ) {
    const w = make();
    await w.go("https://mice.test/controls");
    const page = "https://mice.test/controls";
    const { ref: focused } = await w.control("Note");
    await w.act("fill", "Note", { text: "new" });
    const main = (await w.read()).controls.filter((c) => c.default);
    assert.deepEqual(
      main.map((c) => c.name),
      ["Send it"],
    );
    const enter = { do: "keys", chord: "return", page };
    assert.equal(
      (await w.browser.act({ ...enter, focused: "other" })).status,
      "failed",
    );
    assert.doesNotMatch(await w.js("document.title"), /sent/);
    assert.equal((await w.browser.act({ ...enter, focused })).status, "done");
    assert.match(await w.js("document.title"), /sent/);
    assert.equal(
      (await w.browser.act({ ...enter, chord: "cmd+v", focused })).status,
      "failed",
    );
    assert.equal((await w.act("click", "At the bottom")).status, "failed");
    const low = await w.control("At the bottom");
    await w.browser.act({ do: "reveal", ref: low.ref });
    assert.equal((await w.act("click", "At the bottom")).status, "done");
    await w.browser.act({ do: "scroll", x: 300, y: 300, down: -100, right: 0 });
    await until("the top", async () => (await w.js("scrollY")) === 0);
    await w.browser.act({ do: "scroll", x: 300, y: 300, down: 5, right: 0 });
    await until("a bit lower", async () => (await w.js("scrollY")) > 100);
  },

  async "WEB-1 tabs: at most five, closed ones end, and back goes back"(make) {
    const w = make();
    for (const path of ["second", "one", "two", "results", "blank", "controls"])
      await w.go("https://mice.test/" + path);
    const tabs = await w.browser.tabs();
    assert.equal(tabs.length, 5);
    assert.equal(tabs.at(-1).url, "https://mice.test/controls");
    assert.equal((await w.browser.act({ do: "back" })).status, "done");
    await until("the page before", async () =>
      (await w.browser.tabs()).at(-1).url.endsWith("/blank"),
    );
    await w.browser.act({ do: "switch", tab: tabs[1].id });
    assert.ok((await w.browser.tabs())[1].isActive);
    const pages = () => webContents.getAllWebContents().length;
    const before = pages();
    await w.browser.act({ do: "close", tab: tabs[1].id });
    await until("the tab to end", () => pages() === before - 1);
    assert.equal((await w.browser.tabs()).length, 4);
  },

  async "WEB-2 it works in a hidden window, and nothing there takes the keyboard"(
    make,
  ) {
    const user = new BrowserWindow({ width: 300, height: 200 });
    await user.loadURL("data:text/html,<input autofocus>");
    user.focus();
    await until("the user's window", () => user.isFocused());
    const w = make();
    await w.go("https://mice.test/controls");
    assert.equal(w.window().isVisible(), false);
    await w.act("fill", "Search", { text: "quiet" });
    await w.act("click", "Next");
    assert.match(await w.js("document.title"), /press:true/);
    assert.ok((await w.picture()).picture.length > 1000);
    assert.equal(user.isFocused(), true);
    await w.browser.show(true);
    await until("the window", () => w.window().isVisible());
    assert.equal(user.isFocused(), true);
    user.focus();
    await w.act("click", "Next");
    w.window().minimize();
    await w.act("click", "Next");
    assert.equal((await w.js("document.title")).match(/press:true/g).length, 3);
    assert.ok((await w.picture()).picture.length > 1000);
    assert.deepEqual(w.told.UserTookOver, []); // Isaac's own clicks are nobody's
    user.destroy();
  },

  async "WEB-1 frames of other sites and closed shadow roots are read and used"(
    make,
  ) {
    const w = make();
    await w.go("https://news.test/frames");
    const all = await until("the frames", async () => {
      const { controls } = await w.read();
      return controls.some((c) => c.name === "Inside widget.test") && controls;
    });
    const by = (name) => all.find((c) => c.name === name);
    assert.equal(by("Search widget.test").elsewhere, true);
    assert.equal(by("Search news.test").elsewhere, undefined);
    assert.equal(by("Outer").elsewhere, undefined);
    await w.act("click", "Inside widget.test");
    await w.control("pressed");
    assert.equal((await w.act("click", "Inside news.test")).status, "done");
    await w.act("fill", "Search widget.test", { text: "in the frame" });
    const { ref } = await w.control("Search widget.test");
    assert.equal((await w.browser.text(ref)).text, "in the frame");
    // Only one place has the cursor, also with several pages in one.
    const cursor = async () =>
      (await w.read()).controls
        .filter((c) => c.state?.focused)
        .map((c) => c.name);
    assert.deepEqual(await cursor(), ["Search widget.test"]);
    await w.act("fill", "Outer box", { text: "outside" });
    assert.deepEqual(await cursor(), ["Outer box"]);
    assert.equal((await w.browser.text(ref)).text, "in the frame");

    // A button inside a link leads where the link does.
    const cards = all.filter((c) => c.name === "Card button");
    assert.deepEqual(
      cards.map((c) => [c.role, c.link]),
      [
        ["link", "https://news.test/second"],
        ["button", "https://news.test/second"],
      ],
    );

    await w.go("https://news.test/shadow");
    await w.act("click", "Hidden deep");
    assert.equal(await w.js("document.title"), "deep");
  },
};
