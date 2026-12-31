// What Isaac knows about services and models. Checked on 26 December 2026
// against each service's own documentation.
const services = {
  anthropic: {
    name: "Anthropic",
    format: "anthropic",
    base: "https://api.anthropic.com/v1",
  },
  google: {
    name: "Google",
    format: "chat",
    base: "https://generativelanguage.googleapis.com/v1beta",
    path: "/openai/chat/completions",
  },
  openai: {
    name: "OpenAI",
    format: "responses",
    live: true, // it takes questions over an open connection too (live.js)
    base: "https://api.openai.com/v1",
    sound: "/audio/transcriptions",
  },
  openrouter: {
    name: "OpenRouter",
    format: "chat",
    base: "https://openrouter.ai/api/v1",
    path: "/chat/completions",
    sound: "/audio/transcriptions",
  },
  elevenlabs: {
    name: "ElevenLabs",
    speechOnly: true,
    base: "https://api.elevenlabs.io/v1",
    sound: "/speech-to-text",
  },
  chatgpt: {
    name: "ChatGPT",
    format: "responses",
    live: true,
    base: "https://api.openai.com/v1",
  },
};
/** The services with an address of their own that take a key. */
const builtIn = Object.keys(services).filter((id) => id !== "chatgpt");

// How a model family writes positions. "none": it may only name things.
const families = [
  [/claude/, { positions: "pixels", shrinks: true }],
  [/gpt-(?:5|6)/, { positions: "pixels" }],
  [/gemini-(?:[3-9]|\d\d)/, { positions: "thousand" }],
  [/qwen3-vl|qwen3\.5|holo3/, { positions: "thousand" }],
];
const known = (model) =>
  families.find(([pattern]) => pattern.test(model.toLowerCase()))?.[1];

// Their own addresses for questions with fixed answers.
const deciders = [
  ["google", /^gemini-decision/],
  ["openrouter", /decision|\/jev|decide/],
  ["openai", /^gpt-6-luna$/],
];
/** line.deciders: the ids from the service's own list, because a name doesn't always tell. */
const isDecider = ({ id, deciders: listed }, model) =>
  Boolean(listed?.includes(model)) ||
  deciders.some(([s, pattern]) => s === id && pattern.test(model));

// The best use of the keys someone has, first match first. A plan that is paid for
// anyway comes before a key, so that a key added for one role costs nothing in the others.
const choices = {
  decide: [
    ["google", "gemini-decision-2"],
    ["openrouter", "google/gemini-decision-2"],
    ["google", "gemini-3.5-flash-lite"],
    ["openrouter", "google/gemini-3.5-flash-lite"],
    ["anthropic", "claude-haiku-5-5"],
    ["openrouter", "anthropic/claude-haiku-5.5"],
    ["openai", "gpt-6-luna"],
  ],
  fast: [
    ["chatgpt", "gpt-6.1-terra"],
    ["anthropic", "claude-haiku-5-5"],
    ["openrouter", "anthropic/claude-haiku-5.5"],
    ["google", "gemini-3.5-flash-lite"],
    ["openai", "gpt-6-luna"],
  ],
  deep: [
    ["chatgpt", "gpt-6.1-terra"],
    ["anthropic", "claude-sonnet-5-6"],
    ["openrouter", "anthropic/claude-sonnet-5.6"],
    ["google", "gemini-3.8-flash"],
    ["openai", "gpt-6.2-sol"],
  ],
};
/**
 * The start setting of a role for the services that are ready, or undefined.
 * passed: the models that passed the test on 150 screens. They come first (BRN-2).
 */
function startWith(role, ready, passed = []) {
  const possible = (choices[role] ?? []).filter(([s]) => ready.includes(s));
  const found = possible.find(([, m]) => passed.includes(m)) ?? possible[0];
  // Only big jobs are worth a wait (the user, 31 December 2026).
  const thinking = role === "deep" ? "normal" : "quick";
  return found && { connection: found[0], model: found[1], thinking };
}

const levels = ["quick", "normal", "thorough"];
const efforts = { quick: "low", normal: "medium", thorough: "high" };
// These can answer without any thinking. Others in the family refuse "none".
const canSkip = /gpt-6\.1-terra$/;
/** How a service wants to hear how long to think, or {} if the model has no such choice. */
function thinking(service, model, level = "quick") {
  const quick = level === "quick";
  const effort = quick && canSkip.test(model) ? "none" : efforts[level];
  if (service === "anthropic") {
    if (quick && /haiku-5/.test(model))
      return { thinking: { type: "disabled" } };
    return /haiku-5|(?:sonnet|opus|fable|mythos)-(?:5|4-[6-9])/.test(model)
      ? { output_config: { effort } }
      : {};
  }
  if (service === "openai" || service === "chatgpt")
    return /^gpt-[56]/.test(model) ? { reasoning: { effort } } : {};
  const lowest = /flash-lite/.test(model) ? "minimal" : effort;
  if (service === "google")
    return { reasoning_effort: quick ? lowest : effort };
  if (service === "openrouter")
    return {
      reasoning: {
        effort: !quick ? effort : /haiku-5/.test(model) ? "none" : lowest,
      },
    };
  return {};
}

/**
 * May the service be told to answer only with a tool? Then no thoughts can end up
 * as the answer. The larger Claude models refuse it, and one that should think
 * would not. platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools
 */
const mustAct = (service, model, level = "quick") =>
  /claude/.test(model)
    ? /haiku/.test(model) &&
      level === "quick" &&
      ["anthropic", "openrouter"].includes(service)
    : service === "google" ||
      service === "openai" ||
      (service === "openrouter" && /gemini|gpt/.test(model));

module.exports = {
  builtIn,
  services,
  known,
  isDecider,
  startWith,
  levels,
  mustAct,
  thinking,
};
