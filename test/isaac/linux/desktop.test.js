// The way to the desktop: its two protocols, the installed apps, files and sound.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const linux = require("../../../app/isaac/linux");
const { createApps, engineOf } = require("../../../app/isaac/linux/apps");
const { decode, encode, openBus } = require("../../../app/isaac/linux/dbus");
const entries = require("../../../app/isaac/linux/entries");
const { createFiles, isProgram } = require("../../../app/isaac/linux/files");
const { choose } = require("../../../app/isaac/linux/menus");
const { createLog, createSound } = require("../../../app/isaac/linux/sound");
const { createWindows } = require("../../../app/isaac/linux/windows");
const { openX11, request } = require("../../../app/isaac/linux/x11");

function folder(t) {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-linux-"));
  t.after(() => fs.rmSync(made, { recursive: true }));
  return made;
}
const call = { mayAct() {}, left: () => 5000 };

test("PLT-2 messages to the desktop come back as they went", () => {
  const types = "ybisa(sas)(oa{sv})td";
  const list = [["a", ["b"]]];
  const about = (value) => ["/x", { k: value }];
  const values = (one) => [7, true, -5, "Zoë 😀", list, one, 2 ** 40, 0.5];
  const bytes = encode(types, values(about(["s", "v"])));
  assert.deepEqual(decode(types, bytes), values(about("v")));
  const cut = encode("as", [["one", "two"]]).subarray(0, 12);
  assert.throws(() => decode("as", cut), RangeError);
  assert.throws(() => decode("(", Buffer.alloc(8)));
});

test(
  "PLT-3 a bus that doesn’t answer or refuses is no answer",
  { skip: process.platform === "win32" },
  async (t) => {
    const place = path.join(folder(t), "bus");
    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => socket.write("REJECTED EXTERNAL\r\n"));
    });
    await new Promise((resolve) => server.listen(place, resolve));
    t.after(() => server.close());
    await assert.rejects(openBus("unix:path=" + place, { uid: 1 }));
    await assert.rejects(openBus("unix:path=" + place + "x", { uid: 1 }));
    await assert.rejects(openBus("tcp:host=example.com", { uid: 1 }));
  },
);

/** An X server that greets, knows one extension and refuses request 99. */
function server() {
  const socket = new EventEmitter();
  let number = 0;
  let isGreeted = false;
  const reply = (kind, change = () => {}) => {
    const message = Buffer.alloc(32);
    message[0] = kind;
    message.writeUInt16LE(number & 0xffff, 2);
    change(message);
    setImmediate(() => socket.emit("data", message));
  };
  socket.destroy = () => {};
  socket.write = (data) => {
    if (!isGreeted) {
      isGreeted = true;
      const hello = Buffer.alloc(8 + 32 + 40);
      hello[0] = 1;
      hello.writeUInt16LE((hello.length - 8) / 4, 6);
      hello[34] = 8;
      hello[35] = 255;
      hello.writeUInt32LE(77, 40); // the root window
      hello.writeUInt16LE(1440, 60);
      // Even when it comes in small pieces.
      setImmediate(() => {
        socket.emit("data", hello.subarray(0, 50));
        socket.emit("data", hello.subarray(50));
      });
      return;
    }
    number++;
    if (data[0] === 98) reply(1, (m) => ((m[8] = 1), (m[9] = 133)));
    if (data[0] === 43) reply(1, (m) => m.writeUInt32LE(5, 8));
    if (data[0] === 99) reply(0, (m) => (m[1] = 3));
  };
  return socket;
}

test("PLT-2 answers of the screen reach the right question", async () => {
  const x = await openX11({ env: { DISPLAY: ":5" }, connect: server });
  assert.deepEqual([x.root, x.width, x.keys], [77, 1440, [8, 255]]);
  const all = [x.ask(request(43, 0)), x.ask(request(99, 0)), x.done()];
  const [focus, refused] = await Promise.allSettled(all);
  assert.equal(focus.value.readUInt32LE(8), 5);
  assert.equal(refused.reason.code, "x11");
  assert.equal(refused.reason.number, 3);
  await x.check(request(12, 0));
  await assert.rejects(x.check(request(99, 0)), { code: "x11" });
  await assert.rejects(x.ask(request(12, 0), 20), { code: "timeout" });
  const waiting = x.ask(request(12, 0));
  x.close();
  await assert.rejects(waiting, { code: "gone" });
  assert.throws(() => x.send(request(43, 0)), { code: "gone" });
});

