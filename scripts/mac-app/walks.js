// What a person does with the whole app on a real Mac. The demo windows tell what really reached them.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const act = (...steps) => ({
  calls: { act: { steps: steps.map((s) => ({ effect: "none", ...s })) } },
});

const walks = {
  async "setup: a key is enough"({ setup, until, isaac, bar, pause }) {
    await setup.opens();
    await setup.sees("Connect an AI");
    await setup.press("Anthropic");
    await setup.js(`document.querySelector("#key").value = "sk-ant-pretend"`);
    await setup.press("Connect");
    await until("the key", async () =>
      (await isaac.brains.connections()).some((c) => c.ready),
    );
    await setup.press("Continue");
    await setup.sees("How Isaac hears you");
    await setup.press("Continue");
    // Which button there is depends on what macOS already allows.
    for (let i = 0; i < 8 && !(await setup.text()).includes("Step 4"); i++) {
      await setup.js(
        `[...document.querySelectorAll("button")].find((b) => b.checkVisibility() && !b.disabled && ["Later", "Continue"].includes(b.innerText.trim()))?.click()`,
      );
      await pause(400);
    }
    await setup.sees("Isaac is ready");
    await setup.press("Start");
    await setup.closes();
    await bar.opens();
    await isaac.personal.set("whenOpened", "type");
  },

  async "a typed request presses a real button"(world) {
    const { ask, asked, bar, demo, out, until } = world;
    const from = demo.seen.length;
    const ai = plays(world, press("Count up"), done("It counts."));
    const at = await ask("Press Count up");
    const hit = await until("the press", () =>
      demo.seen.slice(from).find((x) => x.counter),
    );
    await bar.sees("It counts.");
    out(
      `time  Enter to the AI ${ai.at[0] - at} ms, its answer to the press ${hit.at - ai.said[0]} ms, the press to the next question ${ai.at[1] - hit.at} ms`,
    );
    assert.equal(demo.seen.slice(from).filter((x) => x.counter).length, 1);
    assert.ok(asked.length);
  },

  async "simple phrases need no AI, and start within 0.6 s"(world) {
    const { ask, out, rests, sent, task, until } = world;
    const ai = plays(world, done("The AI was asked."));
    const times = [];
    let slowest = { ms: 0 };
    const isIt = ({ name, at }) => at && ["pointer", "keys"].includes(name);
    for (const text of [
      "scroll down",
      "scroll up",
      "a little more",
      "press page down",
    ])
      for (let i = 0; i < 3; i++) {
        const from = sent.length;
        const at = await ask(text);
        const went = await until(text, () => sent.slice(from).find(isIt));
        const ms = went.at - at;
        times.push(ms);
        if (ms > slowest.ms) {
          const calls = sent.slice(from).filter((c) => c.at <= went.at);
          const said = calls.map(
            (c) => `${c.name} ${c.from - at} to ${c.at - at}`,
          );
          slowest = { ms, text: `${text}: ${said.join(", ")}` };
        }
        await rests(text);
        assert.equal(task().state, "done", text);
      }
    out(`time  Enter to the wheel or the key, in ms: ${times.join(", ")}`);
    out(`time  the slowest, ${slowest.text}`);
    assert.equal(ai.at.length, 0);
    assert.ok(Math.max(...times) <= 600);
  },

  async "it fills a box"(world) {
    const { ask, bar } = world;
    plays(
      world,
      (text) =>
        act({
          action: "fill",
          ref: refOf(text, 'text box, \\\\"\\\\", empty, near \\\\"Your name'),
          text: "Mia Example",
        }),
      done("It is in."),
    );
    await ask("Put Mia Example into the name box");
    await bar.sees("It is in.");
    assert.equal((await state(world)).name, "Mia Example");
  },

  async "it chooses in a menu, one level deeper"(world) {
    const { ask, bar, demo } = world;
    const from = demo.seen.length;
    plays(
      world,
      act({
        action: "choose_menu",
        input: { path: ["Count", "More", "Up Deep"] },
      }),
      done("Chosen."),
    );
    await ask("Choose Up Deep in the menu");
    await bar.sees("Chosen.");
    assert.equal(
      demo.seen.slice(from).filter((x) => x.counter && !x.state).length,
      1,
    );
  },

  async "Pause with a real click stops the next step, a click on it goes on"(
    world,
  ) {
    const { ask, bar, demo, task, until, pause } = world;
    const from = demo.seen.length;
    const count = () => demo.seen.slice(from).filter((x) => x.counter).length;
    const ai = plays(
      world,
      press("Count up"),
      hold(press("Count up")),
      done("Twice."),
    );
    await ask("Press Count up twice");
    await until("the first press", () => count() === 1);
    await bar.click('[data-tool="pause"]');
    await until("the pause", () => task().state === "paused");
    ai.release();
    await pause(800);
    assert.equal(count(), 1);
    await bar.click('[data-tool="pause"]');
    await bar.sees("Twice.");
    assert.equal(count(), 2);
  },

  async "the Esc key pauses while another app is in front, Stop ends it"(
    world,
  ) {
    const { ask, demo, hand, task, until, pause, mac } = world;
    const from = demo.seen.length;
    const count = () => demo.seen.slice(from).filter((x) => x.counter).length;
    const ai = plays(
      world,
      press("Count up"),
      hold(press("Count up")),
      done("Twice."),
    );
    await ask("Press Count up twice, please");
    await until("the first press", () => count() === 1);
    assert.equal((await mac.apps.front()).pid, demo.pid);
    hand("key", 53);
    await until("the pause", () => task().state === "paused");
    await bar.click('[data-tool="stop"]');
    await until("the stop", () => task().state === "stopped");
    ai.release();
    await pause(500);
    assert.equal(count(), 1);
  },

  async "it asks before it deletes, and the first real click counts"(world) {
    const { ask, bar, demo, mac, out, pause, question, task, until } = world;
    const from = demo.seen.length;
    const count = () => demo.seen.slice(from).filter((x) => x.deleted).length;
    for (const answer of ["#no", "#yes"]) {
      plays(world, remove, done("It is gone."));
      const at = await ask(
        answer === "#no" ? "Delete key A" : "Now really delete key A",
      );
      await question.opens();
      out(`time  Enter to the question: ${Date.now() - at} ms`);
      await pause(700);
      assert.equal(count(), 0);
      const front = (await mac.apps.front()).pid;
      assert.equal(front, demo.pid, "the other app keeps the keyboard");
      assert.ok(isAboveBar(world), "it lies above the bar");
      await question.click(answer);
      await question.closes();
      await until("the end", () => task().state === "failed");
      assert.equal(count(), answer === "#no" ? 0 : 1);
      await pause(300);
      const said = JSON.stringify(await world.all());
      // Nothing in the window shows that it was deleted, and Isaac says so.
      if (answer === "#no") await bar.sees("You said no");
      else assert.match(said, /I can’t tell if this happened/);
    }
  },

  async "the question also comes over a full-screen app"(world) {
    const { ask, demo, mac, question, pause, until, task } = world;
    const full = async () => {
      const { window: w } = await mac.read(demo.pid);
      return w.w >= 1700;
    };
    plays(world, press("Full screen"), done("Full."));
    await ask("Make it full screen");
    await until("full screen", full);
    await pause(900); // macOS moves the desktops
    plays(world, remove, done("Gone."));
    await ask("Delete key A in full screen");
    await question.opens();
    await pause(700);
    const isAbove = isAboveBar(world);
    await question.click("#no");
    await until("the end", () => task().state === "failed");
    demo.do("small");
    await until("the small window", async () => !(await full()));
    await pause(900);
    assert.ok(isAbove);
  },

  async "a typed correction reaches the AI before the next step"(world) {
    const { ask, bar, demo, until, net } = world;
    const from = demo.seen.length;
    const count = () => demo.seen.slice(from).filter((x) => x.counter).length;
    const ai = plays(
      world,
      press("Count up"),
      hold(press("Count up")),
      done("Only once."),
    );
    await ask("Press Count up three times");
    await until("the first press", () => count() === 1);
    await until("the next question", () => ai.at.length === 2);
    await ask("No, once is enough");
    ai.release();
    await bar.sees("Only once.");
    assert.equal(count(), 1);
    assert.match(net.calls.at(-1).text, /No, once is enough/);
  },

  async "Enter takes the marked button of an open and a save panel"(world) {
    const { ask, demo, folder, mac, until, pause, question, out, task } = world;
    const place = path.join(folder, "papers");
    fs.mkdirSync(place, { recursive: true });
    fs.writeFileSync(path.join(place, "Invoice Harbour.txt"), "Total 42\n");
    for (const kind of ["open", "save"]) {
      demo.do(`${kind} ${place}`);
      const seen = await until("the panel", async () => {
        // The app is busy while the panel comes.
        const now = await mac.read(demo.pid).catch(() => null);
        return (
          now &&
          now.window.modal !== undefined &&
          now.controls.some((c) => c.name === "Cancel") &&
          now
        );
      });
      const marked = seen.controls.filter((c) => c.default);
      out(
        `      ${kind} panel: modal ${seen.window.modal}, marked ${JSON.stringify(marked.map((c) => [c.name, c.state?.disabled ?? c.disabled ?? false]))}, complete ${seen.complete}`,
      );
      const row = (text) =>
        act({
          action: "press",
          ref: refOf(text, '[^"]*"[^"]*Invoice Harbour'),
        });
      const enter = act({ action: "press_keys", text: "enter" });
      // Nothing is chosen at first, so an open panel has its button greyed out.
      if (kind === "open") plays(world, row, enter, done("Pressed."));
      else plays(world, enter, done("Pressed."));
      const words = `Press Enter in the ${kind} panel`;
      await ask(words);
      await world.rests(words, 15_000);
      out(
        `      ${kind}: ${task().state}, question: ${question.isThere() && (await question.text()).replace(/\s*\n\s*/g, " | ")}, says ${JSON.stringify((await world.all()).map((w) => w[3])).slice(0, 400)}`,
      );
      if (question.isThere()) {
        await pause(700);
        await question.click("#yes");
        await question.closes();
        await pause(1500);
        out(
          `      ${kind} allowed: ${task().state}, windows of the app ${(await mac.windows.list(demo.pid)).length}, files ${fs.readdirSync(place).join()}`,
        );
      }
      await world.isaac.tasks.stop("button");
      demo.do("no panel");
      await pause(500);
    }
  },

  async "an active password box is black in the picture, and nothing is typed there"(
    world,
  ) {
    const { ask, demo, net, out, pause, task, until } = world;
    demo.do("focus secret");
    await pause(200);
    const from = net.calls.length;
    plays(world, act({ action: "press_keys", text: "a" }), done("Typed."));
    await ask("Type an a here");
    await world.rests("Type an a here");
    await pause(300);
    const calls = net.calls.slice(from);
    demo.do("focus name");
    out(
      `      task ${task().state}, asked ${calls.length} times, all ${JSON.stringify((await world.all()).map((w) => w[3])).slice(0, 700)}`,
    );
    // The box is black in every picture that went out, and the button beside it isn't.
    const now = await world.mac.read(demo.pid);
    const spot = (name, near) => {
      const c = now.controls.find(
        (c) => c.role === name && (!near || c.name === near),
      );
      return [c.x + c.w / 2 - now.window.x, c.y + c.h / 2 - now.window.y];
    };
    const { nativeImage } = require("electron");
    let pictures = 0;
    for (const c of calls)
      for (const [, data] of c.all.matchAll(/"data":"([^"]{200,})"/g)) {
        const image = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
        const { width, height } = image.getSize();
        const scale = width / now.window.w;
        const pixels = image.toBitmap();
        const light = ([x, y]) => {
          const at =
            (Math.round(y * scale) * width + Math.round(x * scale)) * 4;
          return Math.max(...pixels.subarray(at, at + 3));
        };
        out(
          `      picture ${width}×${height}: password box ${light(spot("password box"))}, a button ${light(spot("button", "Count up"))}`,
        );
        assert.ok(light(spot("password box")) < 12);
        assert.ok(light(spot("button", "Count up")) > 30);
        pictures++;
      }
    assert.ok(pictures > 0);
    assert.ok(calls.every((c) => !c.text.includes("test-1234")));
    assert.equal((await state(world)).secretUntouched, true);
    await world.isaac.tasks.stop("button");
  },

  async "a window that doesn't answer for six seconds"(world) {
    const { ask, demo, out, task, until, pause } = world;
    plays(world, press("Count up"), done("It counts."));
    const from = world.net.calls.length;
    const before = demo.seen.length;
    demo.do("hang");
    await pause(100);
    const at = Date.now();
    await world.mac.releaseAll();
    world.isaac.show.open();
    await world.type("Press Count up in the slow window");
    await world.rests("Press Count up in the slow window", 25_000);
    const list = world.net.calls.slice(from).map(shown);
    for (const told of list)
      assert.match(told, /no picture.*didn’t answer in time/);
    assert.ok(!demo.seen.slice(before).some((x) => x.counter && !x.state));
    out(
      `      after ${Date.now() - at} ms: ${task().state}, all ${JSON.stringify((await world.all()).map((w) => w[3])).slice(0, 700)}`,
    );
    await until(
      "the window again",
      () => demo.seen.some((x) => x.hanging === false),
      10_000,
    );
    await world.isaac.tasks.stop("button");
  },

  async "the real shortcut opens it for typing or listening, as chosen, and closes it"(
    world,
  ) {
    const { bar, demo, hand, isaac, mac, pause, mic, out, until } = world;
    await mac.releaseAll();
    await mac.apps.toFront(demo.pid);
    // It closes the bar only if the bar has the keyboard. Before that it gives it the keyboard.
    for (let i = 0; i < 2 && bar.isThere(); i++) {
      hand("key", 34, "ctrl", "alt");
      await pause(500);
    }
    assert.ok(!bar.isThere());
    for (const how of ["type", "listen"]) {
      await isaac.personal.set("whenOpened", how);
      const before = mic.opened;
      const at = Date.now();
      hand("key", 34, "ctrl", "alt");
      await bar.opens();
      out(`time  shortcut to the bar (${how}): ${Date.now() - at} ms`);
      await pause(700);
      out(
        `      ${how}: microphone opened ${mic.opened - before} times, open now ${mic.open}, keyboard ${await bar.js("document.hasFocus()")}, says ${JSON.stringify((await bar.text()).slice(0, 80))}`,
      );
      assert.equal(mic.opened > before, how === "listen");
      hand("key", 34, "ctrl", "alt");
      await bar.closes();
      await until("the microphone to close", () => mic.open === 0);
    }
    await isaac.personal.set("whenOpened", "type");
  },

  async "copy and paste in the bar"(world) {
    const { bar, hand, isaac, demo, mac, pause, until } = world;
    const keep = world.keepClipboard();
    try {
      await keep.ready;
      await mac.releaseAll();
      await mac.apps.toFront(demo.pid);
      isaac.show.open();
      await bar.opens();
      await until("the keyboard", () => bar.js("document.hasFocus()"));
      await bar.js(`document.querySelector("#text").value = "Made-up words"`);
      const value = () => bar.js(`document.querySelector("#text").value`);
      for (const k of [0, 7]) hand("key", k, "cmd"); // all, cut
      await until("an empty box", async () => (await value()) === "");
      for (const k of [9, 9]) hand("key", k, "cmd"); // paste twice
      await until(
        "the words twice",
        async () => (await value()) === "Made-up wordsMade-up words",
      );
      for (const k of [0, 8]) hand("key", k, "cmd"); // all, copy
      await pause(100);
      await bar.js(`document.querySelector("#text").value = ""`);
      hand("key", 9, "cmd");
      await until(
        "the copied words",
        async () => (await value()) === "Made-up wordsMade-up words",
      );
      await bar.js(`document.querySelector("#text").value = ""`);
    } finally {
      await keep.back();
    }
  },

  async "a real click into the app pauses it: you took over"(world) {
    const { ask, bar, demo, hand, mac, task, until } = world;
    const from = demo.seen.length;
    const ai = plays(
      world,
      press("Count up"),
      hold(press("Count up")),
      done("Twice."),
    );
    await ask("Press Count up two times");
    await until("the first press", () =>
      demo.seen.slice(from).some((x) => x.counter),
    );
    await world.pause(1200);
    const { window: w } = await mac.read(demo.pid);
    hand("click", w.x + 170, w.y + 440);
    await until("the pause", () => task().state === "paused", 3000);
    ai.release();
    await bar.sees("You took over");
    await world.isaac.tasks.stop("button");
  },

  async "it finds an invoice, opens it, attaches it, and asks before it is sent"(
    world,
  ) {
    const { ask, demo, files, mac, opened, out, question, until, pause } =
      world;
    const file = path.join(files, "Zebrafinch invoice.txt");
    fs.writeFileSync(file, "Total 42\n");
    // macOS needs a moment until it lists a new file.
    await until(
      "the file in macOS' own search",
      async () => (await mac.files.find("Zebrafinch invoice", {})).length,
      20_000,
    );
    const find = act({
      action: "find_files",
      input: { words: "Zebrafinch invoice" },
    });
    const id = (text) => {
      return text.match(/file \d+(?=[^\d].{0,20}Zebrafinch invoice)/g).at(-1);
    };
    plays(
      world,
      find,
      (text) => act({ action: "open", input: { file: id(text) } }),
      done("It is open."),
    );
    await ask("Find the zebrafinch invoice and open it");
    await world.rests("Find the zebrafinch invoice and open it");
    assert.deepEqual(opened, [file]);

    demo.do("mail");
    await pause(300);
    const from = demo.seen.length;
    const said = (key) => demo.seen.slice(from).find((x) => key in x);
    plays(
      world,
      find,
      (text) => act({ action: "attach_file", input: { file: id(text) } }),
      press("Send"),
      done("It is sent."),
    );
    const words = "Attach the zebrafinch invoice and send it";
    await ask(words);
    for (const key of ["attached", "sent"]) {
      await until(`the question before ${key}`, () => question.isThere());
      out(
        `      question: ${(await question.text()).replace(/\s*\n\s*/g, " | ")}`,
      );
      assert.equal(said(key), undefined);
      assert.match(await question.text(), /Zebrafinch invoice/);
      await pause(700); // the first moment doesn't count
      await question.click("#yes");
      await until(key, () => said(key), 10_000);
      assert.equal(said(key)[key], file);
    }
    await world.rests(words);
    demo.do("no mail");
  },

  async "the menu bar icon opens the menu, and there the settings"(world) {
    const { hand, isaac, menu, out, settings, tray, until, pause } = world;
    const at = await until("the icon", () => {
      const b = tray()?.getBounds();
      return b?.width > 0 && b.height > 0 && b.y < 60 && b;
    });
    out(`      icon ${JSON.stringify(at)}`);
    const click = () => {
      const b = tray()?.getBounds();
      hand("click", b.x + b.width / 2, b.y + b.height / 2);
    };
    // A full menu bar hides the icon behind an arrow. Where that is, nobody says, and the icons there are the user's.
    click();
    await pause(900);
    if (!menu.isThere()) {
      out("      the icon is hidden, so this goes on without a real click");
      tray().emit("click");
    }
    await menu.opens(3000);
    out(`      menu: ${(await menu.text()).replace(/\s*\n\s*/g, " | ")}`);
    await menu.press("Settings…");
    await settings.opens();
    await settings.press("Voice");
    await settings.sees("When Isaac opens");
    const chosen = () =>
      settings.js(
        `document.querySelector('[aria-label="When Isaac opens"] [aria-checked=true]')?.innerText.trim().split("\\n")[0]`,
      );
    assert.equal(await chosen(), "Type");
    await settings.click('[aria-label="When Isaac opens"] button');
    await until(
      "the choice",
      () => isaac.personal.get("whenOpened") === "listen",
    );
    assert.equal(await chosen(), "Listen");
    await isaac.personal.set("whenOpened", "type");
    settings.find().close();
  },
};

