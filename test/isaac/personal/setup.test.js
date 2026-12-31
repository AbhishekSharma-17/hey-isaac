// Setup and the shortcut, without a desktop.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { runInNewContext } = require("node:vm");
const {
  Hotkey,
  parse,
  labels,
  conflict,
} = require("../../../app/isaac/ear/hotkey");
const { trouble, unanswered } = require("../../../app/isaac/brains/trouble");
const { setOption } = require("../../../app/isaac/personal/options");

const tr = (text, values = {}) =>
  text.replace(/\{(\w+)\}/g, (_, name) => values[name]);

function keyboard(taken = []) {
  const held = new Map();
  return {
    held,
    register: (key, fn) =>
      !taken.includes(key) && !held.has(key) && !!held.set(key, fn),
    unregister: (key) => held.delete(key),
    isRegistered: (key) => held.has(key),
  };
}
const apple = (hotkeys) => async () => ({
  stdout: JSON.stringify({ AppleSymbolicHotKeys: hotkeys }),
});

test("a shortcut needs a key that ordinary typing doesn't use", () => {
  for (const value of ["Control+Space", "Alt+F5", "Shift+F5", "Alt+Shift+K"])
    assert.ok(parse(value, "darwin"), value);
  for (const value of [
    "Space",
    "Shift+A",
    "Control",
    "Control+Control+A",
    "Control+Escape",
    "Super+A",
    "rm -rf",
    null,
  ])
    assert.equal(parse(value, "darwin"), null, String(value));
  assert.equal(parse("Super+A", "win32"), null);
  assert.deepEqual(labels("Control+Alt+Space", "darwin"), ["⌃", "⌥", "Space"]);
  assert.deepEqual(labels("Control+Space", "win32"), ["Ctrl", "Space"]);
});

test("typing a capital F never opens Isaac, but Shift with a function key can", async () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    assert.equal(parse("Shift+F", platform), null);
    assert.ok(parse("Control+Shift+F", platform));
    for (let i = 1; i <= 24; i++) assert.ok(parse("Shift+F" + i, platform));
    for (const key of ["F0", "F25", "FF", "A", "1", "Space"])
      assert.equal(parse("Shift+" + key, platform), null);
    const keys = keyboard();
    const hotkey = new Hotkey(keys, () => {}, { platform, run: apple({}) });
    assert.equal(await hotkey.start("Shift+F"), "Control+Space");
    hotkey.pause();
    assert.equal((await hotkey.change("Shift+F")).error, "unsuitable");
    assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  }
});

test("keys that macOS keeps for itself are never offered", async () => {
  const used = (id, mask) => ({
    [id]: { enabled: true, value: { parameters: [32, 49, mask] } },
  });
  const control = 1 << 18;
  assert.equal(
    await conflict("Control+Space", "darwin", apple(used(60, control))),
    "input",
  );
  assert.equal(await conflict("Control+Space", "darwin", apple({})), null);
  assert.equal(
    await conflict("Command+Space", "darwin", apple({})),
    "Spotlight",
  );
  const run = apple(used(60, control));
  const hotkey = new Hotkey(keyboard(), () => {}, { platform: "darwin", run });
  assert.equal(await hotkey.start(), "Alt+Space");
});

test("changing the shortcut keeps the old one until the new one works", async () => {
  const keys = keyboard(["Control+K"]);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  assert.equal(await hotkey.start(), "Control+Space");
  hotkey.pause();
  assert.equal(keys.held.size, 0);
  assert.deepEqual(await hotkey.change("Control+K"), {
    error: "taken",
    owner: null,
  });
  assert.ok(keys.held.has("Control+Space"));
  assert.equal((await hotkey.change("Space")).error, "unsuitable");
  assert.deepEqual(await hotkey.change("Alt+J"), { value: "Alt+J" });
  assert.deepEqual([...keys.held.keys()], ["Alt+J"]);
  // A saved shortcut that another app took falls back, and says so.
  const other = new Hotkey(keyboard(["Alt+J"]), () => {}, {
    platform: "win32",
  });
  assert.equal(await other.start("Alt+J"), "Control+Space");
  assert.equal(other.lost, true);
});

