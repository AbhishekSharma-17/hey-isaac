const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { linux, chord } = require("../app/linux");
const hypr = {
  HYPRLAND_INSTANCE_SIGNATURE: "test",
  WAYLAND_DISPLAY: "wayland-1",
};
test("other Wayland desktops, such as Plasma, are known as not supported", () => {
  const plasma = { DISPLAY: ":1", WAYLAND_DISPLAY: "wayland-0" };
  assert.equal(linux(plasma).unsupported, true);
  assert.equal(linux(hypr).unsupported, false);
});
test("other Wayland desktops get no input, and odd shortcuts nobody", async () => {
  const driver = linux({ WAYLAND_DISPLAY: "wayland-0" }, assert.fail);
  for (const act of [
    () => driver.type("no"),
    () => driver.press("enter"),
    () => driver.click({}, "left", 1),
    () => driver.move({ x: 1, y: 1 }),
    () => driver.scroll(100),
  ])
    await assert.rejects(act(), /Hyprland/);
  for (const name of ["ctrl+--help", "__proto__", "a+b", "alt+"])
    assert.throws(() => chord(name));
});
test("Hyprland says which window gets the keys and where it is", async () => {
  const { signal } = new AbortController();
  const window = {
    pid: process.pid + 42,
    address: "0xabc123",
    at: [967, 22],
    size: [931, 1036],
    title: "private",
  };
  const monitor = {
    name: "DP-1",
    x: 0,
    y: 0,
    width: 2880,
    height: 1620,
    scale: 1.5,
    transform: 0,
  };
  let now = window,
    monitors = [monitor];
  const { windowAt } = linux(hypr, async (file, args, input, token) => {
    assert.equal(file, "hyprctl");
    assert.equal(token, signal);
    return JSON.stringify(args[1] === "monitors" ? monitors : now);
  });
  assert.deepEqual(await windowAt(signal), {
    source: `${process.pid + 42}:0xabc123`,
    frame: { x: 967, y: 22, width: 931, height: 1036 },
    bounds: { name: "DP-1", x: 0, y: 0, width: 1920, height: 1080 },
  });
  // Without a clear answer, the whole screen has to look the same.
  for (now of [
    null,
    {},
    { ...window, pid: process.pid },
    { ...window, address: "0x0" },
    { ...window, at: undefined },
    { ...window, at: [967] },
    { ...window, at: ["967", 22] },
    { ...window, size: [0, 1036] },
  ])
    assert.equal(await windowAt(signal), null);
  now = window;
  monitors = [monitor, monitor];
  await assert.rejects(windowAt(signal), /single active output/);
});
test("Hyprland focus recovery only keeps a valid window address and process", async () => {
  const { signal } = new AbortController();
  let output = JSON.stringify({
    address: "0xabc123",
    pid: 123,
    title: "private",
  });
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(file, "hyprctl");
    assert.deepEqual(args, ["-j", "activewindow"]);
    assert.equal(token, signal);
    return Buffer.from(output);
  });
  assert.deepEqual(await driver.activeWindow(signal), {
    address: "0xabc123",
    pid: 123,
  });
  for (output of [
    "private",
    "{}",
    "null",
    '{"address":"0x0","pid":1}',
    '{"address":"0x12","pid":0}',
    '{"address":"0x13 x","pid":11}',
  ])
    assert.equal(await driver.activeWindow(signal), null);
});

