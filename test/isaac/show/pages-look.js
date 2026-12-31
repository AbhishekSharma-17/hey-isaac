// Checks of the looks, the keyboard, the screen reader and Quiet. pages.js runs them.
const assert = require("node:assert/strict");
const { place, steps, task } = require("./fakes");
const {
  LONG,
  openBar,
  press,
  reduceMotion,
  run,
  say,
  tell,
  until,
  valueOf,
} = require("./page-tools");

module.exports = {
  async "SET-4 the three themes and the two modes look different and change at once"(
    stage,
  ) {
    const { nativeTheme } = require("electron");
    const settings = { theme: "graphite", mode: "light" };
    const s = stage({ settings });
    const bar = await openBar(s);
    const look = () =>
      run(
        bar,
        `(() => { const c = getComputedStyle(document.getElementById("pill")); return [c.getPropertyValue("--color-accent"), c.color].join(); })()`,
      );
    const seen = new Set();
    for (const mode of ["light", "dark"])
      for (const theme of ["graphite", "blue", "ember"]) {
        Object.assign(settings, { mode, theme });
        s.personal.tell("change", "mode", mode);
        s.personal.tell("change", "theme", theme);
        assert.equal(nativeTheme.themeSource, mode);
        await until(async () => !seen.has(await look()));
        seen.add(await look());
      }
    assert.equal(seen.size, 6);
  },

  async "SET-4 ready, listening, thinking, working, paused, asking and error each look different"(
    stage,
  ) {
    const { wait } = require("./stage");
    const s = stage();
    const seen = new Set();
    const looks = "ready listening thinking working paused asking error";
    const bar = await openBar(s);
    await reduceMotion(bar);
    for (const look of looks.split(" ")) {
      say(s, look);
      await until(() =>
        run(bar, `document.getElementById("pill").dataset.look === "${look}"`),
      );
      await wait(250);
      const at = await run(
        bar,
        `(() => { const { x, y, width, height } = document.getElementById("i").getBoundingClientRect(); return { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height) }; })()`,
      );
      seen.add((await bar.contents.capturePage(at)).toDataURL());
    }
    assert.equal(seen.size, 7);
  },

  async "SET-5 every control has a name for the screen reader and is reached with Tab"(
    stage,
  ) {
    const s = stage();
    tell(s, "a", LONG);
    tell(s, "c", "Short.");
    s.tasks.tell("change", [
      task({ state: "paused", steps: steps(["1", "done"], ["2", "doing"]) }),
    ]);
    s.show.choose({ text: "x", choices: ["save", "ignore"] }, () => {});
    say(s, "paused", "Paused.");
    const bar = await openBar(s);
    const card = await until(() => s.last("card"));
    await until(() => card.win.isVisible());
    for (const o of [bar, card]) {
      const { debugger: cdp } = o.contents;
      cdp.attach();
      const { nodes } = await cdp.sendCommand("Accessibility.getFullAXTree");
      cdp.detach();
      const roles = ["button", "textbox", "link", "switch"];
      const controls = nodes.filter(
        (n) => !n.ignored && roles.includes(n.role?.value),
      );
      assert.ok(controls.length >= 3);
      for (const n of controls) assert.ok(n.name?.value, JSON.stringify(n));
      o.contents.focus();
      press(o, "Tab"); // out of the text box, which a button opens again
      await require("./stage").wait(100);
      const [shown, stops] = await run(
        o,
        `(() => { const all = [...document.querySelectorAll("button")].filter((n) => n.checkVisibility() && !n.disabled); return [all.length, all.filter((n) => n.tabIndex >= 0).length]; })()`,
      );
      assert.ok(shown >= 3);
      assert.equal(stops, shown);
      const seen = new Set();
      for (let i = 0; i < shown + 4; i++) {
        press(o, "Tab");
        await require("./stage").wait(30);
        const [name, ring] = await run(
          o,
          `(() => { const n = document.activeElement; const c = getComputedStyle(n); return [n.id + "|" + n.ariaLabel + "|" + n.textContent.slice(0, 20), n === document.body || n.matches("textarea") || c.outlineStyle !== "none" || c.boxShadow !== "none"]; })()`,
        );
        seen.add(name);
        assert.ok(ring, `no focus ring: ${name}`);
      }
      assert.ok(seen.size >= shown, [...seen].join(" / "));
    }
  },

  async "ASK-6 the × takes one thing off the list, by mouse and by keyboard"(
    stage,
  ) {
    const s = stage({ answers: { tasks: { edit: { ok: true }, stop: true } } });
    const long = "Open the chat with Priya and her very long name ".repeat(3);
    const all = steps(
      ["Find it", "done"],
      [long, "doing"],
      ["Send it", "todo"],
    );
    const list = (steps, ...more) =>
      s.tasks.tell("change", [task({ steps }), ...more]);
    const waits = task({ id: "t2", request: long, state: "queued" });
    list(all, waits);
    say(s, "working", "Opening Mail");
    const bar = await openBar(s);
    await until(() => run(bar, `!!document.querySelector(".count")`));
    await run(bar, `document.querySelector(".count").click()`);
    const card = await until(() => s.last("card"));
    await until(() => card.win.isVisible());
    const names = () =>
      run(
        card,
        `[...document.querySelectorAll(".off")].map((n) => n.ariaLabel)`,
      );
    await until(async () => (await names()).length === 3);
    assert.ok((await names())[1] === "Remove: Send it");
    // Beside the words, never on them, and inside the card.
    const isFree = `[...document.querySelectorAll(".off")].every((n) => { const [a, b, c] = [n, n.parentNode.querySelector("span[dir]"), document.getElementById("card")].map((x) => x.getBoundingClientRect()); return a.left >= b.right && a.right <= c.right && a.width >= 20 && n.checkVisibility(); })`;
    assert.equal(await run(card, isFree), true);
    await run(
      card,
      `window.told = []; document.addEventListener("click", () => told.push("click"))`,
    );
    const at = await run(
      card,
      `(({ x, y, width, height }) => ({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) }))(document.querySelectorAll(".off")[1].getBoundingClientRect())`,
    );
    for (const type of ["mouseDown", "mouseUp"])
      card.contents.sendInputEvent({
        type,
        ...at,
        button: "left",
        clickCount: 1,
      });
    const told = () =>
      s.tasks.calls.filter(([f]) => ["edit", "stop"].includes(f));
    await until(() => told().length === 1);
    assert.deepEqual(told()[0], ["edit", "task-1", { remove: "s2" }]);
    assert.deepEqual(await run(card, `told`), [], "not the click of the card");
    // The keyboard goes on to the next one that is left.
    await run(card, `document.querySelector(".off").focus()`);
    list([all[0], { ...all[2], status: "doing" }], waits);
    await until(async () => (await names()).length === 2);
    assert.equal(
      await run(card, `document.activeElement.ariaLabel`),
      "Remove: Send it",
    );
    await run(card, `document.querySelector("#queue .off").focus()`);
    press(card, "Enter");
    await until(() => told().length === 2);
    assert.deepEqual(told()[1], ["stop", "button", "t2"]);
    list([all[0], { ...all[2], status: "doing" }]);
    await until(async () => (await names()).length === 1);
    // Without a checklist the task itself has one, and it stops the task.
    list([]);
    const own = "Remove: Send the June report to Priya";
    await until(async () => (await names()).join() === own);
    await run(card, `document.querySelector("#steps .off").click()`);
    await until(() => told().length === 3);
    assert.deepEqual(told()[2], ["stop", "button", "task-1"]);
  },

  async "SET-5 F6 goes to the answer and back, and Esc closes it"(stage) {
    const s = stage();
    tell(s, "a", LONG);
    const card = await until(() => s.last("card"));
    await until(() => card.win.isVisible());
    const bar = await openBar(s);
    press(bar, "F6");
    await until(() => run(card, `document.activeElement.id === "body"`));
    press(card, "F6");
    await until(() => run(bar, `document.activeElement.id === "text"`));
    press(card, "Escape");
    await until(() => card.contents.isDestroyed());
  },

  async "SET-5 nothing moves if the system asks for less motion"(stage) {
    const s = stage();
    tell(s, "a", LONG);
    s.show.mark(
      "a",
      { tool: "arrow", ref: 1, label: "Hi" },
      place(99, 99, 9, 9),
    );
    const points = [1, 2, 3].map((x) => ({ x, y: x * x }));
    s.show.mark("a", { tool: "freehand", points }, place(99, 199, 90, 90));
    say(s, "working", "Opening Mail");
    await until(() => s.opened.length === 3);
    for (const o of s.opened) {
      await reduceMotion(o);
      await require("./stage").wait(100);
      const moving = await run(
        o,
        `document.getAnimations().filter((a) => a.playState === "running" && a.effect.getComputedTiming().duration > 10 && a.effect.getKeyframes().some((k) => k.transform || k.translate || k.scale || k.strokeDashoffset)).map((a) => a.animationName ?? a.transitionProperty)`,
      );
      assert.deepEqual(moving, [], o.kind);
    }
  },

  async "SET-7 nothing of Show is on the screen while it is quiet"(stage) {
    const s = stage();
    tell(s, "a", LONG);
    s.show.mark("a", { tool: "box", ref: 1 }, place(99, 99, 9, 9));
    say(s, "working", "Opening Mail");
    await until(
      () => s.opened.length === 3 && s.opened.every((o) => o.win.isVisible()),
    );
    s.show.quiet(true);
    assert.ok(s.opened.every((o) => !o.win.isVisible()));
    s.show.append("a", "more");
    tell(s, "b", LONG);
    await require("./stage").wait(300);
    assert.ok(s.opened.every((o) => !o.win.isVisible()));
    s.show.quiet(false);
    await until(() => s.last("card").win.isVisible());
  },

  async "a page that crashed comes back with what it showed"(stage) {
    const s = stage();
    say(s, "working", "Opening Mail");
    const bar = await until(() => s.last("bar"));
    const isThere = () =>
      run(bar, `document.getElementById("now").textContent === "Opening Mail"`);
    await until(isThere);
    bar.contents.forcefullyCrashRenderer();
    await until(() => isThere().catch(() => false));
  },
  async "SET-5 a screen reader hears every answer of a card from its beginning"(
    stage,
  ) {
    const s = stage();
    tell(s, "a", LONG.repeat(2));
    const card = await until(() => s.last("card"));
    const heard = () =>
      run(card, `document.getElementById("spoken").innerText.trim()`);
    await until(async () => (await heard()).startsWith("This sentence"));
    await require("./stage").wait(5100); // until then the next one waits
    s.show.start("b");
    s.show.append("b", "Another one. " + LONG);
    s.show.end("b");
    await until(async () => (await heard()).startsWith("Another one."));
  },

  async "SET-7 a draft is off the screen while it is quiet and comes back"(
    stage,
  ) {
    const s = stage();
    const bar = await openBar(s);
    await bar.contents.insertText("Private");
    await until(async () => (await valueOf(bar)) === "Private");
    s.show.quiet(true);
    say(s, "asking", "Which one?");
    await until(() => bar.win.isVisible());
    assert.equal(await valueOf(bar), "");
    say(s, "ready");
    s.show.quiet(false);
    await until(async () => (await valueOf(bar)) === "Private");
    await until(() => bar.win.isVisible());
  },
};
