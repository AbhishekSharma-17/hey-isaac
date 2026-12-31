const test = require("node:test");
const assert = require("node:assert/strict");
const {
  listensOnOpen,
  saveConfig,
  readKey,
  modelSettings,
  availableKey,
  credentials,
  routerModels,
} = require("../../../app/isaac/brains/providers");
const {
  permissions,
  requestMicrophone,
} = require("../../../app/isaac/personal/permissions");
const { Visibility } = require("../../../app/isaac/show/visibility");
test("Gemini 4 defaults respect explicit model choices and provider credentials", () => {
  const env = { GEMINI_API_KEY: "google", OPENROUTER_API_KEY: "router" };
  assert.equal(availableKey({}, env), "google");
  assert.equal(availableKey({}, { OPENROUTER_API_KEY: "only" }), "openrouter");
  assert.equal(availableKey({}, {}), undefined);
  assert.equal(availableKey({ geminiSecret: "saved" }, {}), "google");
  const models = modelSettings({});
  assert.equal(models.google, "gemini-4-neon");
  assert.equal(models.openrouter, "openai/gpt-6.1-terra");
  const saved = {
    openai: "gpt-6.2-sol",
    openrouter: "google/gemini-3.5-flash",
  };
  assert.deepEqual(modelSettings({ models: saved }), {
    ...models,
    ...saved,
  });
});
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
const sample = {
  provider: "openai",
  key: "openai-test",
  preferences: "",
  model: "gpt-6.1-terra",
  autoListen: true,
};
test("Isaac listens when it opens, unless it can't or somebody said no", () => {
  assert.equal(listensOnOpen({}, true), true);
  // Without a speech program here, opening the bar would only show a problem.
  assert.equal(listensOnOpen({}, false), false);
  assert.equal(listensOnOpen({ autoListen: true }, false), true);
  assert.equal(listensOnOpen({ autoListen: false }, true), false);
  assert.equal(listensOnOpen({ voice: false }, true), false);
  assert.equal(listensOnOpen({ voice: false, autoListen: true }, true), false);
  // Saving an AI must not turn “never chosen” into a no.
  const { autoListen: _, ...prefs } = sample;
  const first = saveConfig({}, prefs, storage, {});
  assert.equal(listensOnOpen(first, true), true);
  const off = saveConfig(first, { ...prefs, autoListen: false }, storage, {});
  assert.equal(listensOnOpen(off, true), false);
});
test("provider secrets, overrides and model selections stay independent", () => {
  const a = saveConfig({}, sample, storage, {});
  const b = saveConfig(
    a,
    {
      ...sample,
      provider: "openrouter",
      key: "sk-or-test",
      model: "google/example",
    },
    storage,
    {},
  );
  assert.equal(readKey("openai", b, storage, {}), "openai-test");
  assert.equal(
    readKey("openrouter", b, storage, { OPENAI_API_KEY: "other" }),
    "sk-or-test",
  );
  assert.equal(modelSettings(b).openai, "gpt-6.1-terra");
  assert.equal(modelSettings(b).openrouter, "google/example");
  assert(!JSON.stringify(credentials(b, {})).includes("sk-or-test"));
  const c = saveConfig(b, { ...sample, remove: true, key: "" }, storage, {});
  assert.equal(c.autoListen, false);
  assert.equal(readKey("openrouter", c, storage, {}), "sk-or-test");
  assert.equal(readKey("openai", c, storage, {}), "");
});
test("block key mixups and insecure key storage", () => {
  assert.throws(
    () => saveConfig({}, { ...sample, key: "sk-or-invalid" }, storage, {}),
    /OpenRouter/,
  );
  assert.throws(
    () => saveConfig({}, { ...sample, provider: "openrouter" }, storage, {}),
    /OpenRouter/,
  );
  assert.throws(
    () =>
      saveConfig(
        {},
        sample,
        { ...storage, getSelectedStorageBackend: () => "basic_text" },
        {},
      ),
    /key store/,
  );
  assert.throws(
    () => saveConfig({}, { ...sample, key: "" }, storage, {}),
    /OpenAI/,
  );
});
test("the catalog requires vision, and excludes batch-only or tool-less routes", () => {
  const router = (id) => ({
    id,
    architecture: { input_modalities: ["audio", "image"] },
    supported_parameters: ["tools"],
  });
  assert.deepEqual(
    routerModels([
      null,
      router(null),
      router("bad id"),
      { ...router("wrong-input"), architecture: { input_modalities: "image" } },
      { ...router("wrong-tools"), supported_parameters: "tools" },
      router("abc"),
      { ...router("broken"), supported_parameters: {} },
      router("abc:batch"),
      { ...router("bad"), supported_parameters: [] },
    ]),
    [{ id: "abc" }],
  );
});
test("permission checks represent the active OS and missing Omarchy tools", () => {
  const mac = permissions("darwin", {
    isTrustedAccessibilityClient: () => false,
    getMediaAccessStatus: (k) => (k === "screen" ? "granted" : "denied"),
  });
  assert.deepEqual(
    [mac.input, mac.screen, mac.mic],
    ["allow", "ready", "settings"],
  );
  const win = permissions("win32");
  assert.deepEqual([win.input, win.screen, win.mic], ["ready", "test", "test"]);
  assert.match(
    permissions("linux", null, true, {}, (bin) => bin !== "wlrctl").detail,
    /wlrctl/,
  );
  assert.equal(
    permissions(
      "linux",
      null,
      false,
      { WAYLAND_DISPLAY: "wayland-1" },
      () => true,
    ).input,
    "help",
  );
});
test("a covered target parks the bar once and restores it without taking focus", () => {
  let visible = true,
    restored = 0;
  const bar = {
    getBounds: () => ({ x: 10, y: 10, width: 100, height: 40 }),
    isFocused: () => false,
    isVisible: () => visible,
    hide: () => (visible = false),
    showInactive: () => {
      visible = true;
      restored++;
    },
    isDestroyed: () => false,
  };
  const v = new Visibility(bar);
  assert(!v.park({ x: 110, y: 10 }));
  assert(v.park({ x: 10, y: 10 }));
  assert(!visible);
  assert(!v.park());
  v.restore();
  v.restore();
  assert.equal(restored, 1);
  visible = false;
  v.park();
  v.restore();
  assert(!visible);
});
test("the bar stays until the speech is submitted, however often the speaker pauses", () => {
  const { Speech } = require("../../../app/isaac/ear/speech");
  const events = [];
  const speech = new Speech(
    () => events.push("start"),
    () => events.push("submit"),
    () => events.push("prepare"),
  );
  const push = (count, level) => {
    for (let i = 0; i < count; i++) speech.push(Buffer.alloc(960, level));
  };
  push(12, 40);
  push(17, 0);
  assert.deepEqual(events, ["start"]);
  push(5, 40);
  push(59, 0);
  assert.deepEqual(events, ["start"]);
  push(1, 0);
  assert.deepEqual(events, ["start", "prepare", "submit"]);
});

