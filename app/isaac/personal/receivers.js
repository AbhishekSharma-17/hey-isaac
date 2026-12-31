// Every company that gets something from the user (SAF-10), worked out from
// what is connected and chosen. When unsure, a company is named.
const own = {
  anthropic: "Anthropic",
  google: "Google",
  openai: "OpenAI",
  chatgpt: "OpenAI",
  elevenlabs: "ElevenLabs",
};
// OpenRouter passes requests on to whoever makes the model.
const makers = {
  ...own,
  "x-ai": "xAI",
  "meta-llama": "Meta",
  mistralai: "Mistral",
  deepseek: "DeepSeek",
  qwen: "Alibaba",
  moonshotai: "Moonshot AI",
  "z-ai": "Z.ai",
  amazon: "Amazon",
  nvidia: "NVIDIA",
  microsoft: "Microsoft",
  cohere: "Cohere",
};
// contract: brains can't be asked which model a role uses if nobody chose one.
// Through OpenRouter these two can be it.
const startMakers = ["Anthropic", "Google"];
const roles = ["decide", "fast", "deep"];

const makerOf = (model) => {
  const prefix = model.replace(/^~/, "").split("/")[0].toLowerCase();
  return Object.hasOwn(makers, prefix) ? makers[prefix] : prefix;
};

/**
 * -> [{ company, isServer, through: [name], used, hears }]. used: false if it is
 * connected and gets nothing now. hears: it gets the voice as sound,
 * onlyHears: and nothing else. through: OpenRouter or the ChatGPT plan, if it isn't direct.
 */
function receivers({
  connections,
  models = {},
  whenPlanIsUp = {},
  decisions = true, // off: whoever is chosen for that role gets nothing
  playbooks,
  hasClaudeCode = false,
}) {
  const ready = connections.filter((c) => c.ready);
  const chosen = [
    models,
    whenPlanIsUp,
    ...playbooks.map((p) => p.models ?? {}),
  ].flatMap(({ decide, ...choice }) =>
    Object.values(decide && decisions ? { decide, ...choice } : choice),
  );
  const isOpen = roles.some(
    (role) => !models[role] && (role !== "decide" || decisions),
  );

  const found = new Map();
  const add = (
    company,
    { used, through, isServer = false, hears = false, onlyHears = false },
  ) => {
    const old = found.get(company);
    found.set(company, {
      company,
      isServer,
      used: used || Boolean(old?.used),
      hears: hears || Boolean(old?.hears),
      onlyHears,
      through: [...new Set([...(old?.through ?? []), through])],
    });
  };
  const { speech } = models;
  for (const { id, name, speechOnly } of ready) {
    const mine = chosen.filter((c) => c.connection === id);
    const used = (isOpen && !speechOnly) || mine.length > 0;
    const hears = speech?.connection === id;
    if (id === "openrouter") {
      add("OpenRouter", { used, hears, through: null });
      const behind = [
        ...mine.map((c) => makerOf(c.model)),
        ...(isOpen ? startMakers : []),
      ];
      for (const company of new Set(behind))
        add(company, {
          used,
          hears: hears && company === makerOf(speech.model),
          through: "OpenRouter",
        });
    } else if (Object.hasOwn(own, id))
      add(own[id], {
        used,
        hears,
        onlyHears: Boolean(speechOnly),
        through: id === "chatgpt" ? "ChatGPT" : null,
      });
    else add(name, { used, hears, through: null, isServer: true });
  }
  if (hasClaudeCode) add("Anthropic", { used: true, through: "Claude Code" });
  return [...found.values()];
}

module.exports = { receivers };
