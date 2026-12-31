const { languageCode } = require("../ear/languages");
const { normalizeBaseUrl } = require("./gateway-url");
// “clicks” is from earlier versions. Settings no longer offers it.
const reviewModes = ["matters", "all", "never"];
// Earlier versions also had “clicks”, or saved no answer at all. Both ask only
// when it matters, like a new setup.
const reviewLevel = (config) =>
  reviewModes.includes(config.reviewMode) ? config.reviewMode : "matters";
// Opening the bar starts listening, unless someone turned that off.
const listensOnOpen = (config, voiceHere) =>
  config.voice !== false && (config.autoListen ?? voiceHere);
const names = {
  openai: "OpenAI",
  google: "Google",
  openrouter: "OpenRouter",
  custom: "OpenAI-compatible API",
};
const slots = {
  openai: "secret",
  google: "geminiSecret",
  openrouter: "routerSecret",
  custom: "customSecret",
};
const variables = {
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  custom: "ISAAC_CUSTOM_API_KEY",
};
const defaults = {
  openai: "gpt-6.1-terra",
  google: "gemini-4-neon",
  openrouter: "openai/gpt-6.1-terra",
  custom: "",
};
// Read only the provider settings we use. Keep credentials out of the
// environment inherited by helpers, browsers and other apps we start.
function takeProviderEnvironment(env) {
  const settings = Object.create(null);
  const names = new Set(Object.values(variables));
  for (const name of [...names, "ISAAC_CUSTOM_BASE_URL"]) {
    if (env[name] !== undefined) settings[name] = env[name];
  }
  // Windows names are case-insensitive. A spread copy of process.env isn't.
  for (const name of Object.keys(env)) {
    if (names.has(name.toUpperCase()) || /_API_KEY$/i.test(name))
      delete env[name];
  }
  return settings;
}
// A fixed order, so adding another key does not reroute requests.
function availableKey(config, env = process.env) {
  return ["google", "openai", "openrouter"].find(
    (id) => env[variables[id]] || config[slots[id]],
  );
}
const modelSettings = (config) => ({ ...defaults, ...config.models });
// A custom key only applies to its configured root, including any tenant path.
function customEnvRoot(env) {
  if (!env.ISAAC_CUSTOM_API_KEY || !env.ISAAC_CUSTOM_BASE_URL) return "";
  try {
    return normalizeBaseUrl(env.ISAAC_CUSTOM_BASE_URL);
  } catch {
    return "";
  }
}
// A key set on the computer comes before a saved one, unless somebody entered
// theirs while it was set.
function activeVariable(id, config, env) {
  if (
    id === "custom" &&
    (!config.customBaseUrl || config.customBaseUrl !== customEnvRoot(env))
  )
    return null;
  const slot = slots[id];
  if (config[slot] && config.enteredKeys?.includes(slot)) return null;
  return env[variables[id]] ? variables[id] : null;
}
// Without the saved key, the one set on the computer counts again.
function forgetKey(config, slot) {
  const { [slot]: _, enteredKeys = [], ...next } = config;
  const rest = enteredKeys.filter((name) => name !== slot);
  return rest.length ? { ...next, enteredKeys: rest } : next;
}
function credentials(config, env = process.env) {
  const result = Object.fromEntries(
    Object.keys(slots).map((id) => [
      id,
      {
        saved: Boolean(config[slots[id]]),
        env: activeVariable(id, config, env),
      },
    ]),
  );
  result.custom.envBaseUrl = customEnvRoot(env);
  return result;
}
function readKey(id, config, storage, env = process.env) {
  if (!Object.hasOwn(slots, id)) return null;
  const variable = activeVariable(id, config, env);
  if (variable) return env[variable];
  const value = config[slots[id]];
  if (!value) return "";
  const secret = storage.decryptString(Buffer.from(value, "base64"));
  if (id !== "custom") return secret;
  // Also check at use time in case the preferences file was edited directly.
  const prefix = config.customBaseUrl + "\n";
  return secret.startsWith(prefix) ? secret.slice(prefix.length) : "";
}

