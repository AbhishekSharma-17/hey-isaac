// Opens the real pages in a hidden Electron window and uses them like a person:
//   node_modules/electron/dist/electron --ozone-platform=headless --no-sandbox \
//     --disable-gpu test/isaac/personal/pages.js
// With ISAAC_PICTURES=<folder> it takes pictures of all pages instead.
// pages.test.js starts it too. Under plain Node it does nothing.
if (process.versions.electron) {
  const { app, nativeTheme } = require("electron");
  const { mkdirSync, rmSync, writeFileSync } = require("node:fs");
  const { join } = require("node:path");
  const { createWindows } = require("../../../app/isaac/personal/windows");
  const { english } = require("../../../app/isaac/personal/texts");
  const { createWorld } = require("./pages-world");
  const walks = require("./pages-walks");
  // Show's themes come with the join. Until then the pages use its first colours.
  let show = { themeCss: () => "", names: ["graphite"] };
  try {
    show = require("../../../app/isaac/show/design/themes");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
  }
  const pictures = process.env.ISAAC_PICTURES;
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** What a walk needs of one page. */
  function hand(win) {
    const run = (code) => win.webContents.executeJavaScript(code, true);
    const page = {
      win,
      run,
      /** Waits until the code gives something true. */
      async until(code) {
        const end = Date.now() + 4000;
        for (;;) {
          const value = await run(code);
          if (value) return value;
          if (Date.now() > end) {
            const text = await run("document.body.innerText");
            throw Error(`This never came: ${code}\nThe page says:\n${text}`);
          }
          await pause(25);
        }
      },
      sees: (text) =>
        page.until(`document.body.innerText.includes(${JSON.stringify(text)})`),
      text: () => run("document.body.innerText"),
      /** Clicks what a screen reader calls by this name. */
      async click(name, isReal) {
        const one = `[...document.querySelectorAll("button, summary, input, a")].filter((n) => n.checkVisibility() && !n.disabled && (!document.querySelector("dialog") || n.closest("dialog"))).find((n) => (n.ariaLabel ?? n.innerText).split("\\n")[0].trim() === ${JSON.stringify(name)})`;
        await page.until(`!!(${one})`);
        if (!isReal) return void (await run(`(${one}).click()`));
        // With the mouse, for what no script may press.
        const at = await run(
          `(() => { const n = ${one}; n.scrollIntoView({ block: "center" }); const b = n.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`,
        );
        const mouse = { ...at, button: "left", clickCount: 1 };
        for (const type of ["mouseDown", "mouseUp"])
          win.webContents.sendInputEvent({ type, ...mouse });
      },
      async type(selector, text) {
        const one = `document.querySelector(${JSON.stringify(selector)})`;
        await page.until(`!!${one}`);
        await run(
          `for (const type of ["input", "change"]) { ${one}.value = ${JSON.stringify(text)}; ${one}.dispatchEvent(new Event(type, { bubbles: true })) }`,
        );
      },
      async press(keyCode, modifiers = []) {
        for (const type of ["keyDown", "keyUp"])
          win.webContents.sendInputEvent({ type, keyCode, modifiers });
        await pause(30);
      },
    };
    return page;
  }
  async function open(world, name, section) {
    const windows = createWindows({
      personal: world.personal,
      desk: world.desk,
      themeCss: show.themeCss,
      tr: english,
    });
    world.recordings.on("change", () => windows.changed("recordings"));
    const page = hand(windows[name](section));
    await page.until('document.body.classList.contains("ready")');
    return { ...page, windows };
  }
  async function takePictures() {
    mkdirSync(pictures, { recursive: true });
    const themes = { themes: show.themes };
    for (const theme of show.names)
      for (const mode of ["dark", "light"]) {
        nativeTheme.themeSource = mode;
        const take = async (page, name) => {
          await page.run("document.activeElement?.blur()");
          await pause(350);
          const image = await page.win.webContents.capturePage();
          writeFileSync(
            join(pictures, `${name}-${theme}-${mode}.png`),
            image.toPNG(),
          );
        };
        for (const [, walk] of Object.entries(walks.pictures))
          await walk({
            take,
            async open(options, ...where) {
              const world = createWorld({ ...themes, ...options });
              await world.personal.set("theme", theme);
              await world.personal.set("mode", mode);
              if (options.full) await world.fill();
              const page = await open(world, ...where);
              // The hidden screen is small, so the window opens smaller there.
              page.win.setContentSize(
                ...(where[0] === "setup" ? [680, 740] : [920, 680]),
              );
              return { ...page, world, close: () => close(page, world) };
            },
          });
      }
  }
  function close({ windows }, world) {
    windows.close();
    rmSync(world.folder, { recursive: true, force: true });
  }

  app.on("window-all-closed", () => {});
  async function main() {
    let failed = 0;
    if (pictures) await takePictures();
    else
      for (const [name, walk] of Object.entries(walks.tests)) {
        const problems = [];
        const made = [];
        const start = async (options, ...where) => {
          const world = createWorld(options);
          if (options.full) await world.fill();
          const page = await open(world, ...where);
          page.win.webContents.on("console-message", ({ level, message }) => {
            if (level === "error") problems.push(message);
          });
          made.push([page, world]);
          return { page, world };
        };
        try {
          await walk(start);
          if (problems.length) throw Error(problems.join("\n"));
          console.log("ok " + name);
        } catch (error) {
          failed += 1;
          console.log(`not ok ${name}\n${error.stack}`);
        }
        for (const [page, world] of made) close(page, world);
      }
    app.exit(failed ? 1 : 0);
  }
  app
    .whenReady()
    .then(main)
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
}
