// What every check uses: a browser of its own, and short ways to work with it.
const electron = require("electron");
const { mkdtempSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { part } = require("../../app/isaac/parts");
const { createBrowser } = require("../../app/isaac/browser");
const { english: tr } = require("../../app/isaac/personal/texts");
const { themeCss } = require("../../app/isaac/show/design/themes");

const { app, BrowserWindow, nativeImage, webContents } = electron;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, get, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await get();
    if (value) return value;
    if (Date.now() > end) throw Error("This never came: " + what);
    await pause(30);
  }
}
/** There is no key store here. This one only turns the text around. */
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from([...text].reverse().join("")),
  decryptString: (data) => [...data.toString()].reverse().join(""),
};

function world({
  folder = mkdtempSync("/tmp/browser-"),
  theme,
  ...limits
} = {}) {
  const downloads = mkdtempSync("/tmp/downloads-");
  app.setPath("downloads", downloads);
  const opened = []; // in the user's own browser
  const told = { UserTookOver: [], Download: [] };
  const made = createBrowser({
    folder,
    cipher,
    tr,
    ...limits,
    openPage: (url) => opened.push(url),
    dress: ({ webContents: bar }) =>
      bar.on(
        "did-finish-load",
        () => bar.insertCSS(themeCss(theme ?? "graphite")).catch(() => {}), // closed again already
      ),
  });
  const browser = part("browser", made.part);
  for (const event of Object.keys(told))
    browser.on(event, (value) => told[event].push(value));

  const window = () => BrowserWindow.getAllWindows()[0];
  /** The page of the active tab, as a website's own script would see it. */
  const page = () => {
    const views = window().contentView.children;
    return views.at(-1).webContents;
  };
  const w = {
    ...made,
    browser,
    folder,
    downloads: () => readdirSync(downloads).sort(),
    downloadsAt: downloads,
    opened,
    told,
    window,
    page,
    js: (code) => page().executeJavaScript(code),
    go: (url) => browser.act({ do: "open", url }),
    read: () => browser.read({ texts: true }),
    async control(name) {
      const { controls } = await w.read();
      const found = controls.filter((c) => c.name === name);
      if (found.length !== 1)
        throw Error(
          `${found.length} times “${name}” in ${JSON.stringify(controls.map((c) => c.role + " " + c.name))}`,
        );
      return found[0];
    },
    /** A step on a control as it is now, like the gate does it. */
    async act(what, name, more) {
      const was = typeof name === "string" ? await w.control(name) : name;
      const { url } = (await w.read()).webAreas[0];
      return browser.act({ do: what, ref: was.ref, was, page: url, ...more });
    },
    /** A real click or key of the user. */
    input: (...events) => {
      for (const event of events) page().sendInputEvent(event);
    },
    bar: (code) => window().webContents.executeJavaScript(code),
    async picture() {
      const view = await browser.capture();
      if (view.held) throw Error(view.message);
      const image = nativeImage.createFromBuffer(Buffer.from(view.picture));
      return { ...view, image };
    },
  };
  return w;
}

/** How many points of a picture have about this colour. */
function count(image, [r, g, b], near = 60) {
  const data = image.toBitmap();
  let n = 0;
  for (let i = 0; i < data.length; i += 4)
    if (
      Math.abs(data[i] - b) < near &&
      Math.abs(data[i + 1] - g) < near &&
      Math.abs(data[i + 2] - r) < near
    )
      n++;
  return n;
}

module.exports = { cipher, count, pause, until, webContents, world };
