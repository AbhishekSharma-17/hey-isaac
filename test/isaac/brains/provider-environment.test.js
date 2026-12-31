const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const {
  takeProviderEnvironment,
  availableKey,
  readKey,
  credentials,
  saveConfig,
  forgetKey,
} = require("../../../app/isaac/brains/providers");

test("provider settings survive isolation without exposing values to the UI", () => {
  const env = {
    OPENAI_API_KEY: "synthetic-openai",
    GEMINI_API_KEY: "synthetic-gemini",
    OPENROUTER_API_KEY: "synthetic-openrouter",
    ISAAC_CUSTOM_API_KEY: "synthetic-custom",
    ISAAC_CUSTOM_BASE_URL: "https://gateway.example.com/team/v1/",
    OTHER_API_KEY: "synthetic-other",
    PATH: "path",
  };
  const settings = takeProviderEnvironment(env);
  const config = { customBaseUrl: "https://gateway.example.com/team/v1" };
  assert.equal(availableKey(config, settings), "google");
  for (const id of ["openai", "google", "openrouter", "custom"]) {
    const key = readKey(id, config, null, settings);
    assert.equal(key, settings[credentials(config, settings)[id].env]);
    assert(key.startsWith("synthetic-"));
  }
  assert.equal(
    readKey(
      "custom",
      { customBaseUrl: config.customBaseUrl + "/other" },
      null,
      settings,
    ),
    "",
  );
  assert(!JSON.stringify(credentials(config, settings)).includes("synthetic-"));
  assert.equal(settings.PATH, undefined);
  assert.equal(settings.OTHER_API_KEY, undefined);
  assert.equal(env.PATH, "path");
  assert(!Object.keys(env).some((name) => /_api_key$/i.test(name)));
});

test("a key somebody enters comes before one set on the computer", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (data) => data.toString(),
  };
  const env = {
    OPENAI_API_KEY: "synthetic-openai",
    GEMINI_API_KEY: "synthetic-google",
    ISAAC_CUSTOM_API_KEY: "synthetic-custom",
    ISAAC_CUSTOM_BASE_URL: "https://gateway.example.com/v1",
  };
  const read = (id, config) => readKey(id, config, storage, env);
  const save = (config, provider, key, more) =>
    saveConfig(
      config,
      { provider, model: "new", preferences: "", key, ...more },
      storage,
      env,
    );
  // A key saved before the variable was set still gives way to it.
  const earlier = {
    geminiSecret: Buffer.from("synthetic-earlier").toString("base64"),
  };
  assert.equal(read("google", earlier), "synthetic-google");
  let config = save(earlier, "google", "synthetic-entered");
  assert.equal(read("google", config), "synthetic-entered");
  assert.deepEqual(credentials(config, env).google, {
    saved: true,
    env: null,
  });
  // Another model, or another service, changes nothing about that.
  config = save(config, "google", "");
  assert.equal(read("google", config), "synthetic-entered");
  assert.equal(read("openai", config), "synthetic-openai");
  config = save(config, "openai", "synthetic-other");
  assert.equal(read("openai", config), "synthetic-other");
  // Without it, the variable counts again, also for a key saved later.
  config = forgetKey(config, "geminiSecret");
  assert.equal(read("google", config), "synthetic-google");
  assert.equal(read("google", { ...config, ...earlier }), env.GEMINI_API_KEY);
  assert.equal(read("openai", config), "synthetic-other");
  config = save(config, "openai", "", { remove: true });
  assert.equal(read("openai", config), "synthetic-openai");
  assert.equal(config.enteredKeys, undefined);

  // On your own server, the choice belongs to one address, like the key.
  const at = (baseUrl) => ({ baseUrl });
  const root = env.ISAAC_CUSTOM_BASE_URL;
  config = save({}, "custom", "", at(root));
  assert.equal(read("custom", config), "synthetic-custom");
  config = save(config, "custom", "synthetic-mine", at(root));
  assert.equal(read("custom", config), "synthetic-mine");
  config = save(config, "custom", "", at("https://other.example.com/v1"));
  assert.equal(read("custom", config), "");
  config = save(config, "custom", "", at(root));
  assert.equal(read("custom", config), "synthetic-custom");
});

test("a program launched after startup does not inherit API keys", () => {
  // Run both generations with synthetic inputs only. Exercise Node's real
  // environment inheritance, including Windows case-insensitive names.
  const env = {
    OPENAI_API_KEY: "sample",
    Isaac_Custom_Api_Key: "sample",
    OTHER_API_KEY: "sample",
    ISAAC_WHISPER_PORT: "9178",
  };
  if (process.platform === "win32") env.SystemRoot = process.env.SystemRoot;
  const probe = `
    const { takeProviderEnvironment } = require(process.argv[1]);
    const { execFileSync } = require("node:child_process");
    const settings = takeProviderEnvironment(process.env);
    if (settings.OPENAI_API_KEY !== "sample") process.exit(1);
    const child = 'if (Object.keys(process.env).some(n => /_api_key$/i.test(n)) || process.env.ISAAC_WHISPER_PORT !== "9178") process.exit(1)';
    execFileSync(process.execPath, ["-e", child]);
  `;
  execFileSync(
    process.execPath,
    ["-e", probe, require.resolve("../../../app/isaac/brains/providers")],
    { env },
  );
});
