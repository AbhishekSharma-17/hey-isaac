// The checks of pages.js in a real Electron without a screen: two displays with
// a different scale. Only on Linux, because nowhere else it runs without one.
const { test } = require("node:test");
const { execFile } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");
const { checks } = require("./pages");

const electron = path.join(
  __dirname,
  "../../../node_modules/electron/dist/electron",
);
const skip =
  (process.platform !== "linux" && "needs Electron without a screen") ||
  (!existsSync(electron) && "Electron isn't installed");

let running;
const results = () =>
  (running ??= new Promise((resolve) => {
    const flags = [
      "--ozone-platform=headless",
      "--no-sandbox",
      "--disable-gpu",
      "--screen-info={2880x1800 devicePixelRatio=2}{0,1800 1920x1200 devicePixelRatio=1.5}",
      path.join(__dirname, "pages.js"),
    ];
    const limits = { timeout: 240_000, maxBuffer: 1e8 };
    execFile(electron, flags, limits, (error, out, wrong) => {
      const found = out
        .split("\n")
        .filter((line) => line.startsWith("RESULT "))
        .map((line) => JSON.parse(line.slice(7)));
      resolve({ found: new Map(found), log: `${error ?? ""}\n${wrong}` });
    });
  }));

for (const name of Object.keys(checks))
  test(name, { skip }, async () => {
    const { found, log } = await results();
    if (!found.has(name)) throw Error(`It didn't run.\n${log}`);
    if (found.get(name)) throw Error(found.get(name));
  });
