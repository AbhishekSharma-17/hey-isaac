const { test } = require("node:test");
const assert = require("node:assert/strict");
const { refusedOption } = require("../app/launch");

test("the packaged app refuses start options that could steer it", () => {
  for (const arg of [
    "--remote-debugging-port=9334",
    "-remote-debugging-port=9334",
    "--remote-debugging-pipe",
    "--REMOTE-DEBUGGING-PORT=1",
    "--no-sandbox",
    "--ozone-platform=headless",
    "--",
  ])
    assert.equal(refusedOption(["Isaac", "--login", arg], "darwin"), arg);
  assert.equal(
    refusedOption(["Isaac", "/remote-debugging-port=1"], "win32"),
    "/remote-debugging-port=1",
  );
});

test("Isaac's own start options work", () => {
  for (const args of [
    [],
    ["--login"],
    ["--stop"],
    ["--settings"],
    ["--ozone-platform=x11", "--login"],
    ["--ozone-platform=wayland", "--stop"],
  ])
    assert.equal(refusedOption(["Isaac", ...args], "darwin"), undefined);
  assert.equal(refusedOption(["Isaac", "--no-sandbox"], "linux"), undefined);
});
