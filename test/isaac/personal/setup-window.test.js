const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

// Only the window events matter here, so Electron itself isn't needed.
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === "electron" ? {} : load.call(this, name, ...rest);
};
const { whenDrawn } = require("../../../app/isaac/personal/setup-window");
Module._load = load;

function renderSetup(prefs, invoke) {
  const { readFileSync } = require("node:fs");
  const { runInNewContext } = require("node:vm");
  const page = {
    append() {},
    replaceChildren() {},
    querySelector() {
      return context.headingNode;
    },
    classList: { toggle() {} },
    style: {},
  };
  const context = {
    headingNode: { focus() {} },
    sent: [],
    document: { getElementById: () => page },
    window: {
      addEventListener(event, fn) {
        this[event] = fn;
      },
    },
    Sky: class {
      climb() {}
    },
    draw() {},
    tr: (s) => s,
    reason: (error) => error.message,
    words() {},
    round() {},
    h(tag, props, value) {
      if (tag.startsWith("h1.")) context.heading = value;
      if (tag === "button.link")
        return (context.link = { ...props, textContent: value });
      return {
        getBoundingClientRect() {},
        querySelector: () => ({}),
        firstChild: {},
        lastChild: {},
        style: {},
      };
    },
    btn(kind, textContent, onclick, props) {
      return (context.button = { textContent, onclick, focus() {}, ...props });
    },
    sky: {
      on(fn) {
        context.emit = fn;
      },
      send(...args) {
        context.sent.push(args);
      },
      invoke,
    },
  };
  const source = readFileSync(
    require.resolve("../../../app/isaac/personal/setup.js"),
    "utf8",
  );
  runInNewContext(source, context);
  context.emit("prefs", prefs);
  return context;
}

test("an older key check cannot clear the new key or advance setup", async () => {
  const checks = [];
  const prefs = { platform: "win32", onboarded: true };
  const page = renderSetup(prefs, (name) => {
    if (name !== "connect") return new Promise(() => {});
    const pending = Promise.withResolvers();
    checks.push(pending);
    return pending.promise;
  });
  const element = page.h;
  Object.assign(page, require("../../../app/isaac/brains/ai"), {
    safe() {},
    choices() {},
    h(tag, ...args) {
      const node = element(tag, ...args);
      node.replaceChildren = () => {};
      if (tag === "input.field")
        page.field = Object.assign(node, { value: "" });
      return node;
    },
  });
  page.emit("go", "key");
  const submit = (key) => {
    page.field.value = key;
    page.field.oninput();
    assert.equal(page.button.disabled, false);
    return page.button.onclick();
  };
  const first = submit("sk-proj-synthetic-first");
  const second = submit("sk-proj-synthetic-second");
  checks[0].resolve(null);
  await first;
  assert.deepEqual(page.sent, [["step", "key"]]);
  assert.equal(page.field.value, "sk-proj-synthetic-second");
  assert.equal(page.button.disabled, true);
  checks[1].resolve(prefs);
  await second;
  assert.deepEqual(page.sent, [["step", "key"], ["close"]]);
  assert.equal(page.field.value, "");
});

test("the Linux voice setup link opens the Whisper instructions", async () => {
  const { readFileSync } = require("node:fs");
  const requests = [];
  const context = renderSetup(
    { platform: "linux", packagedVoice: false, permissions: {} },
    (name, id) => {
      if (name !== "getKey") return new Promise(() => {});
      requests.push([name, id]);
    },
  );
  context.emit("go", "mic");
  assert.equal(context.link.textContent, "Open the guide");
  await context.link.onclick();
  assert.deepEqual(requests, [["getKey", "voiceGuide"]]);

  const main = readFileSync(require.resolve("../../../app/main"), "utf8");
  const target = main.match(/voiceGuide:\s*"([^"]+)"/)?.[1];
  assert.equal(
    target,
    "https://github.com/AbhishekSharma-17/hey-isaac/blob/main/docs/linux.md#voice",
  );
});

test("Linux setup offers the mic only after a local health check, without starting it", async () => {
  for (const result of ["ready", "absent", "gone", "error"]) {
    const pending = Promise.withResolvers();
    const calls = [];
    const page = renderSetup(
      { platform: "linux", packagedVoice: false, permissions: {} },
      (name, action) => {
        if (name !== "setup" || action === "begin")
          return new Promise(() => {});
        calls.push(action);
        return pending.promise;
      },
    );
    page.emit("go", "mic");
    assert.equal(page.button.disabled, true);
    if (result === "gone") page.emit("go", "access");
    const before = page.button;
    if (result === "error") pending.reject(Error("unavailable"));
    else pending.resolve(result !== "absent");
    await new Promise(setImmediate);
    assert.deepEqual(calls, ["checkWhisper"]);
    if (result === "ready")
      assert.equal(page.button.textContent, "Turn on microphone");
    else {
      assert.equal(page.button, before);
      if (result !== "gone") {
        assert.equal(page.button.textContent, "Type for now");
        assert.equal(page.button.disabled, false);
      }
    }
  }
});

