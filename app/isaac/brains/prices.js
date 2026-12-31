// US dollars per million tokens, copied by hand from the services' own
// pages on 2026-12-26.
// above: the price of the whole request if it reads more tokens than `over`.
// from: when a price starts to count. The latest one that has started is used.
const price = (inn, out, cacheRead, cacheWrite = inn) => ({
  in: inn,
  out,
  cacheRead,
  cacheWrite,
});
// OpenAI doubles the input and adds half to the output above 272,000 tokens.
const openai = (inn, out, read, write) => ({
  ...price(inn, out, read, write),
  above: { over: 272_000, ...price(inn * 2, out * 1.5, read * 2, write * 2) },
});

const lists = [
  {
    // platform.claude.com/docs/en/about-claude/pricing
    services: ["anthropic"],
    models: {
      "claude-haiku-5-5": {
        ...price(0.1, 0.5, 0.01, 0.125),
        above: { over: 100_000, ...price(0.5, 2.5, 0.05, 0.625) },
      },
      "claude-haiku-4-5": price(1, 5, 0.1, 1.25),
      "claude-sonnet-5-6": price(2, 10, 0.1, 2.5),
      "claude-sonnet-5-5": price(2, 10, 0.1, 2.5),
      "claude-opus-5-6": price(4, 20, 0.2, 5),
      "claude-opus-5-5": price(4, 20, 0.2, 5),
    },
  },
  {
    // ai.google.dev/gemini-api/docs/pricing
    services: ["google"],
    models: {
      "gemini-decision-2": price(0.1, 0, 0.1),
      "gemini-3.5-flash-lite": price(0.3, 2.5, 0.03),
      "gemini-3.8-flash": [
        price(0.75, 3.75, 0.075),
        // Pacific time isn't stated there, so this is midnight in UTC.
        { from: "2027-01-01T00:00:00Z", ...price(1.5, 7.5, 0.15) },
      ],
    },
  },
  {
    // developers.openai.com/api/docs/pricing
    // chatgpt: only to guess which models are light on a plan. A plan costs nothing per request.
    services: ["openai", "chatgpt"],
    models: {
      "gpt-6.3-astra": openai(8, 40, 0.4, 10),
      "gpt-6.2-astra": openai(8, 40, 0.4, 10),
      "gpt-6-astra": openai(10, 50, 1, 12.5),
      "gpt-6.2-sol": openai(2, 10, 0.1, 2.5),
      "gpt-6.1-sol": openai(2, 10, 0.1, 2.5),
      "gpt-6-sol": openai(2, 10, 0.2, 2.5),
      "gpt-6.1-terra": openai(1, 5, 0.05, 1.25),
      "gpt-6-luna": openai(0.1, 0.5, 0.01, 0.125),
      "gpt-5.6-luna": openai(0.2, 1.2, 0.02, 0.25),
    },
  },
];

// US dollars for a minute of sound.
const speech = {
  // elevenlabs.io/pricing/api: 0.20 an hour, without the hours a plan includes
  elevenlabs: {
    scribe_v3: 0.2 / 60,
    scribe_v2: 0.2 / 60,
    scribe_v2_medical: 0.2 / 60,
  },
  // OpenAI's own estimate for the models it bills by token
  openai: {
    "gpt-transcribe": 0.0045,
    "gpt-4o-transcribe": 0.006,
    "gpt-4o-mini-transcribe": 0.003,
    "gpt-4o-transcribe-diarize": 0.006,
    "whisper-1": 0.006,
  },
  // openrouter.ai, from the page of each model on 2026-12-31
  openrouter: {
    "microsoft/mai-transcribe-2.5": 0.1 / 60,
    "inworld/inworld-stt-1.5-realtime": 0.1 / 60,
    "elevenlabs/scribe-v3-live": 0.22 / 60,
    "elevenlabs/scribe-v2-realtime": 0.22 / 60,
  },
};
// These cost from the moment the connection opens, also while nobody speaks.
const byTime = /^elevenlabs\/scribe-.*(?:live|realtime)$/;
/** { perHour, isByTime } of a model that writes along, or null if nobody knows. */
function livePrice(service, model) {
  const minute = speechPrice(service, model);
  return minute && { perHour: minute * 60, isByTime: byTime.test(model) };
}
/** { model: dollars for a minute } of this service. Empty if nobody knows. */
const speechPrices = (service) =>
  Object.hasOwn(speech, service) ? speech[service] : {};
const speechPrice = (service, model) =>
  Object.hasOwn(speechPrices(service), model) ? speech[service][model] : null;

/** The price list of a model at a moment, or undefined. */
function priceOf(service, model, at) {
  const models = lists.find((l) => l.services.includes(service))?.models;
  // A date at the end names one build of the same model.
  const name = model.replace(/-20\d{6}$/, "");
  if (!models || !Object.hasOwn(models, name)) return;
  return [models[name]]
    .flat()
    .findLast((p) => !p.from || Date.parse(p.from) <= at);
}

/** Dollars for a Usage, or null if nobody knows. The service's own figure comes first. */
function dollars(usage, at) {
  if (usage.chargedUsd != null) return usage.chargedUsd;
  const { newIn, cacheRead, cacheWrite, out, audioSec } = usage;
  if (usage.role === "speech") {
    const minute = speechPrice(usage.connection, usage.model);
    return minute && audioSec > 0 ? (minute * audioSec) / 60 : null;
  }
  const read = newIn + cacheRead + cacheWrite;
  const list = priceOf(usage.connection, usage.model, at);
  if (!list || !(read + out)) return null;
  const p = list.above && read > list.above.over ? list.above : list;
  return (
    (newIn * p.in +
      cacheRead * p.cacheRead +
      cacheWrite * p.cacheWrite +
      out * p.out) /
    1e6
  );
}

module.exports = { priceOf, dollars, livePrice, speechPrices };