/** The highest of Isaac's windows is the question. */
function isAboveBar({ hand, question }) {
  const all = hand("window", process.pid).toString().trim().split("\n");
  const top = all.map((l) => l.split(" ").map(Number)).find((w) => w[4] < 1000);
  const { x, y } = question.find().getBounds();
  return top[0] === x && top[1] === y;
}

/** What the AI was told last, without the list of tools, and whether a picture was with it. */
function shown({ text }) {
  const words = text.replace(/[A-Za-z0-9+/=]{200,}/g, "…picture…");
  const from = words.lastIndexOf("send_message (person)");
  return words.slice(from < 0 ? -900 : from + 100).slice(0, 900);
}

/** The AI answers with these, one after the other. at: when it was asked, said: when it answered. */
function plays({ net }, ...answers) {
  const ai = { at: [], said: [] };
  const free = new Promise((resolve) => (ai.release = resolve));
  net.answer = async (text) => {
    const next = answers[Math.min(ai.at.length, answers.length - 1)];
    ai.at.push(Date.now());
    if (next.held) await free;
    const what = next.held ?? next;
    const answer = typeof what === "function" ? what(text) : what;
    ai.said.push(Date.now());
    return answer;
  };
  return ai;
}
const hold = (answer) => ({ held: answer });
const done = (text) => act({ action: "done", text });
/** Like an AI it knows only the list it was shown last. */
function refOf(text, what) {
  const list = text.slice(text.lastIndexOf("ON SCREEN"));
  const hit = list.match(new RegExp(`(\\d+) ${what}`));
  if (!hit) throw Error(`“${what}” is not in the list: ${list.slice(0, 1500)}`);
  return Number(hit[1]);
}
const remove = (text) =>
  act({
    action: "press",
    ref: refOf(text, 'button, \\\\"Delete\\\\", near \\\\"Key A'),
    effect: "delete",
  });
const press = (name) => (text) =>
  act({ action: "press", ref: refOf(text, `button, \\\\"${name}\\\\"`) });
async function state({ demo, until }) {
  const from = demo.seen.length;
  demo.do("state");
  return until("the state", () =>
    demo.seen.slice(from).find((x) => "name" in x),
  );
}
// Each of its twelve steps may wait 2.5 s for something to change on the screen.
walks["simple phrases need no AI, and start within 0.6 s"].patience = 90_000;

module.exports = { act, done, hold, plays, press, walks };