test("macOS requests the microphone once and respects each permission state", async () => {
  const prompts = [];
  const settings = [];
  let status = "not-determined";
  const system = {
    getMediaAccessStatus(name) {
      assert.equal(name, "microphone");
      return status;
    },
    async askForMediaAccess(name) {
      prompts.push(name);
      return status === "not-determined";
    },
  };
  const open = () => settings.push("open");
  await requestMicrophone(system, open);
  status = "granted";
  await requestMicrophone(system, open);
  status = "restricted";
  await assert.rejects(requestMicrophone(system, open), /restricted/);
  status = "denied";
  await assert.rejects(requestMicrophone(system), /Privacy & Security/);
  assert.deepEqual(settings, []);
  await assert.rejects(requestMicrophone(system, open), /Microphone/);
  assert.deepEqual(settings, ["open"]);
  assert.deepEqual(prompts, ["microphone"]);
});

test("declining the native prompt does not bounce the user into Settings", async () => {
  const system = {
    getMediaAccessStatus: () => "not-determined",
    askForMediaAccess: async () => false,
  };
  await assert.rejects(
    requestMicrophone(system, assert.fail),
    /Privacy & Security/,
  );
});

test("Mac builds explain and may ask for the microphone, contacts, calendar and reminders", () => {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const { mac } = require("../../../package.json").build;
  for (const name of [
    "Microphone",
    "Contacts",
    "CalendarsFullAccess",
    "RemindersFullAccess",
  ])
    assert.ok(mac.extendInfo[`NS${name}UsageDescription`], name);
  for (const file of [mac.entitlements, mac.entitlementsInherit]) {
    const plist = readFileSync(join(__dirname, "../../..", file), "utf8");
    for (const right of [
      "device.audio-input",
      "personal-information.addressbook",
      "personal-information.calendars",
    ])
      assert.match(
        plist,
        RegExp(`<key>com\\.apple\\.security\\.${right}</key>\\s*<true\\s*/>`),
      );
  }
});

test("builds from source never share an ID with the installed app", () => {
  const { build, scripts } = require("../../../package.json");
  const id = /--config\.appId=(\S+)/.exec(scripts.pack)?.[1];
  assert(id && id !== build.appId);
  assert(!scripts.dist.includes("appId"));
});