function validModel(id, model) {
  if (typeof model !== "string") return false;
  // A custom ID is sent as a JSON string. Gateways can use names like @org/model+vision.
  if (id === "custom")
    return !!model.trim() && /^[^\p{Cc}]{1,256}$/u.test(model);
  return /^[~a-zA-Z0-9._:/-]{1,160}$/.test(model);
}
function saveConfig(config, prefs, storage, env = process.env) {
  const { provider: id, model, key, remove } = prefs;
  if (!Object.hasOwn(defaults, id)) throw Error("Unknown connection.");
  if (!validModel(id, model)) throw Error("Choose a model first.");
  // Settings resubmits the previous approval level on every save. A new
  // connection or custom API root must not inherit it silently.
  const customRoot = id === "custom" ? normalizeBaseUrl(prefs.baseUrl) : null;
  const connectionChanged =
    !!config.provider &&
    (id !== config.provider ||
      (id === "custom" && customRoot !== config.customBaseUrl));
  let next = {
    ...config,
    provider: id,
    models: { ...config.models, [id]: model },
    slow: !!prefs.slow,
    reviewMode: reviewModes.includes(prefs.reviewMode)
      ? prefs.reviewMode
      : reviewLevel(config),
    shareControls: prefs.shareControls === true,
    language: languageCode(prefs.language ?? config.language),
    preferences: prefs.preferences.slice(0, 3000),
    onboarded: true,
    autoListen:
      typeof prefs.autoListen === "boolean"
        ? prefs.autoListen
        : config.autoListen,
  };
  if (connectionChanged && next.reviewMode === "never")
    next.reviewMode = "matters";
  if (id === "custom") {
    next.customBaseUrl = customRoot;
    if (config.customBaseUrl !== next.customBaseUrl) {
      next = forgetKey(next, slots.custom);
      if (config.customBaseUrl) next.shareControls = false;
      if (config.customBaseUrl) next.autoListen = false;
    }
  }
  const slot = slots[id];
  if (remove) next = forgetKey(next, slot);
  if (key) {
    // Someone who enters a key wants that one, whatever is set already.
    const replaces = activeVariable(id, next, env);
    if (id === "openai" && key.startsWith("sk-or-"))
      throw Error("Choose OpenRouter for this key.");
    if (id === "openai" && /^(AIza|AQ\.)/.test(key))
      throw Error("Choose Google for this key.");
    if (id === "openrouter" && !key.startsWith("sk-or-"))
      throw Error("Use an OpenRouter key beginning with sk-or-.");
    if (id === "google" && key.startsWith("sk-"))
      throw Error("Use a Gemini API key from Google AI Studio.");
    if (
      !storage.isEncryptionAvailable() ||
      (typeof storage.getSelectedStorageBackend === "function" &&
        storage.getSelectedStorageBackend() === "basic_text")
    )
      throw Error(
        id === "custom"
          ? "Unlock the system key store or set both ISAAC_CUSTOM_BASE_URL and ISAAC_CUSTOM_API_KEY."
          : "Unlock the system key store or set " + variables[id] + ".",
      );
    const secret = id === "custom" ? next.customBaseUrl + "\n" + key : key;
    next[slot] = storage.encryptString(secret).toString("base64");
    if (replaces) next.enteredKeys = [...(next.enteredKeys ?? []), slot];
  }
  if (id !== "custom" && !env[variables[id]] && !next[slot] && !remove)
    throw Error("Enter your " + names[id] + " API key.");
  if (remove && !key) next.autoListen = false;
  return next;
}
// One malformed catalog entry should not hide the other models. Strings also
// have includes(), but only an array can declare individual capabilities.
function hasCapability(list, name) {
  return Array.isArray(list) && list.includes(name);
}
function routerModels(data) {
  return data
    .filter(
      (m) =>
        validModel("openrouter", m?.id) &&
        hasCapability(m.architecture?.input_modalities, "image") &&
        hasCapability(m.supported_parameters, "tools") &&
        !m.id.endsWith(":batch"),
    )
    .map(({ id }) => ({ id }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
module.exports = {
  takeProviderEnvironment,
  availableKey,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  forgetKey,
  validModel,
  routerModels,
  defaults,
  slots,
  reviewModes,
  reviewLevel,
  listensOnOpen,
};
