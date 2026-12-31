// What a person does with Isaac on Linux, one after the other. What happened is
// asked from the web page and from files, never from Isaac.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { nativeImage } = require("electron");
const { missing } = require("../../../app/isaac/platform");
const { act } = require("../app/walks");
const { browser } = require("./screen-people");

const NOTE = "/tmp/note.txt";
const LONG = "A long note that goes on and on. ".repeat(40);

/** The number that the AI is shown for the control with this name or role. */
function refOf(text, name) {
  const found = text.match(new RegExp(`n (\\d+) (?:[a-z ]+, \\W+)?${name}`));
  return found && Number(found[1]);
}
/**
 * The AI answers with these steps, one a round. Each may look at what it was
 * shown. A step with `isDone` is done again until it has worked, as a real AI
 * does when it hears “Look again”, for example while a page is loading. If what
 * it needs isn't there yet, it waits.
 */
const answers = (net, ...steps) => {
  net.isWaiting = false;
  let last = null;
  net.answer = async (seen) => {
    const isAgain = last?.isDone && !last.isDone();
    if (!isAgain) last = steps.length > 1 ? steps.shift() : steps[0];
    const { on, wait, isDone, ...rest } = last;
    net.isWaiting = !!wait;
    await wait;
    const ref = on && refOf(seen, on);
    if (on && !ref && isDone) return act({ action: "wait" });
    assert.ok(!on || ref, `The AI isn’t shown “${on}”`);
    return act({ ...rest, ...(on && { ref }) });
  };
};
const done = (text) => ({ action: "done", text });

/** How bright the picture for the AI is in the middle of this place, 0 to 255. */
function lightAt(all, window, c) {
  const { data } = JSON.parse(all).messages.at(-1).content[0].source;
  const picture = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
  const scale = picture.getSize().width / window.w;
  const px = (n) => Math.round(n * scale);
  const bytes = picture
    .crop({
      x: px(c.x + 6 - window.x),
      y: px(c.y + 6 - window.y),
      width: px(c.w - 12),
      height: px(c.h - 12),
    })
    .toBitmap();
  return bytes.reduce((sum, n) => sum + n, 0) / bytes.length;
}
const browsers = ["chromium", "firefox"];
/** Reads until this control is there. A browser needs a moment for its page. */
async function readUntil({ computer, until }, name) {
  let seen;
  await until(name, async () => {
    seen = await computer
      .read(undefined, { max: 1000, budgetMs: 2000 })
      .catch(() => null);
    return seen?.controls.some((c) => c.name === name);
  });
  return seen;
}