test("a replacement shortcut must register and save before it takes over", async () => {
  const keys = keyboard(["Control+K"]);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  let saved = await hotkey.start("Control+Space");
  const writes = [];
  const save = (value) => {
    writes.push([value, ...keys.held.keys()]);
    if (value === "Alt+J") throw Error("Cannot write sample settings");
    saved = value;
  };
  hotkey.pause();
  assert.equal((await hotkey.change("Control+K", save)).error, "taken");
  assert.deepEqual(writes, []);
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  hotkey.pause();
  assert.equal((await hotkey.change("Alt+J", save)).error, "unsaved");
  assert.deepEqual(writes, [["Alt+J", "Control+Space", "Alt+J"]]);
  assert.equal(saved, "Control+Space");
  assert.equal(hotkey.current, saved);
  assert.deepEqual([...keys.held.keys()], [saved]);
  hotkey.pause();
  assert.deepEqual(await hotkey.change("Alt+K", save), { value: "Alt+K" });
  assert.equal(saved, "Alt+K");
  assert.deepEqual([...keys.held.keys()], [saved]);
});

test("a failed save keeps the same shortcut but never claims an unavailable one", async () => {
  const taken = [];
  const keys = keyboard(taken);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  const fail = () => {
    throw Error("Cannot write sample settings");
  };
  await hotkey.start("Control+Space");
  hotkey.pause();
  assert.equal((await hotkey.change("Control+Space", fail)).error, "unsaved");
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  hotkey.pause();
  taken.push("Control+Space");
  assert.equal((await hotkey.change("Alt+J", fail)).error, "unsaved");
  assert.equal(keys.held.size, 0);
  assert.equal(hotkey.current, null);
  assert.equal(hotkey.lost, true);
});

test("cancelling a recording forgets a registration another app took", async () => {
  const taken = [];
  const keys = keyboard(taken);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  await hotkey.start("Control+Space");
  hotkey.pause();
  taken.push("Control+Space");
  hotkey.resume();
  assert.equal(hotkey.current, null);
  assert.equal(keys.held.size, 0);
});

// Exercise the real Settings buttons and key listener with a fake keyboard.
async function shortcutPage(platform = "win32", save) {
  const keys = keyboard();
  const hotkey = new Hotkey(keys, () => {}, { platform, run: apple({}) });
  await hotkey.start("Control+Space");
  const actions = [];
  const buttons = {};
  const tips = [];
  const listeners = new Map();
  const node = {
    append() {},
    addEventListener() {},
    replaceChildren() {},
    focus() {},
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 0, bottom: 42 }),
    querySelector: () => node,
    classList: { toggle() {}, remove() {} },
  };
  const page = {
    window: {
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name) => listeners.delete(name),
    },
    prefs: { platform, shortcutKeys: labels(hotkey.current, platform) },
    panel: node,
    input: node,
    $: () => node,
    h: () => node,
    tip: (text) => {
      tips.push(text);
      return node;
    },
    caps: () => node,
    two: () => node,
    btn: (_, label, fn) => (buttons[label] = fn),
    round: (_, label, icon, fn) => (buttons[label] = fn),
    tr,
    refresh() {},
    closeSheet() {},
    fail: assert.fail,
    sky: {
      async invoke(channel, action, value) {
        if (channel === "settings") return new Promise(() => {});
        assert.equal(channel, "shortcut");
        actions.push(action);
        if (action === "record") return hotkey.pause();
        if (action === "cancel") return hotkey.resume();
        if (action === "change") return hotkey.change(value, save);
        assert.fail(action);
      },
    },
  };
  runInNewContext(
    fs.readFileSync(
      require.resolve("../../../app/isaac/personal/settings"),
      "utf8",
    ),
    page,
  );
  page.openSettings("shortcut");
  const press = (code, modifiers = { altKey: true }) =>
    listeners.get("keydown")({
      code,
      ...modifiers,
      preventDefault() {},
      stopPropagation() {},
    });
  return { buttons, press, keys, actions, listeners, tips };
}
test("a rejected shortcut names keys on the same keyboard as the recorder", async () => {
  for (const platform of ["win32", "linux", "darwin"]) {
    const { buttons, press, keys, tips } = await shortcutPage(platform);
    await buttons.Change();
    const hint = tips.at(-1);
    await press("KeyA", { shiftKey: true });
    if (platform === "darwin") {
      assert.equal(
        tips.at(-1),
        "Hold Control, Option or Command and press another key with it.",
      );
    } else {
      assert.equal(hint, "Use Ctrl or Alt with another key.");
      assert.equal(tips.at(-1), hint);
    }
    if (platform === "win32") {
      await buttons["Try again"]();
      await press("KeyK", { metaKey: true });
      assert.equal(tips.at(-1), hint);
    }
    assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  }
});
test("a failed shortcut save offers the old keys without blaming the keyboard", async () => {
  const { buttons, press, keys, tips } = await shortcutPage("win32", () => {
    throw Error("Cannot write sample settings");
  });
  await buttons.Change();
  await press("KeyJ");
  assert.equal(tips.at(-1), "That didn’t work");
  buttons["Keep Ctrl Space"]();
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
});
test("leaving shortcut recording resumes the old keys without saving", async () => {
  for (const exit of ["Back", "Cancel", "Escape", "Close"]) {
    const { buttons, press, keys, actions, listeners } = await shortcutPage();
    await buttons.Change();
    assert.equal(keys.held.size, 0);
    if (exit === "Escape") await press(exit);
    else buttons[exit]();
    if (exit !== "Close") buttons.Close();
    assert.deepEqual([...keys.held.keys()], ["Control+Space"], exit);
    assert.deepEqual(actions, ["record", "cancel"], exit);
    assert(!listeners.has("keydown"));
  }
});
test("closing Settings while recording starts cannot leave the shortcut paused", async () => {
  const { buttons, keys, actions, listeners } = await shortcutPage();
  const opening = buttons.Change();
  buttons.Close();
  await opening;
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  assert.deepEqual(actions, ["record", "cancel"]);
  assert(!listeners.has("keydown"));
});
test("saving replacement keys ends shortcut recording without cancelling", async () => {
  const { buttons, press, keys, actions, listeners } = await shortcutPage();
  await buttons.Change();
  await press("KeyJ");
  buttons.Close();
  assert.deepEqual([...keys.held.keys()], ["Alt+J"]);
  assert.deepEqual(actions, ["record", "change"]);
  assert(!listeners.has("keydown"));
});

