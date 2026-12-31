// A finished sentence for a speech service on the internet (STT-1). Ear makes
// the form, this adds the address and the key.
const { json } = require("./wire");
const { headers: bearer } = require("./chat");
const { services } = require("./models");
const { Failure } = require("./failure");
const { speechPrices } = require("./prices");
const { scribe } = require("./catalog");

const ms = 30_000; // Ear waits for a shorter time
const openaiPath = "/audio/transcriptions";

/** The only path a connection may be asked for sound, or undefined. */
const pathFor = ({ id }) => (services[id] ? services[id].sound : openaiPath); // someone's own server

/**
 * The ones with a known price: [{ id, name, usdPerHour }]. Null for a service that
 * can't read a recording.
 */
function speechModels(id) {
  if (!pathFor({ id })) return null;
  return Object.entries(speechPrices(id)).map(([model, perMinute]) => ({
    id: model,
    name: scribe.find((m) => m.id === model)?.name ?? model,
    usdPerHour: Math.round(perMinute * 6000) / 100,
  }));
}

/** listen({ request, line, path, form, signal }) -> { answer, chargedUsd? } */
async function listen({ request, line, path, form, signal }) {
  if (!path || path !== pathFor(line)) throw new Failure("not_connected");
  const answer = await json({
    request,
    url: line.base + path,
    headers: services[line.id]?.speechOnly
      ? { "xi-api-key": line.key }
      : bearer(line.key),
    form,
    service: line.name,
    signal,
    ms,
  });
  const cost = line.id === "openrouter" ? answer?.usage?.cost : undefined;
  return { answer, ...(Number.isFinite(cost) && { chargedUsd: cost }) };
}

module.exports = { listen, speechModels };