test("PLT-3 without an X11 screen, or with one far away, it says so", async () => {
  for (const DISPLAY of [undefined, "", "example.com:0", "localhost:10.0"])
    await assert.rejects(linux.createLinux({ env: { DISPLAY } }), {
      code: "not_available",
    });
});

test("PLT-3 what Linux can’t do answers with a sentence", async () => {
  const turns = linux.createTurns({ letGo() {} });
  await assert.rejects(
    turns.run("volume", () => {
      throw Object.assign(Error("pactl is missing"), { code: "not_available" });
    }),
    /pactl is missing/,
  );
  const sound = createSound({ apps: {}, pactl: null });
  assert.equal(sound.hasSound, false);
  await assert.rejects(sound.volume(call, 5), { code: "not_available" });
});

// ---- Apps

test("ACT-1 PLT-2 the menu file of an app is read as the desktop does", () => {
  const text = `[Desktop Entry]
Type=Application
Name=Files
Name[de]=Dateien
Exec=/opt/a\\\\ b "quoted \\"x\\"" %U
# Exec=evil
StartupWMClass=org.files
[Desktop Action new]
Name=New Window
Exec=files --new`;
  const found = entries.parseEntry(text, "de");
  assert.equal(found.name, "Dateien");
  assert.equal(found.english, "Files");
  assert.equal(found.group, "org.files");
  assert.deepEqual(entries.commandOf("files \"a b\" --x='$HOME' %U"), [
    "files",
    "a b",
    "--x='$HOME'",
    "%U",
  ]);
  assert.equal(entries.commandOf('files "never closed'), null);
  assert.equal(entries.parseEntry("[Desktop Entry]\nType=Link\nName=x"), null);
});

const entry = (id, name, more) => ({
  ...{ id, name, english: name, path: `/apps/${id}.desktop` },
  ...{ command: ["/bin/true", "%u"], group: "", ...more },
});
function apps(list, windows = []) {
  return createApps({
    screen: { windows: async () => windows, front: async () => windows[0] },
    entries: { list: async () => list, of: async () => list[0] ?? null },
    env: { PATH: "/usr/bin:/bin" },
  });
}

test("ACT-1 PLT-2 an app is found by its whole name first", async () => {
  const { find, launch } = apps([
    entry("notes", "Notes"),
    entry("notes-pro", "Notes Pro"),
    entry("mail", "Mail"),
    entry("mail2", "Mailbox"),
    entry("top", "Top", { inTerminal: true }),
    entry("old", "Old", { isHidden: true }),
  ]);
  assert.equal((await find("notes")).id, "notes");
  assert.equal((await find("Notes P")).id, "notes-pro");
  await assert.rejects(find("mai"), { code: "ambiguous" });
  await assert.rejects(find("old"), { code: "not_found" });
  await assert.rejects(find("/tmp/evil.desktop"), { code: "refused" });
  await assert.rejects(launch(await find("top"), call), { code: "refused" });
});

test("EYE-3 PLT-2 password managers are known by any of their names", async () => {
  const strange = { id: "x", name: "Safe", command: [], group: "" };
  const { isPrivate } = apps([strange]);
  assert.equal(await isPrivate(1, { group: "KeePassXC", instance: "" }), true);
  assert.equal(await isPrivate(0, { group: "Bitwarden" }), true);
  assert.equal(await isPrivate(0, { group: "Gedit" }), false);
  const { mayTouch } = apps([], [{ pid: 1, group: "1Password", instance: "" }]);
  await assert.rejects(mayTouch(1), { code: "refused" });
  await assert.rejects(mayTouch(process.pid), { code: "refused" });
});

test("ACT-1 PLT-2 “Delete” and “Delete…” are two menu items", () => {
  const items = [
    { name: "Delete…" },
    { name: "Delete" },
    { name: "Save As..." },
  ];
  assert.deepEqual(choose("Delete", items), [items[1]]);
  assert.deepEqual(choose("delete...", items), [items[0]]);
  assert.deepEqual(choose("Save as", items), [items[2]]);
  assert.deepEqual(choose("Sav", items), []);
});

