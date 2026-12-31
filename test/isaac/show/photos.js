// Pictures of every state, in the three themes, light and dark, over a light
// and a dark screen. Made without a screen, and the sheets are only for looking:
//   electron --ozone-platform=headless --no-sandbox --disable-gpu \
//     --force-device-scale-factor=2 --ozone-override-screen-size=2880,1800 \
//     test/isaac/show/photos.js <folder> [state …]
const fs = require("node:fs");
const path = require("node:path");

const FRAME = {
  frameId: 1,
  at: 1,
  picture: new Uint8Array([1]),
  width: 1440,
  height: 900,
  area: { x: 0, y: 0, w: 1440, h: 900 },
  app: { pid: 1, name: "Mail", id: "mail" },
  window: "Mail",
  where: "screen",
  controls: [],
  complete: true,
};

async function main() {
  const { app, BrowserWindow, webContents } = require("electron");
  const { stage, wait } = require("./stage");
  const plays = require("./plays");
  const [folder, ...only] = process.argv.slice(
    process.argv.findIndex((a) => a.endsWith("photos.js")) + 1,
  );
  await app.whenReady();
  require("electron").screen.setMaxListeners(0);
  app.on("window-all-closed", () => {});
  fs.mkdirSync(folder, { recursive: true });

  let places;
  /** A page as a picture. */
  async function photo(html, width, height, zoom = 1) {
    const win = new BrowserWindow({
      width,
      height,
      show: false,
      frame: false,
    });
    const file = path.join(folder, ".sheet.html");
    fs.writeFileSync(file, html);
    await win.loadFile(file);
    win.webContents.setZoomFactor(zoom);
    await wait(300);
    places = await win.webContents.executeJavaScript(
      '[...document.querySelectorAll("[data-at]")].map((e) => { const { x, y, width: w, height: h } = e.getBoundingClientRect(); return [e.dataset.at, { x, y, w, h, frameId: 1 }]; })',
    );
    const image = await win.webContents.capturePage();
    win.destroy();
    fs.rmSync(file);
    return image;
  }
  const backs = {};
  for (const mode of ["light", "dark"])
    backs[mode] = (
      await photo(require("./backdrop")(mode), 1440, 900)
    ).toDataURL();

  const at = new Map(places);
  for (const [name, play] of Object.entries(plays)) {
    if (only.length && !only.includes(name)) continue;
    const cells = [];
    for (const mode of ["dark", "light"])
      for (const theme of ["graphite", "blue", "ember"]) {
        const s = stage({
          settings: { theme, mode },
          answers: { eyes: { latest: FRAME } },
        });
        play.run({
          ...s,
          at: (id) => ({ place: at.get(id), by: "element" }),
        });
        await wait(700);
        if (play.type) {
          s.last("bar").contents.focus();
          await s.last("bar").contents.insertText(play.type);
        }
        await wait(500);
        const layers = [];
        for (const kind of ["marks", "card", "bar"])
          for (const o of s.opened.filter(
            (o) => o.kind === kind && o.win.isVisible(),
          )) {
            const { x, y, width } = o.win.bounds();
            const src = (await o.contents.capturePage()).toDataURL();
            layers.push({ x, y, width, src });
          }
        cells.push({ theme, mode, layers });
        for (const c of webContents.getAllWebContents())
          if (s.opened.some((o) => o.contents === c))
            BrowserWindow.fromWebContents(c)?.destroy();
      }
    const { x, y, w, h } = play.at;
    const cell = ({ theme, mode, layers }, back) =>
      `<figure><div style="width:${w}px;height:${h}px;overflow:hidden;position:relative"><div style="position:absolute;left:${-x}px;top:${-y}px"><img src="${backs[back]}" style="position:absolute;width:1440px">${layers.map((l) => `<img src="${l.src}" style="position:absolute;left:${l.x}px;top:${l.y}px;width:${l.width}px">`).join("")}</div></div><figcaption>${theme}, ${mode}</figcaption></figure>`;
    const width = 3 * w + 4 * 16;
    const height = 2 * (h + 26) + 3 * 16;
    // No window gets larger than the screen, so the page gets smaller.
    const zoom = Math.min(1440 / width, 900 / height);
    for (const back of ["light", "dark"]) {
      const sheet = await photo(
        `<!doctype html><style>*{margin:0}body{background:#8a8a90;display:grid;gap:16px;grid-template-columns:repeat(3,${w}px);padding:16px;font:13px sans-serif;color:#111;overflow:hidden}figcaption{height:26px;line-height:26px}</style>${cells.map((c) => cell(c, back)).join("")}`,
        Math.floor(width * zoom),
        Math.floor(height * zoom),
        zoom,
      );
      const file = `${name.replaceAll(" ", "-")}-on-${back}.png`;
      fs.writeFileSync(path.join(folder, file), sheet.toPNG());
      console.log(file, sheet.getSize());
    }
  }
  app.exit(0);
}

if (process.versions.electron)
  main().catch((error) => {
    console.error(error);
    require("electron").app.exit(1);
  });
