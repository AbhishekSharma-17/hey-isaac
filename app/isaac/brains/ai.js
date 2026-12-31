// The services Isaac works with, in the words people see. Shared by the main
// process and its windows, so a key is recognized before anything is sent.
// “connection” is the id used in preferences.
const services = [
  {
    name: "OpenAI",
    key: /^sk-(?:proj|svcacct|admin)-/,
    keyPage: "openai",
    models: [
      {
        connection: "openai",
        id: "gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        detail: "Sees your screen well. Billed separately from ChatGPT.",
      },
      {
        connection: "openai",
        id: "gpt-6.2-sol",
        name: "GPT-6.2 Sol",
        detail: "Better at long tasks. Costs more.",
      },
    ],
  },
  {
    name: "Google",
    key: /^(?:AIza|AQ\.)/,
    keyPage: "google",
    models: [
      {
        connection: "google",
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        detail: "Google’s quick model.",
      },
    ],
  },
  {
    name: "OpenRouter",
    key: /^sk-or-/,
    keyPage: "openrouter",
    models: [
      {
        connection: "openrouter",
        id: "openai/gpt-6.1-terra",
        name: "GPT-6.1 Terra",
        detail: "Sees your screen well, and answers quickly.",
      },
      {
        connection: "openrouter",
        id: "anthropic/claude-haiku-5.5",
        name: "Claude Haiku 5.5",
        detail: "Anthropic’s small, quick model.",
      },
      {
        connection: "openrouter",
        id: "google/gemini-4-neon",
        name: "Gemini 4 Neon",
        detail: "Google’s quick model.",
      },
    ],
  },
];
// Services whose whole catalogue can be browsed one level down.
const browsable = ["openrouter"];

// Happens on this computer. Several services use the older OpenAI kind of key,
// so ask before one of those is sent anywhere.
function recognize(value) {
  const key = value.trim();
  const found = services.find((s) => s.key.test(key));
  if (found) return { service: found.name };
  if (/^sk-(?!ant-)/.test(key) && key.length > 8) return { ask: ["OpenAI"] };
  return { unknown: key.length > 8 };
}
const serviceFor = (connection) =>
  services.find((s) => s.models.some((m) => m.connection === connection));
const serviceName = (connection) =>
  serviceFor(connection)?.name || "Your server";
const known = services.flatMap((s) => s.models);
const modelName = (id) => known.find((m) => m.id === id)?.name || id || "";
if (typeof module !== "undefined")
  module.exports = {
    services,
    browsable,
    recognize,
    serviceFor,
    serviceName,
    modelName,
  };
