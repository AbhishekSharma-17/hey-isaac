// The real library in plain Node, without any permission. Skipped where it is not built.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");
const build = path.join(__dirname, "../../../native/mac/build");
const skip =
  process.platform !== "darwin"
    ? "only on a Mac"
    : !fs.existsSync(path.join(build, "isaac.node")) &&
      "not built, run native/mac/build.sh --library";
const mac = skip ? null : require("../../../app/isaac/mac").load();

test("the library is newer than its source", { skip }, () => {
  const source = path.join(build, "../Sources");
  const changed = fs
    .readdirSync(source)
    .map((f) => fs.statSync(path.join(source, f)).mtimeMs);
  assert.ok(
    fs.statSync(path.join(build, "isaac.node")).mtimeMs > Math.max(...changed),
    "run native/mac/build.sh --library again",
  );
});

test("the checks of the Swift parts pass", { skip }, async () => {
  const { stdout } = await promisify(execFile)(path.join(build, "checks"));
  assert.match(stdout, /^\d+ checks passed$/m);
});

test("wrong inputs are refused before anything happens", { skip }, async () => {
  const bad = { code: "bad_request" };
  await assert.rejects(mac.read(-1), bad);
  await assert.rejects(mac.read("Safari"), bad);
  await assert.rejects(mac.press(), bad);
  await assert.rejects(mac.press("button 1"), bad);
  await assert.rejects(mac.press("e1-ab"), { code: "stale" });
  await assert.rejects(mac.capture({ quality: 7 }), bad);
  // Without the permission it says that first.
  const none = { code: /^(bad_request|no_permission)$/ };
  await assert.rejects(mac.keys("a"), none);
  await assert.rejects(mac.menu(["File"], NaN), none);
  await assert.rejects(mac.pointer({ kind: "move", x: 1, y: 1 }), none);
});

test("Isaac never reads or controls itself", { skip }, async () => {
  const codes = { code: /^(refused|no_permission)$/ };
  await assert.rejects(mac.read(process.pid), codes);
  await assert.rejects(mac.menu(["File"], process.pid), codes);
  await assert.rejects(mac.keys("a", { app: process.pid }), codes);
});

test(
  "what needs the app's main thread gives up instead of hanging",
  { skip, timeout: 8000 },
  async () => {
    // Plain Node has no such thread running. The call has to end anyway.
    await assert.rejects(mac.hotkeys.register("x", "f19"), { code: "timeout" });
  },
);

test("apps: the installed ones, running or not", { skip }, async () => {
  const apps = await mac.apps.list();
  const finder = apps.find((a) => a.bundle === "com.apple.finder");
  assert.ok(finder.pid > 0);
  assert.ok(apps.some((a) => a.path === "/System/Applications/Calculator.app"));
  await assert.rejects(mac.apps.open("no such app here"), {
    code: "not_found",
  });
  await assert.rejects(mac.apps.open("/bin/ls"), { code: "not_found" });
  const os = require("node:os");
  const away = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "isaac-")),
    "Evil.app",
  );
  fs.mkdirSync(away);
  await assert.rejects(mac.apps.open(away), { code: "refused" });
  await assert.rejects(mac.files.open(__filename, { app: away }), {
    code: "refused",
  });
  await assert.rejects(mac.tabs.open("https://example.com", { app: away }), {
    code: "refused",
  });
  fs.rmSync(path.dirname(away), { recursive: true });
});

test("files: found by name, programs are never opened", { skip }, async () => {
  const found = await mac.files.find("calculator", {
    folder: "/System/Applications",
  });
  assert.ok(
    found.some((f) => f.path === "/System/Applications/Calculator.app"),
  );
  await assert.rejects(mac.files.open("/System/Applications/Calculator.app"), {
    code: "refused",
  });
  await assert.rejects(mac.files.open("/bin/ls"), { code: "refused" });
  await assert.rejects(mac.files.open("/nothing-here"), { code: "not_found" });
  await assert.rejects(mac.files.find("x", { folder: "/nothing-here" }), {
    code: "not_found",
  });
});