// ---- Files

test("ACT-1 PLT-2 files are found by name, and none that runs is opened", async (t) => {
  const home = folder(t);
  const write = (name, text = "x") =>
    fs.writeFileSync(path.join(home, name), text);
  fs.mkdirSync(path.join(home, "Café Menüs"));
  fs.mkdirSync(path.join(home, ".hidden"));
  write("Café Menüs/Menu final.pdf");
  write(".hidden/menu.pdf");
  write("menu.txt");
  write("setup", "\x7fELF");
  write("script", "#!/bin/sh");
  write("tool.AppImage");
  const files = createFiles({ apps: {}, env: {} });
  const find = async (words, options) =>
    (await files.find(call, words, { folder: home, ...options })).map(
      (f) => f.name,
    );
  assert.deepEqual((await find("menu")).toSorted(), [
    "Café Menüs",
    "Menu final.pdf",
    "menu.txt",
  ]);
  assert.deepEqual(await find("cafe", { kind: "folder" }), ["Café Menüs"]);
  assert.deepEqual(await find("", { kind: "pdf" }), ["Menu final.pdf"]);
  await assert.rejects(find(""), { code: "bad_request" });
  for (const name of ["setup", "script", "tool.AppImage"]) {
    assert.equal(await isProgram(path.join(home, name)), true, name);
    await assert.rejects(files.open(call, path.join(home, name)), {
      code: "refused",
    });
  }
  assert.equal(await isProgram(path.join(home, "menu.txt")), false);
});

test("ACT-1 PLT-2 a file manager that may have shown the file is not asked twice", async (t) => {
  const file = path.join(folder(t), "a.txt");
  fs.writeFileSync(file, "x");
  const showing = async (code) => {
    const opened = [];
    const files = createFiles({
      apps: { launch: async (_, __, what) => opened.push(...what) },
      env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: "unix:path=/bus" },
      connect: async () => ({
        ask: async (name) => [name === "NameHasOwner" || []],
        call: async () => {
          throw Object.assign(Error(code), { code });
        },
        close() {},
      }),
    });
    const one = { ...call };
    const error = await files.show(one, file).then(
      () => null,
      (e) => e,
    );
    return { sent: one.sent, code: error?.code, opened };
  };
  // It took too long, so nobody knows: the turn counter makes “unsure” of it.
  assert.deepEqual(await showing("timeout"), {
    sent: true,
    code: "timeout",
    opened: [],
  });
  const unknown = "org.freedesktop.DBus.Error.UnknownMethod";
  if (process.platform !== "linux") return; // xdg-open
  const other = await showing(unknown).catch((e) => e);
  assert.notEqual(other.code, unknown);
});

/** A stop that comes with the first thing that is done. */
const stopping = () => {
  let isOver = false;
  return {
    stop: () => (isOver = true),
    mayAct() {
      if (isOver) throw Object.assign(Error("stopped"), { code: "stopped" });
    },
    left: () => 5000,
  };
};

test("CTL-1 PLT-2 a stop between two orders holds the second one", async () => {
  const done = [];
  const one = stopping();
  const area = { x: 0, y: 0, w: 1000, h: 800 };
  const window = { id: 5, pid: 7, ...area, w: 300, h: 200 };
  const windows = createWindows({
    apps: { mayTouch: async () => {} },
    screen: {
      windows: async () => [window],
      windowsOf: async () => [window],
      workAreas: async () => [area],
      unlock: async () => done.push("unlock") && one.stop(),
      move: async () => done.push("move"),
    },
  });
  await assert.rejects(windows.arrange(one, { app: 7, how: "left" }), {
    code: "stopped",
  });
  assert.deepEqual(done, ["unlock"]);

  const two = stopping();
  const orders = [];
  const sound = createSound({
    apps: {},
    pactl: "/pactl",
    exec: async (_, [what]) => {
      if (what.startsWith("set")) orders.push(what);
      if (what === "set-sink-volume") two.stop();
      return what === "get-sink-mute" ? "Mute: yes" : "Volume: 40%";
    },
  });
  await assert.rejects(sound.volume(two, 60), { code: "stopped" });
  assert.deepEqual(orders, ["set-sink-volume"]);
});