const walks = {
  async "PLT-2 PLT-3 CMD-10 the setup says what is missing here"(world) {
    const { isaac, page, until, keep, hasKeyboard } = world;
    assert.deepEqual(
      missing(world.computer),
      [],
      "the whole list of functions",
    );
    const setup = page("setup.html");
    await setup.opens();
    await setup.press("Anthropic");
    await setup.js(`document.querySelector("#key").value = "sk-ant-pretend"`);
    await setup.press("Connect");
    await until("the key", async () =>
      (await isaac.brains.connections()).some((c) => c.ready),
    );
    await setup.press("Continue");
    await setup.sees("How Isaac hears you");
    await setup.press("Continue");
    await setup.sees("What is different on Linux");
    await setup.sees("Isaac needs whisper-server to hear you");
    await setup.sees("Isaac needs pactl");
    await setup.sees("Recordings of what you do");
    await keep("setup");
    await setup.press("Continue");
    await setup.press("Start");
    await setup.closes();
    await until("the bar with the keyboard", hasKeyboard);
    await isaac.personal.set("whenOpened", "type");
  },

  async "ACT-1 PLT-2 it opens a browser and presses a button"(world) {
    const { ask, bar, net, shop } = world;
    answers(
      net,
      { action: "open_app", input: { app: "Chromium" } },
      { action: "press", on: "First", isDone: () => shop.pressed.length },
      done("It is pressed."),
    );
    await ask("Open the shop and press the first button");
    await bar.sees("It is pressed.");
    assert.deepEqual(shop.pressed, ["First"]);
  },

  async "TSK-4 PLT-2 a correction reaches the AI before the next step"(world) {
    const { ask, bar, net, page, shop, until, task } = world;
    shop.pressed = [];
    const next = Promise.withResolvers();
    answers(
      net,
      { action: "press", on: "First" },
      { wait: next.promise, action: "press", on: "Second" },
    );
    await ask("Press these two buttons");
    await until("the first step", () => shop.pressed.length === 1);
    // Only now, or that question could get the answer that is meant for the next.
    await until("the next question", () => net.isWaiting);
    answers(net, done("Only the first one, as you said."));
    await ask("only the first one");
    await until("the correction", () => task().corrections.length === 1);
    next.resolve();
    await page("pill.html").sees("Only the first one, as you said.");
    assert.deepEqual(shop.pressed, ["First"]);
    assert.deepEqual(task().corrections, ["only the first one"]);
  },

  async "CTL-1 PLT-2 a click on Pause holds the next step, and a click on it goes on"(
    world,
  ) {
    const { ask, bar, clickIn, keep, net, pause, shop, until, task } = world;
    shop.pressed = [];
    const next = Promise.withResolvers();
    answers(
      net,
      { action: "press", on: "First" },
      { wait: next.promise, action: "press", on: "Second" },
      done("Both are pressed."),
    );
    await ask("Press both buttons");
    await until("the first step", () => shop.pressed.length === 1);
    await keep("pause");
    await clickIn("pill.html", '[data-tool="pause"]');
    await until("the pause", () => task().state === "paused");
    next.resolve();
    await pause(700);
    assert.deepEqual(shop.pressed, ["First"]);
    await clickIn("pill.html", '[data-tool="pause"]');
    await bar.sees("Both are pressed.");
    assert.deepEqual(shop.pressed, ["First", "Second"]);
  },

  async "ACT-1 PLT-2 it fills a box of a web page"(world) {
    const { ask, bar, net, shop } = world;
    answers(
      net,
      { action: "fill", on: "Your name", text: "Zoë Müller 😀" },
      done("Your name is in."),
    );
    await ask("Put my name in");
    await bar.sees("Your name is in.");
    assert.equal(shop.name, "Zoë Müller 😀");
  },

  async "EYE-3 PLT-2 a password box is black in the picture for the AI"(world) {
    const { ask, bar, computer, net } = world;
    answers(net, done("I see the shop."));
    await ask("What is this page?");
    await bar.sees("I see the shop.");
    const { all, text } = net.calls.at(-1);
    assert.match(text, /password box/);
    assert.doesNotMatch(all, /hunter2/);
    const { controls, window } = await computer.read();
    const light = (name) =>
      lightAt(
        all,
        window,
        controls.find((c) => c.name === name),
      );
    assert.equal(
      controls.find((c) => c.name === "Password").role,
      "password box",
    );
    assert.ok(light("Password") < 80); // black, but not see-through
    assert.ok(light("Your name") > 200);
  },

  async "EYE-3 PLT-2 a password box at the end of a long page is black too"(
    world,
  ) {
    const { ask, bar, net, starts, until, task } = world;
    for (const kind of browsers) {
      const running = await starts(...browser(kind, "/long"));
      const seen = await readUntil(world, "Password");
      const box = seen.controls.find((c) => c.name === "Password");
      assert.equal(box.role, "password box", kind);
      answers(net, done(`I see ${kind}.`));
      const before = net.calls.length;
      await ask("What is this page?");
      await bar.sees(`I see ${kind}.`);
      await until("the end", () => task().state === "done");
      for (const { all } of net.calls.slice(before))
        if (/"type":"image"/.test(all))
          assert.ok(lightAt(all, seen.window, box) < 80, kind);
      running.kill();
    }
  },

  async "ACT-1 PLT-2 no letter reaches a password box that takes the cursor"(
    world,
  ) {
    const { computer, pause, shop, starts } = world;
    for (const kind of browsers) {
      const running = await starts(...browser(kind, "/moves"));
      const { app, controls } = await readUntil(world, "User name");
      const { ref } = controls.find((c) => c.name === "User name");
      await computer.pointer({ kind: "click", ref });
      const typing = await computer.type("abcdefghijklmnop", { app: app.pid });
      assert.deepEqual([typing.status, typing.code], ["unsure", "password"]);
      await pause(300);
      assert.deepEqual([shop.typed, shop.caught], ["abc", ""], kind);
      running.kill();
    }
  },

  async "ACT-1 PLT-2 a box that marks a suggestion gets the whole text"(world) {
    const { computer, shop, starts } = world;
    for (const kind of browsers) {
      const running = await starts(...browser(kind, "/suggests"));
      const { app, controls } = await readUntil(world, "City");
      const { ref } = controls.find((c) => c.name === "City");
      await computer.pointer({ kind: "click", ref });
      const typing = await computer.type("abcdefghijklmnop", { app: app.pid });
      assert.deepEqual([kind, typing.status], [kind, "done"], typing.message);
      assert.equal(shop.city, "abcdefghijklmnop", kind);
      running.kill();
    }
  },

  async "ACT-1 PLT-2 a text that ends in a suggestion isn't called done"(
    world,
  ) {
    const { computer, shop, starts } = world;
    for (const kind of browsers) {
      const running = await starts(...browser(kind, "/leaves"));
      const { app, controls } = await readUntil(world, "Town");
      const { ref } = controls.find((c) => c.name === "Town");
      await computer.pointer({ kind: "click", ref });
      const typing = await computer.type("abcdefghijklmnop", { app: app.pid });
      assert.deepEqual([kind, typing.status], [kind, "unsure"]);
      assert.equal(shop.town, "abc", kind);
      running.kill();
    }
  },

  async "CTL-1 CTL-2 PLT-2 Stop in the middle of typing ends it after a letter"(
    world,
  ) {
    const { ask, clickIn, net, pause, shop, until, task } = world;
    answers(net, { action: "fill", on: "Note", text: LONG });
    await ask("Write a long note");
    await until("some letters", () => shop.note.length > 20);
    await clickIn("pause.html", "#side");
    await until("the stop", () => task().state === "stopped");
    const { note } = shop;
    assert.ok(note.length < LONG.length && LONG.startsWith(note), note);
    await pause(500);
    assert.equal(shop.note, note);
  },

  async "SET-5 PLT-2 keys reach a question, read it and say no, and none allows it"(
    world,
  ) {
    const { ask, hasKeyboard, keep, net, page, pause } = world;
    const { shop, until, task, x } = world;
    const question = page("question.html");
    shop.pressed = [];
    answers(
      net,
      { action: "press", on: "First" },
      { action: "press", on: "Send message", effect: "send" },
      done("I didn’t send it."),
    );
    await ask("Press the first button and then the one at the end");
    await question.opens();
    const isOn = (id) =>
      question.js(
        `document.hasFocus() && document.activeElement.id === "${id}"`,
      );
    assert.deepEqual(shop.pressed.splice(0), ["First"]);
    // Keys go to the app in front, to the button that was used last there.
    for (const key of ["Return", "space"]) await x("key", key);
    await until("the keys", () => shop.pressed.length === 2);
    assert.deepEqual(shop.pressed.splice(0), ["First", "First"]);
    assert.equal(await isOn("facts"), false);
    await x("key", "ctrl+alt+i");
    await until("the bar with the keyboard", hasKeyboard);
    await x("key", "F6");
    await until("the keyboard at the question", async () =>
      (await question.isThere()) ? isOn("facts") : false,
    );
    await pause(600); // now Allow can be pressed
    await keep("question-by-keyboard");
    for (const key of ["Return", "space"]) await x("key", key);
    await question.js(`document.getElementById("yes").focus()`);
    for (const key of ["Return", "space", "ctrl+Return"]) await x("key", key);
    await pause(200);
    assert.ok(await isOn("yes"), "it is still open");
    await x("key", "shift+Tab");
    await until("Don’t allow", () => isOn("no"));
    await x("key", "Return");
    await question.closes();
    await until("the task to rest", () => task().state !== "running");
    assert.deepEqual(shop.pressed, []);
  },

  async "SAF-1 PLT-2 a question is answered by a real click"(world) {
    const { ask, bar, clickIn, keep, net, page, shop, until, task } = world;
    const question = page("question.html");
    shop.pressed = [];
    const send = () =>
      answers(
        net,
        { action: "press", on: "Send message", effect: "send" },
        done("It is sent."),
      );
    send();
    await ask("Press the button at the end");
    await question.opens();
    await question.sees("Send message");
    await keep("question");
    await clickIn("question.html", "#no");
    await question.closes();
    await until("the task to rest", () => task().state !== "running");
    assert.deepEqual(shop.pressed, []);
    send();
    await ask("Press the button at the end after all");
    await question.opens();
    await clickIn("question.html", "#yes");
    await bar.sees("It is sent.");
    assert.deepEqual(shop.pressed, ["Send message"]);
  },

  async "ACT-1 PLT-2 it writes into a GTK app and saves with its menu"(world) {
    const { ask, bar, net, starts, until } = world;
    writeFileSync(NOTE, "old words\n");
    const editor = await starts("mousepad", ["--disable-server", NOTE]);
    answers(
      net,
      { action: "fill", on: "text box", text: "Milk, bread and 2 €" },
      { action: "choose_menu", input: { path: ["File", "Save"] } },
      done("The note is saved."),
    );
    await ask("Write my list into the note and save it");
    await bar.sees("The note is saved.");
    await until("the file", () => /Milk/.test(readFileSync(NOTE, "utf8")));
    assert.equal(readFileSync(NOTE, "utf8").trim(), "Milk, bread and 2 €");
    editor.kill();
  },

  async "EYE-5 PLT-2 an app that says nothing is asked about, and not shown"(
    world,
  ) {
    const { ask, clickIn, net, page, starts, until, task } = world;
    const quiet = { NO_AT_BRIDGE: "1", GTK_MODULES: "" };
    const editor = await starts("mousepad", ["--disable-server"], quiet);
    answers(net, done("I can’t see it."));
    const before = net.calls.length;
    await ask("What does this window say?");
    const question = page("question.html");
    await question.opens();
    await question.sees("Share pictures of it?");
    assert.equal(net.calls.length, before);
    await clickIn("question.html", "#no");
    await question.closes();
    await until("the answer", () => task().state !== "running");
    for (const { all } of net.calls.slice(before))
      assert.doesNotMatch(all, /"type":"image"/);
    editor.kill();
  },
};

module.exports = { walks };