test("Hyprland returns the keyboard to one window and leaves the mouse where it was", async () => {
  const calls = [];
  let answer = "ok\n";
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(file, "hyprctl");
    assert.equal(args.length, 2);
    calls.push([args[0], args[1], token]);
    return Buffer.from(answer);
  });
  const { signal } = new AbortController();
  await driver.release(signal, { pid: 1, address: "0xabc123" });
  await driver.release(signal);
  const [one, last] = calls.splice(0);
  for (const [command, script, token] of [one, last]) {
    assert.equal(command, "eval");
    assert.equal(token, signal);
    // Changing the focus moves the mouse, so it goes back afterwards.
    assert.match(script, /get_cursor_pos[^]+dsp\.focus[^]+cursor\.move/);
  }
  assert.match(one[1], /focus\(\{ window = "address:0xabc123" \}\)/);
  assert.match(last[1], /focus\(\{ last = true \}\)/);

  await driver.steady();
  await driver.quiet(signal);
  const [steady, quiet] = calls.splice(0);
  // Only Isaac's own windows, never one that a browser gave this title.
  for (const [command, script] of [steady, quiet]) {
    assert.equal(command, "eval");
    assert.match(script, /title = "\^Hey Isaac\$", xwayland = true/);
    assert.equal(script.match(/match =/g).length, 1);
  }
  assert.match(quiet[1], /set_enabled\(true\)[^]+set_enabled\(false\)/);
  assert.doesNotMatch(steady[1], /set_enabled/);

  answer = "error: private window title";
  for (const act of ["release", "steady", "quiet"])
    await assert.rejects(driver[act](signal), /^Error: Hyprland rejected/);
  for (const other of [{ DISPLAY: ":0" }, { WAYLAND_DISPLAY: "wayland-0" }]) {
    const driver = linux(other, assert.fail);
    assert.equal(driver.quiet, undefined);
    assert.equal(driver.steady, undefined);
    await driver.release(signal);
  }
});

test("Hyprland types only into the approved native client and respects Stop during the lookup", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const native = { pid: process.pid + 42, address: "0x123", xwayland: false };
  let focus = native;
  const calls = [];
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(token, signal);
    if (file === "hyprctl") {
      assert.deepEqual(args, ["-j", "activewindow"]);
      if (focus === "stop") controller.abort();
      return JSON.stringify(focus === "stop" ? native : focus);
    }
    calls.push([file, args, input]);
  });
  focus = { ...native, xwayland: true };
  await assert.rejects(driver.type("hello", signal), /Wayland/);
  focus = native;
  const target = await driver.keyboardTarget(signal);
  assert.ok(target);
  assert.equal(await driver.approvalKeys(signal), false);
  await driver.type("ñ", signal, target);
  focus = { ...native, xwayland: true };
  assert.equal(await driver.approvalKeys(signal), true);
  await assert.rejects(driver.type("hello", signal, target), /Wayland/);
  for (focus of [
    { ...native, xwayland: undefined },
    { ...native, pid: 8 },
    { ...native, pid: process.pid },
    { ...native, address: "0x124" },
    null,
  ])
    await assert.rejects(
      driver.type("private", signal, target),
      /target changed/,
    );
  focus = "stop";
  await assert.rejects(driver.type("late", signal, target), /aborted/);
  assert.deepEqual(calls, [["wtype", ["-"], "ñ"]]);
});

test("map a rotated, fractional-scale Hyprland monitor to logical coordinates", async () => {
  const output = {
    name: "DP-2",
    x: 12,
    y: 34,
    width: 2400,
    height: 1800,
    scale: 1.5,
    transform: 1,
  };
  const driver = linux(hypr, async () => JSON.stringify([output]));
  assert.deepEqual(await driver.monitor(), {
    name: "DP-2",
    x: 12,
    y: 34,
    width: 1200,
    height: 1600,
  });
  await assert.rejects(
    linux(hypr, async () => "[{},{}]").monitor(),
    /single active output/,
  );
  await assert.rejects(
    linux(hypr, async () => "private display details").monitor(),
    /^Error: Cannot read the Wayland session\./,
  );
});
test("Hyprland dispatch accepts integer coordinates only and keeps text on stdin", async () => {
  const calls = [];
  const driver = linux(hypr, async (...args) => {
    if (args[0] === "hyprctl" && args[1][1] === "activewindow")
      return JSON.stringify({
        pid: process.pid + 42,
        address: "0x123",
        xwayland: false,
      });
    calls.push(args);
    return "ok";
  });
  const { signal } = new AbortController();
  await driver.move({ x: -42, y: 55 });
  await driver.type("--help $(id)", signal);
  await driver.press("primary+shift+v");
  await driver.click({}, "left", 2);
  await driver.scroll(-600);
  await assert.rejects(driver.move({ x: "0);", y: 20 }));
  assert.deepEqual(calls, [
    ["hyprctl", ["dispatch", "hl.dsp.cursor.move({ x = -42, y = 55 })"]],
    ["wtype", ["-"], "--help $(id)", signal],
    [
      "wtype",
      ["-M", "ctrl", "-M", "shift", "-k", "v", "-m", "shift", "-m", "ctrl"],
    ],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "scroll", "-6", "0"]],
  ]);
});
test("meta maps to logo for wtype on Hyprland", async () => {
  const hyprCalls = [];
  const hyprDriver = linux(hypr, async (...args) => {
    hyprCalls.push(args);
    return "ok";
  });
  await hyprDriver.press("meta+shift+enter");
  assert.deepEqual(hyprCalls, [
    [
      "wtype",
      [
        "-M",
        "logo",
        "-M",
        "shift",
        "-k",
        "Return",
        "-m",
        "shift",
        "-m",
        "logo",
      ],
    ],
  ]);
});