// ---- Programs in a sandbox

test("EYE-4 PLT-2 a browser is known by its files, also inside a sandbox", async (t) => {
  const root = folder(t);
  const has = (name, ...files) => {
    fs.mkdirSync(path.join(root, "app", name), { recursive: true });
    for (const file of files)
      fs.writeFileSync(path.join(root, "app", name, file), "");
  };
  has("firefox", "libxul.so");
  has("chrome", "icudtl.dat", "resources.pak");
  has("editor", "editor");
  assert.equal(engineOf("/app/firefox/firefox", root), "gecko");
  assert.equal(engineOf("/app/chrome/chrome", root), "chromium");
  assert.equal(engineOf("/app/editor/editor", root), null);
  // Nobody may look there, so nobody can say that it shows no web pages.
  assert.throws(() => engineOf("/app/gone/gone", root));
});

test(
  "EYE-4 PLT-2 a process that nobody may look into is unknown and in a sandbox",
  { skip: process.platform !== "linux" || process.getuid() === 0 },
  async () => {
    const called = (bundle) =>
      createApps({
        screen: { windows: async () => [] },
        entries: { of: async () => ({ id: bundle, name: bundle }) },
        me: 0,
      });
    assert.equal(await called("app").engine(1), "unknown");
    assert.equal(await called("app").isSandboxed(1), true);
    assert.equal(await called("app").isSandboxed(process.pid), false);
    assert.equal(await called("app").engine(process.pid), null);
    // A browser without the usual files, like those with WebKit.
    assert.equal(
      await called("org.gnome.Epiphany").engine(process.pid),
      "unknown",
    );
  },
);

// ---- Sound

test("SAF-3 PLT-2 a time that nobody watched is never called quiet", () => {
  const log = createLog();
  assert.equal(log.played(0, 10), null);
  log.note(false, 100);
  assert.equal(log.played(100, 200), false);
  assert.equal(log.played(50, 200), null, "it began too late");
  log.note(true, 300);
  log.note(false, 310);
  assert.equal(log.played(200, 400), true);
  assert.equal(log.played(320, 400), false);
  log.note(null, 500);
  assert.equal(log.played(320, 600), null, "it ended too early");
  log.note(false, 700);
  assert.equal(log.played(450, 800), null, "there is a hole");
});

test("SAF-3 PLT-2 who plays and who listens, without Isaac and without meters", async () => {
  const stream = (pid, name, more = {}, about = {}) => ({
    properties: {
      "application.process.id": String(pid),
      "application.name": name,
      ...about,
    },
    ...more,
  });
  const said = {
    "source-outputs": [
      stream(1, "Meet"),
      stream(2, "Paused", { corked: true }),
      stream(3, "Meter", {}, { "media.role": "abstract" }),
      stream(4, "Isaac"),
    ],
  };
  const sound = createSound({
    apps: { about: async (pid) => ({ pid, name: "Chrome", bundle: "chrome" }) },
    own: (pid) => pid === 4,
    pactl: "/pactl",
    exec: async (_, args) => JSON.stringify(said[args.at(-1)]),
  });
  assert.deepEqual(await sound.listening(), [
    { pid: 1, name: "Meet", bundle: "chrome" },
  ]);
});

test("ACT-4 PLT-2 the volume is set, read again and not guessed", async () => {
  let [level, muted, isStuck] = [40, true, false];
  const sound = createSound({
    apps: {},
    pactl: "/pactl",
    exec: async (_, [what, , to]) => {
      if (what === "set-sink-volume" && !isStuck) level = parseInt(to);
      if (what === "set-sink-mute") muted = to === "1";
      return what === "get-sink-mute"
        ? `Mute: ${muted ? "yes" : "no"}`
        : `Volume: front-left: 1 / ${level}% / -1 dB`;
    },
  });
  assert.deepEqual(await sound.volume(call), { level: 40, muted: true });
  const set = await sound.volume(call, 60);
  assert.deepEqual([set.status, set.level, set.muted], ["done", 60, false]);
  assert.deepEqual(set.before, { level: 40, muted: true });
  isStuck = true;
  assert.equal((await sound.volume(call, 10)).status, "unsure");
  await assert.rejects(sound.volume(call, 101), { code: "bad_request" });
});
