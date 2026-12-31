// Checks of the text box, the card and the marks. pages.js runs them.
const assert = require("node:assert/strict");
const { place, steps, task } = require("./fakes");
const {
  LONG,
  offers,
  openBar,
  press,
  run,
  say,
  tell,
  until,
  valueOf,
} = require("./page-tools");

module.exports = {
  async "ASK-3 Shift+Enter makes a new line, the box grows with it, and Enter sends it all"(
    stage,
  ) {
    const s = stage();
    const bar = await openBar(s);
    const low = bar.win.bounds().height;
    await bar.contents.insertText("one");
    press(bar, "Enter", ["shift"]);
    await until(async () => (await valueOf(bar)) === "one\n");
    await bar.contents.insertText("two");
    await until(async () => (await valueOf(bar)) === "one\ntwo");
    await until(() => bar.win.bounds().height > low);
    assert.equal(offers(s).length, 0);
    press(bar, "Enter");
    await until(() => offers(s).length === 1);
    assert.equal(offers(s)[0][1].text, "one\ntwo");
    await until(async () => (await valueOf(bar)) === "");
    await until(() => bar.win.bounds().height === low);
  },

  async "ASK-3 a pasted text of 20,000 characters is taken whole, one more is refused and nothing is cut"(
    stage,
  ) {
    const { clipboard } = require("electron");
    const s = stage();
    const bar = await openBar(s);
    await bar.contents.insertText("Mine");
    clipboard.writeText("x".repeat(19_997));
    bar.contents.paste();
    await until(() => run(bar, `!document.getElementById("trouble").hidden`));
    const words = await run(
      bar,
      `document.getElementById("trouble").innerText`,
    );
    assert.match(words, /20,001.*20,000.*Nothing was sent or cut/s);
    assert.equal(await valueOf(bar), "Mine");
    clipboard.writeText("x".repeat(19_996));
    bar.contents.paste();
    await until(async () => (await valueOf(bar)).length === 20_000);
    assert.ok(bar.win.bounds().height < 420, "a long text scrolls in its box");
    press(bar, "Enter");
    await until(() => offers(s).length === 1);
    assert.equal(offers(s)[0][1].text.length, 20_000);
    assert.equal(offers(s)[0][1].pasted, true);
    await until(async () => (await valueOf(bar)) === "");
    await bar.contents.insertText("typed");
    press(bar, "Enter");
    await until(() => offers(s).length === 2);
    assert.equal(offers(s)[1][1].pasted, false);
  },

  async "SHW-1 no window can make a sound"(stage) {
    const s = stage();
    tell(s, "a", LONG);
    s.show.mark("a", { tool: "point", ref: 1 }, place(9, 9, 9, 9));
    say(s, "listening");
    await until(() => s.opened.length === 3);
    for (const { contents } of s.opened) assert.ok(contents.isAudioMuted());
  },

  async "SHW-2 text from a model or a page is shown as text and never becomes a page"(
    stage,
  ) {
    const evil = `<img src=x onerror="document.title='bad'"><b>hi</b> [a](javascript:1)`;
    const s = stage();
    tell(s, "a", evil);
    tell(s, "b", evil + LONG);
    s.tasks.tell("change", [
      task({ request: evil, steps: steps([evil, "doing"], ["Two", "todo"]) }),
    ]);
    s.show.mark("a", { tool: "point", ref: 1, label: evil }, place(9, 9, 9, 9));
    s.show.choose({ text: evil, choices: ["save"] }, () => {});
    say(s, "asking", evil);
    await until(() => s.opened.length === 3);
    for (const o of s.opened) {
      await until(() =>
        run(o, `document.body.innerText.includes("<img src=x")`),
      );
      const found = await run(
        o,
        `[document.querySelectorAll("img, a, iframe").length, document.title]`,
      );
      assert.equal(found[0], 0);
      assert.notEqual(found[1], "bad");
    }
  },

  async "SHW-2 the card is as high as its text, scrolls when it is too long, and its buttons work"(
    stage,
  ) {
    const { clipboard } = require("electron");
    const s = stage();
    tell(s, "a", "**All** " + LONG);
    const card = await until(() => s.last("card"));
    await until(() => card.win.isVisible());
    const button = (name) => `document.querySelector('[aria-label="${name}"]')`;
    await run(card, `${button("Copy")}.click()`);
    const wanted = ("All " + LONG).trim();
    await until(async () => (await clipboard.readText()) === wanted);
    await run(card, `${button("Pin")}.click()`);
    await until(() =>
      run(card, `${button("Pin")}.getAttribute("aria-pressed") === "true"`),
    );
    const low = card.win.bounds().height;
    s.show.start("b");
    s.show.append("b", LONG.repeat(12));
    await until(() => s.last("card") !== card);
    const next = s.last("card");
    await until(() => next.win.bounds().height > low);
    assert.ok(next.win.bounds().height <= 420);
    await until(() =>
      run(
        next,
        `const b = document.getElementById("body"); b.scrollHeight > b.clientHeight`,
      ),
    );
    await run(next, `setTimeout(() => ${button("Close")}.click())`);
    await until(() => next.contents.isDestroyed());
    assert.ok(card.win.isVisible());
  },

  async "SHW-3 text that arrives keeps what you selected"(stage) {
    const s = stage();
    s.show.start("a");
    s.show.append("a", LONG + "\n\nSecond");
    const card = await until(() => s.last("card"));
    await until(() =>
      run(card, `document.querySelectorAll("#answer p").length === 2`),
    );
    await run(
      card,
      `getSelection().selectAllChildren(document.querySelector("#answer p"))`,
    );
    s.show.append("a", " paragraph.\n\nThird.");
    await until(() =>
      run(card, `document.querySelectorAll("#answer p").length === 3`),
    );
    assert.equal(
      await run(card, `getSelection().toString().trim()`),
      LONG.trim(),
    );
  },

  async "SHW-4 a mark is drawn exactly around its thing on both displays"(
    stage,
  ) {
    const { screen } = require("electron");
    const s = stage();
    s.show.start("a");
    const displays = screen.getAllDisplays();
    assert.equal(displays.length, 2);
    assert.notEqual(displays[0].scaleFactor, displays[1].scaleFactor);
    for (const { bounds, scaleFactor } of displays) {
      const at = place(bounds.x + 200, bounds.y + 150, 81, 33);
      s.show.mark("a", { tool: "box", ref: 1 }, at);
      const layer = await until(() =>
        s.opened.find(
          (o) => o.kind === "marks" && o.win.bounds().y === bounds.y,
        ),
      );
      const drawn = await until(() =>
        run(
          layer,
          `(() => { const r = document.querySelector("rect.ink")?.getBoundingClientRect(); return r && [r.x, r.y, r.width, r.height, devicePixelRatio]; })()`,
        ),
      );
      assert.deepEqual(drawn, [195, 145, 91, 43, scaleFactor]);
      const real = layer.win.bounds();
      assert.deepEqual(
        [real.width, real.height],
        [bounds.width, bounds.height],
      );
    }
  },

  async "SHW-11 a sketch is drawn at its place on both displays, like every other mark and within half a second"(
    stage,
  ) {
    const { screen } = require("electron");
    const s = stage();
    s.show.start("a");
    for (const { bounds } of screen.getAllDisplays()) {
      const at = place(bounds.x + 200, bounds.y + 150, 300, 90);
      const points = [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 20, y: 0 },
      ];
      s.show.mark("a", { tool: "freehand", points }, at);
      s.show.mark("a", { tool: "underline", ref: 1 }, at);
      const layer = await until(() =>
        s.opened.find(
          (o) => o.kind === "marks" && o.win.bounds().y === bounds.y,
        ),
      );
      const [box, sketch, other, times] = await until(() =>
        run(
          layer,
          `(() => { const [a, b] = [".freehand", ".underline"].map((m) => document.querySelector(m + " path.ink")); if (!a || !b) return; const r = a.getBoundingClientRect(); const look = (p) => { const c = getComputedStyle(p); return [c.stroke, c.strokeWidth, c.fill].join(); }; return [[r.x, r.y, r.width, r.height], look(a), look(b), a.getAnimations().map((m) => m.effect.getComputedTiming().endTime)]; })()`,
        ),
      );
      assert.deepEqual(box, [200, 150, 300, 90]);
      assert.equal(sketch, other);
      assert.ok(times.length === 1 && times[0] <= 500, `${times}`);
    }
  },

  async "SHW-4 a zoom in another page of the app doesn't shift the marks"(
    stage,
  ) {
    const s = stage();
    tell(s, "a", LONG);
    const card = await until(() => s.last("card"));
    await until(() => card.win.isVisible());
    card.contents.setZoomFactor(1.5);
    s.show.mark("a", { tool: "box", ref: 1 }, place(200, 150, 81, 33));
    const layer = await until(() => s.last("marks"));
    await until(() => run(layer, `!!document.querySelector("rect.ink")`));
    const x = await run(
      layer,
      `document.querySelector("rect.ink").getBoundingClientRect().x`,
    );
    assert.equal(x * layer.contents.getZoomFactor(), 195);
  },

  async "SHW-8 the marks ignore the mouse, can't get the keyboard and have nothing to press"(
    stage,
  ) {
    const { BrowserWindow } = require("electron");
    const calls = [];
    const real = BrowserWindow.prototype.setIgnoreMouseEvents;
    BrowserWindow.prototype.setIgnoreMouseEvents = function (...args) {
      calls.push([this.id, ...args]);
      return real.apply(this, args);
    };
    const s = stage();
    s.show.start("a");
    s.show.mark(
      "a",
      { tool: "box", ref: 1, label: "Hi" },
      place(20, 20, 20, 20),
    );
    BrowserWindow.prototype.setIgnoreMouseEvents = real;
    const layer = await until(() => s.last("marks"));
    const win = BrowserWindow.fromWebContents(layer.contents);
    assert.deepEqual(calls, [[win.id, true]]);
    assert.equal(win.isFocusable(), false);
    await until(() => run(layer, `!!document.querySelector(".words")`));
    const active = `document.querySelectorAll("button, a, input, [tabindex], [onclick]").length`;
    assert.equal(await run(layer, active), 0);
  },

  async "SHW-8 a page can't tell the app a name that its window doesn't know"(
    stage,
  ) {
    const s = stage();
    tell(s, "a", LONG);
    const card = await until(() => s.last("card"));
    await until(() => card.win.isVisible());
    await run(
      card,
      `app.tell("typed", { text: "delete it" }); app.tell("stop")`,
    );
    await require("./stage").wait(100);
    assert.ok(!s.tasks.calls.some(([name]) => name !== "on"));
  },

  async "SHW-7 a closed answer takes its marks off the screen"(stage) {
    const s = stage();
    tell(s, "a", LONG);
    s.show.mark("a", { tool: "box", ref: 1 }, place(20, 20, 20, 20));
    const layer = await until(() => s.last("marks"));
    await until(() => run(layer, `!!document.querySelector(".mark")`));
    const card = s.last("card");
    await run(
      card,
      `setTimeout(() => document.querySelector('[aria-label="Close"]').click())`,
    );
    await until(() => !layer.win.isVisible());
    await until(() => run(layer, `!document.querySelector(".mark")`));
  },

  async "SHW-4 a mark that is already there moves when its window was moved"(
    stage,
  ) {
    const { BrowserWindow } = require("electron");
    const s = stage();
    s.show.start("a");
    s.show.mark("a", { tool: "box", ref: 1 }, place(200, 150, 81, 33));
    const layer = await until(() => s.last("marks"));
    const y = () =>
      run(
        layer,
        `document.querySelector("rect.ink")?.getBoundingClientRect().y`,
      );
    await until(async () => (await y()) === 145);
    const { width, height } = layer.win.bounds();
    BrowserWindow.fromWebContents(layer.contents).setBounds({
      x: 0,
      y: 24,
      width,
      height,
    });
    await until(async () => (await y()) === 121);
  },
};
