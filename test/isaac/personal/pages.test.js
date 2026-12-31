// Runs pages.js in a hidden Electron window. Each line of it is a test here.
const { test } = require("node:test");
const { existsSync } = require("node:fs");
const { join } = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const assert = require("node:assert/strict");

const electron = join(
  __dirname,
  "../../../node_modules/electron/dist/electron",
);
// Only here can a window open without a screen.
const skip =
  (process.platform !== "linux" || !existsSync(electron)) &&
  "needs Electron on Linux";

test(
  "SET-1 SET-2 SET-3 SET-6 MEM-1 MEM-2 MEM-7 MEM-9 ASK-8 SAF-10 the pages work",
  { skip, timeout: 120_000 },
  async (t) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const { stdout } = await promisify(execFile)(
      electron,
      [
        "--ozone-platform=headless",
        "--no-sandbox",
        "--disable-gpu",
        join(__dirname, "pages.js"),
      ],
      { env },
    ).catch((error) => error);
    const results = stdout.split(/^(?=(?:not )?ok )/m).filter(Boolean);
    assert.ok(results.length > 10, "Electron didn’t run:\n" + stdout);
    for (const result of results) {
      const [name] = result.replace(/^(?:not )?ok /, "").split("\n");
      await t.test(name, () => assert.ok(result.startsWith("ok "), result));
    }
  },
);
