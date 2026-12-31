// What the parts above know about Linux: its apps, what is missing, and speech.
const test = require("node:test");
const assert = require("node:assert/strict");
const eyes = require("../../../app/isaac/eyes/private");
const { ownWhisper } = require("../../../app/isaac/ear/local-services");
const { lacks } = require("../../../app/isaac/personal/lacks");
const { ear, settle } = require("../ear/voice");

const app = (id) => ({ name: id, bundle: id });

/** What this system takes the app with this name for. */
function kindOn(platform) {
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  const files = ["cost", "linux-apps", "risk"].map((name) =>
    require.resolve(`../../../app/isaac/hands/${name}`),
  );
  const forget = () => files.forEach((file) => delete require.cache[file]);
  forget();
  Object.defineProperty(process, "platform", { ...was, value: platform });
  try {
    return require("../../../app/isaac/hands/risk").appKind;
  } finally {
    Object.defineProperty(process, "platform", was);
    forget();
  }
}

test("SAF-1 PLT-2 the apps of Linux fall under the same rules as those of the Mac", () => {
  const kinds = {
    // Kate, Geany, Builder and Sublime Text can have a terminal in them.
    terminal:
      "org.gnome.Terminal org.gnome.Console org.kde.konsole xterm xfce4-terminal com.gexperts.Tilix org.codeberg.dnkl.foot Alacritty code org.kde.kate kate geany org.gnome.Builder sublime_text",
    mail: "org.gnome.Evolution org.kde.kmail2 org.gnome.Geary",
    files:
      "org.gnome.Nautilus org.kde.dolphin thunar nemo caja-browser pcmanfm",
    editor: "org.gnome.TextEditor org.xfce.mousepad org.kde.kwrite featherpad",
    browser:
      "org.gnome.Epiphany org.kde.falkon org.chromium.Chromium org.mozilla.firefox",
    // Plugins put a terminal into these, so Enter asks.
    other: "org.gnome.gedit gedit xed pluma com.example.App",
  };
  const kindOf = kindOn("linux");
  for (const [kind, ids] of Object.entries(kinds))
    for (const id of ids.split(" ")) assert.equal(kindOf(id), kind, id);
});

test("SAF-1 the names of Linux loosen nothing on a Mac or on Windows", () => {
  const kinds = {
    other:
      "org.kde.kate org.gnome.gedit org.gnome.TextEditor org.kde.kwrite com.dolphin-emu.dolphin org.gnome.Nautilus org.gnome.Evolution org.gnome.Epiphany com.mailspring.mailspring",
    files: "com.apple.finder",
    mail: "com.apple.mail",
    editor: "com.apple.TextEdit com.apple.Notes",
    terminal: "com.apple.Terminal com.microsoft.VSCode com.sublimetext.4",
    browser: "com.apple.Safari com.google.Chrome",
  };
  for (const kindOf of [kindOn("darwin"), kindOn("win32")])
    for (const [kind, ids] of Object.entries(kinds))
      for (const id of ids.split(" ")) assert.equal(kindOf(id), kind, id);
});

test("EYE-3 PLT-2 the password managers of Linux are never shown", () => {
  const managers =
    "org.keepassxc.KeePassXC org.gnome.seahorse.Application org.gnome.World.Secrets org.kde.kwalletmanager5 com.bitwarden.desktop seahorse keepass2";
  for (const id of managers.split(" "))
    assert.equal(eyes.isManager(app(id)), true, id);
  assert.equal(eyes.isManager(app("org.gnome.TextEditor")), false);
});

const about = (more) =>
  lacks({
    supports: () => true,
    hears: true,
    platform: "linux",
    tr: (text) => text,
    ...more,
  });

test("PLT-3 CMD-10 the setup names what Linux can’t do, and the Mac hears none of it", () => {
  assert.deepEqual(about({ platform: "darwin" }), []);
  const text = JSON.stringify(about());
  for (const word of ["administrator", "Recordings"])
    assert.ok(text.includes(word), word);
  assert.match(text, /can’t keep the programs it starts from doing that/);
  assert.doesNotMatch(text, /whisper-server|pactl/);
  const poor = JSON.stringify(about({ supports: () => false, hears: false }));
  assert.match(poor, /whisper-server/);
  assert.match(poor, /pactl/);
});

test("PLT-3 without a speech program Isaac says so and waits for typing", async () => {
  const none = ownWhisper(async () => {
    throw Error("nobody there");
  });
  assert.equal(await none.available(), false);
  await assert.rejects(none.start(), { code: "no_speech" });
  const e = ear({ whisper: none });
  await e.isaac.mic(true);
  await settle(40);
  assert.deepEqual(e.all("MicState").at(-1), {
    on: false,
    reason: "no_speech",
  });
  assert.ok(
    e.mics.every((mic) => !mic.isOpen),
    "the microphone is closed",
  );
});

test("PLT-2 the speech program of the user is used where it listens", async () => {
  const asked = [];
  const own = ownWhisper(async (url) => {
    asked.push(url);
    return Response.json({ status: "ok" });
  });
  assert.equal(await own.available(), true);
  assert.equal(await own.start(), "http://127.0.0.1:8178");
  assert.deepEqual([...new Set(asked)], ["http://127.0.0.1:8178/health"]);
});
