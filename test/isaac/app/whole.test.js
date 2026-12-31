// The whole app in one hidden run. Each of its walks is a test here.
const { test } = require("node:test");
const { existsSync, mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const assert = require("node:assert/strict");
const { holds, secrets } = require("../pretend/logins");
const { QUIT, walks } = require("./walks");
const { walks: logins } = require("./walks-logins");

const electron = join(
  __dirname,
  "../../../node_modules/electron/dist/electron",
);
// Only here can a window open without a screen.
const skip =
  (process.platform !== "linux" || !existsSync(electron)) &&
  "needs Electron on Linux";

/** Runs whole.js -> { stdout, stderr, signal? } */
function run(more, ...args) {
  const env = { ...process.env, ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  return promisify(execFile)(
    electron,
    [
      "--ozone-platform=headless",
      "--no-sandbox",
      "--disable-gpu",
      "--screen-info={1440x900}",
      join(__dirname, "whole.js"),
      ...args,
    ],
    { env, maxBuffer: 1e8 },
  ).catch((error) => error);
}

test("CTL-15 a real crash leaves the note", { skip }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "isaac-crash-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { signal, stderr } = await run({ ONLY: "SET-1", CRASH: folder });
  assert.equal(signal, "SIGKILL", stderr);
  // Only the pretend key store of whole.js, which turns the text around.
  const sealed = readFileSync(join(folder, "data", "unfinished-work"), "utf8");
  const [note] = JSON.parse([...sealed].reverse().join(""));
  assert.equal(note.request, "Press both buttons one last time");
});

test(
  "started by the computer Isaac opens nothing, and its menu still works",
  {
    skip,
  },
  async () => {
    const { stdout, stderr } = await run({}, "--login");
    assert.deepEqual(
      stdout.match(/^RESULT .*/gm),
      ["RESULT 0", "RESULT the setup"],
      stderr,
    );
  },
);

test("the whole app works", { skip, timeout: 180_000 }, async (t) => {
  const { stdout, stderr } = await run();
  const found = new Map(
    stdout
      .split("\n")
      .filter((line) => line.startsWith("RESULT "))
      .map((line) => JSON.parse(line.slice(7))),
  );
  for (const name of [...Object.keys({ ...walks, ...logins }), QUIT])
    await t.test(name, () => {
      assert.ok(found.has(name), `It never ran:\n${stderr}`);
      assert.equal(found.get(name), null);
    });
  await t.test(
    "PWD-7 nothing the app printed holds a secret of a login",
    () => {
      for (const secret of Object.values(secrets))
        assert.ok(!holds(stdout + stderr, secret));
    },
  );
});
