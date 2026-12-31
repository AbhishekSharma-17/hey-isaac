// The whole app, hidden, with a pretend computer and a pretend AI service:
//   node_modules/electron/dist/electron --ozone-platform=headless --no-sandbox \
//     --disable-gpu "--screen-info={1440x900}" test/isaac/app/whole.js
// whole.test.js starts it. Under plain Node it does nothing.
if (process.versions.electron) run();

async function run() {
  const { app, BrowserWindow } = require("electron");
  const { existsSync, mkdirSync, mkdtempSync, rmSync } = require("node:fs");
  const { tmpdir } = require("node:os");
  const { join } = require("node:path");
  // Without a screen there is no menu bar. This one only remembers the choices.
  let menu;
  const place = require.resolve("../../../app/isaac/show/presence");
  require.cache[place] = {
    exports: {
      Presence: class {
        constructor(given) {
          menu = given;
        }
        apply() {}
        refresh() {}
      },
    },
  };
  const { start } = require("../../../app/isaac/main");
  const { computer } = require("../pretend/computer");
  const { services } = require("./service");
  const { page, pause, pretendKeys, until } = require("./person");
  const { walks } = require("./walks");
  const { walks: logins } = require("./walks-logins");
  const { block, say, silence } = require("../ear/voice");

  // CRASH: the folder of a run that is killed, so that its test can look into it.
  const folder = process.env.CRASH ?? mkdtempSync(join(tmpdir(), "isaac-app-"));
  const project = join(folder, "project");
  mkdirSync(project);
  app.setPath("userData", join(folder, "data"));
  pretendKeys(); // there is no key store here either
  const mac = computer({
    app: { pid: 100, name: "Notes", bundle: "com.apple.Notes" },
    logins: {},
    watches: true,
  });
  const net = services();
  let microphone;
  const isaac = await start({
    computer: mac,
    request: net.request,
    openMicrophone: async (options) => {
      microphone = options;
      return { close: () => (microphone = null) };
    },
    whisper: {
      available: () => true,
      start: async () => "http://127.0.0.1:1/x",
      close() {},
    },
  });
  const bar = page("pill.html");
  const world = {
    folder,
    project,
    vault: mac.vault,
    menu,
    isaac,
    mac,
    net,
    bar,
    page,
    card: page("card.html"),
    question: page("question.html"),
    settings: page("personal/pages/settings.html"),
    setup: page("personal/pages/setup.html"),
    pause,
    until,
    /** Opens the bar and types. */
    async ask(text) {
      isaac.show.open();
      await bar.opens();
      await until("the keyboard", () =>
        bar.js("document.hasFocus() && document.activeElement?.id === 'text'"),
      );
      await bar.js(
        `(() => { const t = document.querySelector("#text"); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new InputEvent("input", { inputType: "insertText" })) })()`,
      );
      const refused = await bar.js("view.refused.n"); // those come back at once
      for (const type of ["keyDown", "keyUp"])
        bar.find().webContents.sendInputEvent({ type, keyCode: "Enter" });
      await until("the words to go", () =>
        bar.js(`text.value === "" || view.refused.n > ${refused}`),
      );
    },
    /** Says it into the microphone, in the time it takes. */
    async say(text) {
      await until("the microphone", () => microphone);
      await pause(300); // or it may have begun before the last Stop
      for (const level of [...say(text), ...silence(1300)]) {
        microphone?.onBlock(block(level));
        await pause(20);
      }
    },
    isListening: () => !!microphone,
    /** The keys that open Isaac. */
    shortcut() {
      const [, id] = mac.calls.findLast(
        ([name, , keys]) =>
          name === "hotkeys.register" && !/^esc/i.test(String(keys)),
      );
      mac.tell("hotkey", { id, phase: "down" });
    },
    task: () => isaac.tasks.list().at(-1),
    did: () => mac.calls.map(([name]) => name),
  };

  if (process.argv.includes("--login")) {
    app.emit("activate"); // as macOS does for every app that starts
    await pause(1000);
    const seen = BrowserWindow.getAllWindows().filter((w) => w.isVisible());
    console.log("RESULT " + seen.length);
    menu.choose("show");
    await world.setup.opens();
    console.log("RESULT the setup");
    process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
    return app.exit();
  }

  for (const [name, walk] of Object.entries({ ...walks, ...logins })) {
    if (
      process.env.ONLY &&
      !/^SET-1/.test(name) &&
      !name.includes(process.env.ONLY)
    )
      continue;
    let wrong = null;
    const late = pause(30_000).then(() => Promise.reject(Error("late")));
    try {
      await Promise.race([walk(world), late]);
    } catch (error) {
      wrong = [
        error.stack,
        JSON.stringify(isaac.tasks.list().at(-1)),
        "The bar says: " + (await bar.text()),
        "The card says: " + (await page("card.html").text()),
        "Asked last: " + net.calls.at(-1)?.text.slice(-1500),
        "Done last: " + JSON.stringify(mac.calls.slice(-12)),
      ].join("\n");
    }
    late.catch(() => {});
    console.log("RESULT " + JSON.stringify([name, wrong]));
  }
  // The last walk is the way out.
  const { QUIT, twoButtons } = require("./walks");
  const pressed = await twoButtons(world);
  await world.ask("Press both buttons one last time");
  await until("the last task", () => pressed.length === 1);
  const note = join(folder, "data", "unfinished-work");
  await until("the note", () => existsSync(note));
  if (process.env.CRASH) process.kill(process.pid, "SIGKILL");
  mac.vault.change({ locked: false });
  // A password window needs a moment to close, and quitting waits for that.
  let looks = 0;
  world.isaac.commands.asksPassword = () => ++looks < 4;
  process.on("exit", () => {
    const { state } = world.task();
    const isGone = world.did().findLast((n) => n.startsWith("pauseWindow"));
    const isRight =
      state === "stopped" &&
      isGone === "pauseWindow.hide" &&
      !existsSync(note) &&
      mac.vault.now().locked && // PWD-13
      looks === 4;
    const wrong = isRight
      ? null
      : `${state}, ${isGone}, a note: ${existsSync(note)}, locked: ${mac.vault.now().locked}, looks: ${looks}`;
    console.log("RESULT " + JSON.stringify([QUIT, wrong]));
    rmSync(folder, { recursive: true, force: true });
  });
  world.menu.choose("quit");
}
