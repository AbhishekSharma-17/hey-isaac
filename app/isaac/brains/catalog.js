// Which models a connection offers. Asking costs nothing, and it shows if the key
// works. So a service whose list everybody may see is asked about the key as well.
const { json } = require("./wire");
const { headers: claude } = require("./anthropic");
const { headers: bearer } = require("./chat");
const { isDecider, known } = require("./models");
const { Failure } = require("./failure");
const { isKnown: writesAlong } = require("./live-speech");

const ms = 15_000;
// Names of models that can do none of the roles. OpenAI's and other lists don't say what a model is for.
const elsewhere =
  /embed|whisper|tts|audio|realtime|transcribe|rerank|moderation|dall-e|image|speech|guard|sora|live|veo|lyria|babbage|davinci/i;

// ElevenLabs' own list doesn't say which ones read speech. These take a recording:
// elevenlabs.io/docs/overview/models
const scribe = [
  ["scribe_v3", "Scribe v3"],
  ["scribe_v2", "Scribe v2"],
  ["scribe_v2_medical", "Scribe v2 Medical"],
].map(([id, name]) => ({ id, name, sees: false }));

const lists = {
  // A key that may only read speech can't open the account, and is a good one.
  async elevenlabs(get) {
    await get("/user", (key) => ({ "xi-api-key": key })).catch((error) => {
      if (error.code !== "no_right") throw error;
    });
    return scribe;
  },
  anthropic: async (get) =>
    (await get("/models?limit=1000", claude)).data.map((m) => ({
      id: m.id,
      name: m.display_name,
      sees: m.capabilities?.image_input?.supported ?? true,
    })),
  google: async (get) =>
    (
      await get("/models?pageSize=1000", (key) => ({ "x-goog-api-key": key }))
    ).models
      .map((m) => ({
        id: m.name.replace(/^models\//, ""),
        name: m.displayName,
        sees: true,
      }))
      .filter((m) => m.id.startsWith("gemini-") && !elsewhere.test(m.id)),
  openai: async (get) =>
    (await get("/models", bearer)).data
      .filter((m) => /^gpt-[56]/.test(m.id) && !elsewhere.test(m.id))
      .map((m) => ({ id: m.id, name: m.id, sees: true })),
  async openrouter(get) {
    const [chat, decide] = await Promise.all([
      get("/models", bearer),
      get("/models?output_modalities=decisions", bearer),
      get("/key", bearer),
    ]);
    const sees = (m) =>
      m.architecture?.input_modalities?.includes("image") ?? false;
    const usable = chat.data.filter((m) =>
      m.supported_parameters?.includes("tools"),
    );
    return [
      ...decide.data.map((m) => ({ ...m, decides: true })),
      ...usable,
    ].map((m) => ({
      id: m.id,
      name: m.name,
      sees: sees(m),
      decides: m.decides,
    }));
  },
};
const server = async (get, tested) =>
  (await get("/models", bearer)).data
    .filter((m) => !elsewhere.test(m.id))
    .map((m) => {
      const found = tested(m.id)?.chat;
      // Its list doesn't say. The test does, or the family.
      const sees = found ? found.positions !== "none" : Boolean(known(m.id));
      return { id: m.id, name: m.id, sees };
    });

// Those that read speech. A list that says nothing about it is given whole, and
// what sounds like speech comes first.
const hears =
  /whisper|transcri|scribe|\basr\b|\bstt\b|parakeet|canary|voxtral/i;
const speechLists = {
  elevenlabs: async () => scribe,
  openai: async (get) =>
    (await get("/models", bearer)).data.filter(
      (m) => hears.test(m.id) && !/realtime|live/.test(m.id),
    ),
  async openrouter(get) {
    const [whole, live] = await Promise.all([
      get("/models?output_modalities=transcription", bearer),
      // A list of its own, still in trial there. Without it the others are left.
      get("/../alpha/realtime/models", bearer).catch(() => ({ data: [] })),
    ]);
    const along = live.data.flatMap((m) => {
      const family = m.endpoints?.[0]?.event_schema;
      const onlyText = m.output_modalities?.every(
        (o) => o.type === "transcription",
      );
      return onlyText && writesAlong(family) ? [{ ...m, live: family }] : [];
    });
    // A ":batch" one answers hours later.
    return [...along, ...whole.data.filter((m) => !m.id.endsWith(":batch"))];
  },
};
const allFirstSpeech = async (get) =>
  (await get("/models", bearer)).data.toSorted(
    (a, b) => hears.test(b.id) - hears.test(a.id),
  );

const getter =
  ({ request, line }) =>
  (path, headers) =>
    json({
      request,
      url: line.base + path,
      headers: headers(line.key),
      service: line.name,
      ms,
    });
function asFailure(error, line) {
  if (error instanceof Failure) return error;
  return new Failure("unreadable", line.name); // a list in another form
}

/** -> [{ id, name, isFree, live? }]. live: it writes along, in the messages of this family. */
async function listSpeech({ request, line }) {
  try {
    const list = speechLists[line.id] ?? allFirstSpeech;
    return (await list(getter({ request, line }))).map((m) => ({
      id: m.id,
      name: m.name ?? m.id,
      isFree:
        m.id.endsWith(":free") ||
        (m.pricing?.prompt === "0" && m.pricing.completion === "0"),
      ...(m.live && { live: m.live }),
    }));
  } catch (error) {
    throw asFailure(error, line);
  }
}

/** -> [{ id, name, sees, marks }]. marks: "decides" for a model made for the decision role. */
async function listModels({ request, line, tested }) {
  const get = getter({ request, line });
  try {
    const found = await (lists[line.id] ?? server)(get, (model) =>
      tested(line.id, model),
    );
    return found.map(({ decides, ...m }) => ({
      ...m,
      marks: decides || isDecider(line, m.id) ? ["decides"] : [],
    }));
  } catch (error) {
    throw asFailure(error, line);
  }
}

module.exports = { listModels, listSpeech, scribe };