test("every problem names a way forward", () => {
  const ask = (message, connection = "openai") =>
    trouble(message, { connection, platform: "darwin", tr });
  for (const [message, connection, id, act] of [
    ["Check your microphone", "openai", "microphone", "mic"],
    ["Allow Accessibility in Settings", "openai", "access", "setup:access"],
    ["usage limit reached", "openai", "limit", "setup:ai"],
    ["Check your OpenAI API key.", "openai", "key", "setup:key"],
    ["fetch failed", "openai", "offline", "retry"],
    ["fetch failed", "custom", "server", "retry"],
    ["Local server timed out", "custom", "server", "retry"],
    ["Connection refused", "custom", "server", "retry"],
    // What the AI did wrong is for the AI. People get normal words.
    ["Invalid region", "google", "unusable", "retry"],
    ["Expected 1–8 actions", "openai", "unusable", "retry"],
    // This can also be what somebody asked for.
    ["Unsupported app", "custom", "impossible", "retry"],
    ["The model sent an invalid response.", "openai", "unusable", "retry"],
    ["No answer from this model.", "openrouter", "unusable", "retry"],
    ["Missing screen image.", "openai", "unseen", "retry"],
    ["No screen image from the desktop.", "google", "unseen", "retry"],
    ["Something else", "openai", "other", "retry"],
  ]) {
    const page = ask(message, connection);
    assert.equal(page.id, id, message);
    assert.equal(page.right.act, act, message);
    assert.ok(page.left.label && page.title && page.text);
    assert.doesNotMatch(page.title + page.text, /\{|undefined/);
  }
  // After “no”, trying again asks the question again. It never just acts.
  assert.equal(unanswered("no", "send", tr).title, "Not sent");
  assert.equal(unanswered("timeout", "pay", tr).right.act, "carry");
});

test("a window can only store the settings it is meant to change", () => {
  assert.equal(setOption({}, "reviewMode", "all").reviewMode, "all");
  assert.equal(setOption({ a: 1 }, "show", "dock").a, 1);
  for (const [name, value] of [
    ["reviewMode", "clicks"],
    ["onboarded", true],
    ["secret", "x"],
    ["__proto__", {}],
    ["voice", "yes"],
    ["preferences", "x".repeat(3001)],
    ["setupStep", "../x"],
  ])
    assert.throws(() => setOption({}, name, value), undefined, name);
});
