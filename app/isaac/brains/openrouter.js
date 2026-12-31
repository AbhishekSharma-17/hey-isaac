const { WhisperGateway } = require("./gateway");
const { routerModels } = require("./providers");

async function catalog(request = fetch) {
  const response = await request("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok) throw Error("OpenRouter model list unavailable.");
  return routerModels((await response.json()).data);
}

// Short answers matter more than long thinking for one click at a time.
const quick = (model) =>
  ["google/gemini-3.5-flash", "google/gemini-4-neon"].includes(model) ||
  model.startsWith("openai/gpt-6")
    ? { reasoning: { effort: "low" } }
    : {};

class OpenRouter extends WhisperGateway {
  static stream = true;
  static label = "OpenRouter";
  static endpoint = "https://openrouter.ai/api/v1/chat/completions";
  static headers = { "X-Title": "Isaac" };
  options() {
    return quick(this.model);
  }
}
module.exports = { OpenRouter, catalog };