test("Hyprland rechecks the native target after a slow final guard", async () => {
  const { signal } = new AbortController();
  const native = { pid: process.pid + 32, address: "0x123", xwayland: false };
  let focus = native;
  const sent = [];
  const driver = linux(hypr, async (file, args, text) => {
    if (file === "hyprctl") return JSON.stringify(focus);
    sent.push([file, text]);
  });
  const expected = await driver.keyboardTarget(signal);
  await assert.rejects(
    driver.type("a", signal, expected, async () => {
      focus = { ...native, address: "0x124" };
    }),
    /target changed/,
  );
  await assert.rejects(
    driver.press("enter", signal, expected),
    /target changed/,
  );
  assert.deepEqual(sent, []);
});
// Put harmless stand-ins on an otherwise empty PATH, so no real app opens.
async function opened(t, name, installed, env, mode = 0o755) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-apps-"));
  const before = process.env.PATH;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const bin of installed)
    fs.writeFileSync(
      path.join(dir, bin),
      `#!/bin/sh\necho ${bin} >> "${dir}/log"\n`,
      { mode },
    );
  process.env.PATH = dir;
  try {
    await linux(env).launch(name);
  } finally {
    process.env.PATH = before;
  }
  const log = path.join(dir, "log");
  for (let i = 0; i < 100 && !fs.existsSync(log); i++) await delay(20);
  await delay(50);
  return fs.readFileSync(log, "utf8").trim().split("\n");
}
const posix = { skip: process.platform === "win32" };
const plasma = { DISPLAY: ":1", WAYLAND_DISPLAY: "wayland-0" };
test(
  "Linux opens the Chrome or Chromium that is installed, once",
  posix,
  async (t) => {
    for (const [installed, expected] of [
      [["google-chrome-stable", "google-chrome"], "google-chrome-stable"],
      [["google-chrome"], "google-chrome"],
      [["chromium"], "chromium"],
      [["chromium-browser"], "chromium-browser"],
      [["chromium", "google-chrome-stable"], "google-chrome-stable"],
    ])
      for (const env of [plasma, hypr])
        assert.deepEqual(await opened(t, "chrome", installed, env), [expected]);
  },
);
test(
  "Linux never opens another app when Chrome is missing or can't start",
  posix,
  async (t) => {
    await assert.rejects(opened(t, "chrome", ["firefox"], plasma), {
      message: "Could not open chromium. Is it installed?",
    });
    // A program that exists but fails isn't a reason to start a different one.
    await assert.rejects(
      opened(t, "chrome", ["google-chrome-stable"], plasma, 0o644),
      { message: "Could not open google-chrome-stable. Is it installed?" },
    );
  },
);
test("Linux opens the settings of the desktop in use", posix, async (t) => {
  const all = [
    "gnome-control-center",
    "systemsettings",
    "cinnamon-settings",
    "xfce4-settings-manager",
    "mate-control-center",
    "omarchy-menu",
  ];
  for (const [desktop, expected] of [
    ["ubuntu:GNOME", "gnome-control-center"],
    ["KDE", "systemsettings"],
    ["X-Cinnamon", "cinnamon-settings"],
    ["XFCE", "xfce4-settings-manager"],
    ["MATE", "mate-control-center"],
    [undefined, "gnome-control-center"],
    ["constructor", "gnome-control-center"],
  ])
    assert.deepEqual(
      await opened(t, "settings", all, {
        ...plasma,
        XDG_CURRENT_DESKTOP: desktop,
      }),
      [expected],
    );
  assert.deepEqual(await opened(t, "settings", all, hypr), ["omarchy-menu"]);
});