test("after the Linux guide, a ready server offers local voice and still waits for a press", async () => {
  const prefs = { platform: "linux", permissions: {}, voice: false };
  const calls = [];
  const permission = Promise.withResolvers();
  let ready = false;
  const page = renderSetup(prefs, async (name, action, value) => {
    if (name === "settings") return prefs;
    if (name === "setup" && action === "begin") return new Promise(() => {});
    if (name === "setup" && action === "checkWhisper") return ready;
    if (name === "getKey") return;
    calls.push([name, action, value]);
    if (name === "set") return { ...prefs, [action]: value };
    return permission.promise;
  });
  page.emit("go", "mic");
  await new Promise(setImmediate);
  assert.equal(page.button.textContent, "Type for now");
  await page.link.onclick();
  ready = true;
  await page.window.focus();
  await new Promise(setImmediate);
  assert.equal(page.button.textContent, "Turn on microphone");
  assert.deepEqual(calls, []);
  const pressed = page.button.onclick();
  await new Promise(setImmediate);
  assert.deepEqual(calls, [
    ["set", "voice", true],
    ["permissions", "askMic", undefined],
  ]);
  page.emit("go", "access");
  permission.resolve({ mic: "ready" });
  await pressed;
  assert.equal(calls.length, 2);
  assert.equal(page.sent.at(-1)[1], "access");
});

test("both GNOME access rows remember a successful test only on this visit", async () => {
  let fail = false;
  const requests = [];
  const permissions = { input: "test", screen: "test" };
  const context = renderSetup(
    { platform: "linux", gnome: true, permissions },
    async (name, action) => {
      if (name !== "permissions") return new Promise(() => {});
      requests.push(action);
      if (fail) throw Error("Cancelled");
      return permissions;
    },
  );
  for (const row of ["ctl", "scr"]) {
    context.go("access");
    assert.equal(context.button.textContent, "Choose a screen");
    fail = true;
    await context.openAccess(row);
    assert.equal(context.button.textContent, "Continue for now");
    fail = false;
    await context.openAccess(row);
    assert.equal(context.heading, "You’re in control");
    assert.equal(context.button.textContent, "Continue");
    context.go("access", "later");
    assert.equal(context.button.textContent, "Continue for now");
  }
  assert.deepEqual(requests, ["input", "input", "screen", "screen"]);
});

test("Hyprland and X11 setup require a successful screen check on this visit", async () => {
  for (const hypr of [true, false]) {
    let fail = true;
    const requests = [];
    const permissions = { input: "ready", screen: "test" };
    const page = renderSetup(
      { platform: "linux", hypr, gnome: false, permissions },
      async (name, action) => {
        if (name !== "permissions") return new Promise(() => {});
        requests.push(action);
        if (fail) throw Error("No screen");
        return permissions;
      },
    );
    page.go("access");
    await page.button.onclick();
    assert.equal(page.button.textContent, "Continue for now");
    fail = false;
    await page.openAccess("scr");
    assert.equal(page.heading, "You’re in control");
    assert.equal(page.button.textContent, "Continue");
    page.go("access", "later");
    assert.equal(page.button.textContent, "Continue for now");
    permissions.screen = "help";
    await page.openAccess("scr");
    assert.deepEqual(requests, ["screen", "screen", "help"]);
    assert.equal(page.button.textContent, "Continue for now");
  }
});

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const win = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
  });
  const state = { win, shown: 0 };
  whenDrawn(win, () => state.shown++);
  state.drawn = () => win.emit("ready-to-show");
  state.loaded = () => win.webContents.emit("did-finish-load");
  state.later = () => t.mock.timers.tick(5000);
  return state;
}

for (const [name, order] of [
  ["drawn before it loads", ["drawn", "loaded", "later"]],
  ["loaded before it is drawn", ["loaded", "drawn", "later"]],
  ["never drawn", ["loaded", "later"]],
  ["drawn after the fallback", ["loaded", "later", "drawn"]],
])
  test("a setup window " + name + " shows exactly once", (t) => {
    const state = fixture(t);
    for (const step of order) state[step]();
    assert.equal(state.shown, 1);
    assert.equal(state.win.webContents.listenerCount("did-finish-load"), 0);
  });

test("a setup window closed before the fallback stays closed", (t) => {
  const state = fixture(t);
  state.loaded();
  state.win.emit("closed");
  state.later();
  assert.equal(state.shown, 0);
});

test("with no free shortcut, setup names the menu bar on a Mac", () => {
  for (const [platform, place] of [
    ["darwin", "menu bar"],
    ["win32", "tray"],
    ["linux", "tray"],
  ]) {
    const prefs = { platform, shortcutKeys: [], permissions: {} };
    const context = renderSetup(prefs, () => new Promise(() => {}));
    Object.assign(context, require("../../../app/isaac/brains/ai"));
    const live = context.document.getElementById("live");
    context.go("shortcut");
    assert.equal(context.heading, "Open it from the " + place, platform);
    context.go("ready");
    assert.equal(context.heading, "Isaac is ready", platform);
    assert(
      live.textContent.startsWith(
        "Isaac is ready. Open it from the " + place + " whenever you need it.",
      ),
      platform + ": " + live.textContent,
    );
  }
});
