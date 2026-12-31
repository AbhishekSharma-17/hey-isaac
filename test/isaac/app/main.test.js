const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { only, uses } = require("../../../app/isaac/main");
const { functions, isKnown, later } = require("../../../app/isaac/platform");
const { computer } = require("../pretend/computer");
const { main } = require("../../../package.json");

const root = join(__dirname, "../../..");
const all = [...functions, ...later];

test("only Eyes can see, and only the gate and Commands can act", () => {
  const acts =
    /^(?:press|type|keys|pointer|setText|selectText|scroll|media|menu|clipboard|files|tabs|calendar|reminders|windows\.arrange|volume|program(?!\.owns$)|askPermission|door|apps\.open|apps\.toFront)/;
  for (const [part, names] of Object.entries(uses)) {
    for (const name of names) assert.ok(all.includes(name), `${part}: ${name}`);
    if (part !== "eyes")
      assert.ok(!names.some((n) => /^(?:capture|findWords)$/.test(n)), part);
    if (!["gate", "commands"].includes(part))
      assert.deepEqual(
        names.filter((n) => acts.test(n)),
        [],
        part,
      );
  }
  // Only main.js opens the door and shows the system's question.
  for (const [part, names] of Object.entries(uses))
    assert.ok(!names.some((n) => /^(?:door|askPermission)$/.test(n)), part);
  assert.ok(!uses.gate.includes("program.startAsAdmin"));
  assert.ok(uses.commands.every((name) => name.startsWith("program.")));
});

test("PWD-7 only the logins can reach the saved logins, and only the gate can have one filled in", () => {
  for (const [part, names] of Object.entries(uses))
    assert.equal(
      names.some((n) => n.startsWith("logins.")),
      part === "logins",
      part,
    );
  assert.deepEqual(uses.logins, [
    "lockState",
    ...later.filter((n) => n.startsWith("logins.")),
  ]);
  const text = readFileSync(join(root, "app/isaac/main.js"), "utf8");
  assert.deepEqual(text.match(/"fill"/g), ['"fill"']); // in withLogins.gate
});

test("a part gets no function of the computer that it wasn't given", async () => {
  const mac = computer();
  const eyes = only(mac, uses.eyes);
  assert.equal(typeof eyes.capture, "function");
  assert.equal(eyes.press, undefined);
  assert.equal(eyes.apps.open, undefined);
  assert.equal(eyes.supports("press"), false);
  assert.equal(eyes.supports("capture"), true);
  assert.equal((await eyes.apps.front()).name, "Demo");
});

// A pretend computer has everything, so only this sees that the real one is cut down.
test("a part was given every function of the computer that its code calls", () => {
  const folders = {
    ...Object.fromEntries(Object.keys(uses).map((p) => [p, p])),
  };
  folders.gate = "hands";
  for (const [part, folder] of Object.entries(folders)) {
    const at = join(root, "app/isaac", folder);
    const code = readdirSync(at)
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(join(at, file), "utf8"))
      .join("\n");
    const calls = code.matchAll(/\bcomputer\??\.(\w+)(?:\??\.(\w+))?/g);
    for (const [, group, inner] of calls) {
      const name = [`${group}.${inner}`, group].find((n) => all.includes(n));
      if (["on", "supports"].includes(group) || !name) continue;
      assert.ok(uses[part].includes(name), `${part} calls ${name}`);
    }
  }
});

test("PLT-2 the Mac and Linux with X11 start the new program", () => {
  assert.equal(main, "app/start.js");
  const text = readFileSync(join(root, main), "utf8");
  for (const [, file] of text.matchAll(/require\("(\..+?)"\)/g)) {
    const at = join(root, "app", file);
    assert.ok(existsSync(at + ".js") || existsSync(at), file);
  }
  assert.match(text, /isKnown\(\)/);
  const x11 = { DISPLAY: ":1", XDG_SESSION_TYPE: "x11" };
  const wayland = { DISPLAY: ":1", WAYLAND_DISPLAY: "wayland-0" };
  assert.equal(isKnown("darwin", {}), true);
  assert.equal(isKnown("linux", x11), true);
  assert.equal(isKnown("linux", { DISPLAY: ":1" }), true);
  for (const [platform, env] of [
    ["linux", {}],
    ["linux", wayland],
    ["linux", { DISPLAY: ":1", XDG_SESSION_TYPE: "wayland" }],
    ["win32", x11],
  ])
    assert.equal(isKnown(platform, env), false, JSON.stringify(env));
});