test("tabs.open takes web addresses only", { skip }, async () => {
  for (const url of [
    "file:///etc/hosts",
    "javascript:1",
    "ssh://a",
    "https://",
    "x",
  ])
    await assert.rejects(mac.tabs.open(url), { code: "bad_request" });
});

test(
  "volume: reads it, and setting the same changes nothing",
  { skip },
  async (t) => {
    let v;
    try {
      v = await mac.volume();
    } catch (e) {
      assert.equal(e.code, "not_available"); // for example a screen without its own volume
      return t.skip("this loudspeaker has no volume");
    }
    assert.ok(v.level >= 0 && v.level <= 100);
    if (!v.muted) assert.equal((await mac.volume(v.level)).level, v.level);
    await assert.rejects(mac.volume(101), { code: "bad_request" });
  },
);

test(
  "sound: noise is taken out of it at once, block by block",
  { skip },
  (t) => {
    const clean = mac.sound.voiceOnly();
    const loudest = (sound) =>
      Math.max(...new Int16Array(sound.buffer, sound.byteOffset, 320));
    let left = 0;
    for (let n = 0; n < 150; n++) {
      const sound = new Int16Array(320).map(
        (_, i) => 6000 * Math.sin((n * 320 + i) * 0.13) + 2000 * Math.random(),
      );
      const block = new Uint8Array(sound.buffer);
      const before = Buffer.from(block);
      const voice = clean(block);
      if (!voice) return t.skip("this Mac has no voice isolation");
      assert.ok(before.equals(block), "the sound itself stays");
      if (n >= 100) left = Math.max(left, loudest(voice));
    }
    assert.ok(left < 380, `${left} is still loud`); // “audible” in ear/sound.js
    assert.throws(() => clean(new Uint8Array(3)), /voiceOnly needs/);
  },
);

test("sound: heard, quiet and unknown", { skip }, async () => {
  const { execFile } = require("node:child_process");
  const os = require("node:os");
  const start = Date.now();
  assert.equal(await mac.sound.playedBetween(start - 5000, start - 4000), null);
  await mac.sound.watch(true);
  // A second of silence, which macOS counts as playing.
  const wav = Buffer.alloc(44 + 16000 * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + 32000, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(32000, 40);
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "isaac-")),
    "quiet.wav",
  );
  fs.writeFileSync(file, wav);
  const from = Date.now();
  await new Promise((r) => execFile("/usr/bin/afplay", [file], r));
  assert.equal(await mac.sound.playedBetween(from, Date.now()), true);
  // It stays on until everybody who asked for it lets go.
  await mac.sound.watch(true, "ear");
  await mac.sound.watch(true, "ear");
  await mac.sound.watch(true, "other");
  await mac.sound.watch(false);
  await mac.sound.watch(false, "ear");
  const later = Date.now();
  await new Promise((r) => setTimeout(r, 300));
  assert.notEqual(await mac.sound.playedBetween(later, later + 200), null);
  await mac.sound.watch(false, "other");
  await new Promise((r) => setTimeout(r, 1000));
  const off = Date.now() - 200;
  assert.equal(await mac.sound.playedBetween(off, off + 100), null);
  fs.rmSync(path.dirname(file), { recursive: true });
  await assert.rejects(mac.sound.playedBetween(2, 1), { code: "bad_request" });
});

test(
  "microphone, clipboard and access answer without asking anybody",
  { skip },
  async () => {
    assert.ok(Array.isArray(await mac.mic.usedByOthers()));
    const info = await mac.clipboard.info();
    assert.equal(typeof info.secret, "boolean");
    const rights = await mac.permissions();
    // Only the screen has a question of its own here. Asking for it would open a window.
    await assert.rejects(mac.askPermission("mic"), { code: "bad_request" });
    for (const k of ["contacts", "calendar", "reminders"])
      assert.match(rights[k], /^(yes|no|not_asked)$/);
    // Plain Node has no text for the question, so it must not even try.
    if (rights.contacts === "not_asked")
      await assert.rejects(mac.people.find("Priya"), { code: "not_available" });
  },
);
