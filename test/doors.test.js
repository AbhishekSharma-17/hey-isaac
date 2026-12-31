// Isaac has one way to the computer, one to pictures of it and one to each AI.
// A new file in one of these lists is a second way. It would skip the checks
// built around the first, so it needs a decision and not just a passing test.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { findInDiff, findPrivate } = require("../scripts/check-secrets");
const { build, dependencies } = require("../package.json");

const root = join(__dirname, "..");
const code = readdirSync(join(root, "app"), { recursive: true })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.(js|html|py)$/.test(file))
  .sort()
  .map((file) => [file, readFileSync(join(root, "app", file), "utf8")]);
const having = (pattern) =>
  code.filter(([, text]) => pattern.test(text)).map(([file]) => file);

test("only the known files can reach the computer", () => {
  assert.deepEqual(
    having(/["'](?:koffi|(?:node:)?child_process|isaac\.node)["']/),
    [
      "controls/forward-mac.js",
      "controls/front.js",
      "controls/window-mac.js",
      "controls/windows.js",
      "gnome.js",
      "isaac/browser/downloads.js", // xattr, the mark on a downloaded file
      "isaac/ear/hotkey.js",
      "isaac/ear/whisper.js",
      "isaac/eyes/mac.js",
      "isaac/linux/apps.js", // opens apps
      "isaac/linux/programs.js", // the commands that the user allowed
      "isaac/linux/sound.js", // pactl
      "isaac/mac/index.js",
      "linux.js",
      "main.js",
      "native.js",
      "windows-apps.js",
      "windows-capture.js",
    ],
  );
});

test("only the known files can take pictures or listen", () => {
  assert.deepEqual(
    having(/desktopCapturer|capturePage|getDisplayMedia|getUserMedia/),
    [
      "isaac/browser/picture.js", // Isaac's own browser, for Eyes only
      "isaac/ear/capture.js",
      "isaac/ear/mic.js",
      "isaac/eyes/frames.js",
      "main.js",
    ],
  );
});

test("only the known files can reach the network", () => {
  assert.deepEqual(
    having(
      /\bfetch\b(?! failed)|XMLHttpRequest|WebSocket|new EventSource|["'](?:node:)?(?:https?|http2|net|dgram)["']/,
    ),
    [
      "isaac/brains/callback.js", // the ChatGPT sign-in, on this computer only
      "isaac/brains/chat-completions.js",
      "isaac/brains/connections.js",
      "isaac/brains/live-speech.js", // speech services that write along (MIC-4)
      "isaac/brains/live.js", // only the word: main.js opens the connection
      "isaac/brains/openrouter.js",
      "isaac/brains/proxy.js",
      "isaac/commands/git.js", // only the name of git's setting remote.*.fetch
      "isaac/ear/local-services.js",
      "isaac/ear/whisper.js",
      "isaac/linux/dbus.js", // both only on this computer
      "isaac/linux/x11.js",
      "isaac/mac/door.js", // a socket file for hey-isaac, no network port
      "isaac/main.js", // hands the system's fetch to Brains and Ear
      "main.js",
    ],
  );
  const hosts = code.flatMap(([, text]) =>
    [...text.matchAll(/https:\/\/([\w-]+(?:\.[\w-]+)+)/g)].map((m) => m[1]),
  );
  // No update server, no usage figures, nothing that belongs to Opensky.
  assert.deepEqual([...new Set(hosts)].sort(), [
    "aistudio.google.com",
    "api.anthropic.com",
    "api.elevenlabs.io", // sentences, only if someone chose it
    "api.example.com", // only an example in an empty field
    "api.openai.com",
    "auth.openai.com",
    "chatgpt.com", // only a link to the usage page
    "elevenlabs.io", // only links to the pages where keys are made
    "gateway.example.com",
    "generativelanguage.googleapis.com",
    "github.com",
    "huggingface.co", // a speech model, only when the user picks it (STT-3)
    "openrouter.ai",
    "platform.claude.com",
    "platform.openai.com",
    "www.google.com",
  ]);
  assert.deepEqual(having(/autoUpdater|crashReporter|contentTracing/), []);
  assert.deepEqual(Object.keys(dependencies).sort(), [
    "@tesseract.js-data/eng",
    "koffi",
    "tesseract-wasm",
    "transcribe-cpp", // Nemotron's engine, on the Mac
  ]);
});

test("other programs can't run the packaged app as a script tool", () => {
  assert.deepEqual(build.electronFuses, {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
  });
});

test("what looks private is found before it is saved", () => {
  // Joined here so that this file doesn't look private itself.
  for (const [kind, text] of [
    ["key", "sk-" + "or-v1-0123456789abcdef"],
    ["key", "AIza" + "SyA0123456789abcdefghij"],
    ["key", "AQ" + ".Ab8RN6I0123456789abcdef"],
    ["key", "-----BEGIN " + "OPENSSH PRIVATE KEY-----"],
    ["folder", "/Users/" + "somebody/Documents"],
    ["email", "somebody@" + "gmail.com"],
    ["address", "100." + "101.1.2"],
  ])
    assert.deepEqual(findPrivate("ok\n" + text), [{ kind, line: 2 }], kind);
  assert.deepEqual(findPrivate("person@example.org /home/user sk-short"), []);
  const line = "key = sk-" + "0123456789abcdefghij";
  assert.deepEqual(
    findInDiff(`+++ b/a.js\n-${line}\n ${line}\n+++ b/b.js\n+${line}`),
    ["b.js: key"],
  );
});
