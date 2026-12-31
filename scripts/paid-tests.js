// Every test that costs money goes through here. This program holds the key,
// passes requests on to OpenRouter, adds up what each one cost and refuses at $10.
//
//   OPENROUTER_API_KEY=… node scripts/paid-tests.js spent.jsonl
//
// Then use http://127.0.0.1:8737/api/v1 as the address of an OpenAI-format
// service, with any key. GET /spent shows the total.
const fs = require("node:fs");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { Readable } = require("node:stream");

const LIMIT = 10;
const PORT = 8737;
const PICTURE_TOKENS = 6000; // more than any of our models counts for one
const SPARE = 0.02; // for what the estimate can't know
const SOUND = 0.25; // sound has no price per token
const SOUND_BYTES = 5e6;
// Nothing else, so the key can't be read or changed through this program.
const PAID =
  /^\/api\/v1\/(chat\/completions|responses|messages|audio\/transcriptions)$/;
const MODELS = "/api/v1/models";

/** What the answer says it cost, or null. The last figure counts, streams give it at the end. */
function costIn(answer) {
  let cost = null;
  for (const text of [answer, ...answer.split("\n")])
    try {
      const json = JSON.parse(text.replace(/^data: ?/, ""));
      const usage = json.usage ?? json.response?.usage;
      if (Number.isFinite(usage?.cost)) cost = usage.cost;
    } catch {} // no JSON, such as "[DONE]"
  return cost;
}

// The field that limits the answer, for each address.
const MOST = {
  "/api/v1/chat/completions": ["max_tokens", "max_completion_tokens"],
  "/api/v1/responses": ["max_output_tokens"],
  "/api/v1/messages": ["max_tokens"],
};
// Only fields that can't raise the price. Whoever needs another one checks that first.
const FIELDS = new Set(
  (
    "model messages input instructions system stream stream_options tools tool_choice " +
    "parallel_tool_calls temperature top_p stop stop_sequences response_format text " +
    "reasoning reasoning_effort thinking output_config usage seed store cache_control include"
  ).split(" "),
);
const PICTURES = ["image_url", "input_image", "image"];
const UNPRICED = ["file", "input_file", "document", "input_audio", "video_url"];

/** How many pictures are in there. Throws at anything that nobody can put a price on. */
function pictures(value) {
  if (!value || typeof value !== "object") return { count: 0, bytes: 0 };
  if (UNPRICED.includes(value.type)) throw Error(`No price for ${value.type}`);
  if (PICTURES.includes(value.type))
    return { count: 1, bytes: Buffer.byteLength(JSON.stringify(value)) };
  return Object.values(value)
    .map(pictures)
    .reduce(
      (a, b) => ({ count: a.count + b.count, bytes: a.bytes + b.bytes }),
      { count: 0, bytes: 0 },
    );
}

/** The most this request can cost. Throws if nobody can say. */
function mostItCosts(path, body, prices) {
  if (path.endsWith("transcriptions")) {
    if (body.length > SOUND_BYTES) throw Error("Too much sound at once");
    return SOUND;
  }
  let request;
  try {
    request = JSON.parse(body.toString());
  } catch {
    throw Error("The request is no JSON");
  }
  const extra = Object.keys(request).find(
    (f) => !FIELDS.has(f) && !MOST[path].includes(f),
  );
  if (extra) throw Error(`${extra} is not on the list of safe fields`);
  if (
    request.tools?.some(
      (t) => !["function", "custom", undefined].includes(t.type),
    )
  )
    throw Error("Only your own tools, others cost extra");
  const limits = MOST[path].map((f) => request[f]).filter((n) => n != null);
  if (!limits.length || !limits.every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error(`Say ${MOST[path][0]}, or nobody knows what this can cost`);
  const price = prices.get(request.model);
  if (!price) throw Error("No price known for " + request.model);
  const { count, bytes } = pictures(request);
  // A token has at least one byte, so this is always too much and never too little.
  const tokens =
    Buffer.byteLength(JSON.stringify(request)) - bytes + count * PICTURE_TOKENS;
  // Twice, for writing to the cache and for a service that costs more than the list says.
  return SPARE + 2 * (tokens * price.in + Math.max(...limits) * price.out);
}

/** What is in the file: id -> dollars. The last line of an id counts, so a line that was never settled keeps its hold. */
function readSpent(file) {
  const costs = new Map();
  if (!fs.existsSync(file)) return costs;
  // A line that can't be read throws. Better no test than a wrong total.
  for (const line of fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)) {
    const { id, usd } = JSON.parse(line);
    if (!id || !Number.isFinite(usd) || usd < 0)
      throw Error("Bad line in " + file);
    costs.set(id, usd);
  }
  return costs;
}

/** A server that isn't listening yet. */
function counter({
  file,
  key,
  limit = LIMIT,
  upstream = "https://openrouter.ai",
}) {
  if (!/^\S+$/.test(key ?? "")) throw Error("OPENROUTER_API_KEY is missing");
  const costs = readSpent(file);
  const spent = () => [...costs.values()].reduce((a, b) => a + b, 0);
  const book = (id, usd, more) => {
    fs.appendFileSync(
      file,
      JSON.stringify({ id, at: new Date().toISOString(), usd, ...more }) + "\n",
    );
    costs.set(id, usd);
  };
  const say = (response, code, message) =>
    response
      .writeHead(code, { "content-type": "application/json" })
      .end(JSON.stringify({ error: { code, message } }));

  let prices;
  const loadPrices = () =>
    (prices ??= fetch(upstream + MODELS, { signal: AbortSignal.timeout(20000) })
      .then((r) => r.json())
      .then(
        ({ data }) =>
          new Map(
            data.map(({ id, pricing }) => [
              id,
              { in: +pricing.prompt, out: +pricing.completion },
            ]),
          ),
      )
      .catch((error) => {
        prices = undefined; // try again next time
        throw error;
      }));

  async function pay(request, response, path) {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    let most;
    try {
      const known = await loadPrices();
      most = mostItCosts(path, body, known);
      if (!(most >= 0)) throw Error("No price known");
    } catch (error) {
      return say(response, 400, error.message);
    }
    if (spent() + most > limit)
      return say(
        response,
        402,
        `Isaac’s test money is used up: $${spent().toFixed(2)} of $${limit}, and this could cost $${most.toFixed(2)}. Ask the user first.`,
      );
    const id = randomUUID();
    // Written before anything is sent. If this program ends now, the money counts as gone.
    book(id, most, { path, held: true });
    let answer;
    const parts = [];
    try {
      answer = await fetch(upstream + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + key,
          ...(request.headers["content-type"] && {
            "content-type": request.headers["content-type"],
          }),
        },
        body,
        redirect: "error",
      });
      response.writeHead(answer.status, {
        "content-type": answer.headers.get("content-type") ?? "text/plain",
      });
      // Read to the end even if the test has stopped listening, because the cost comes last.
      for await (const part of answer.body
        ? Readable.fromWeb(answer.body)
        : []) {
        parts.push(part);
        if (!response.destroyed) response.write(part);
      }
    } catch {
      // The hold stays, because nobody knows what it cost.
      return response.headersSent
        ? response.destroy()
        : say(response, 502, "OpenRouter can’t be reached");
    }
    const cost = costIn(Buffer.concat(parts).toString());
    if (cost !== null) book(id, cost, { path });
    // Refused before a model ran
    else if (answer.status >= 400 && answer.status < 500) book(id, 0, { path });
    response.end();
  }

  return http.createServer((request, response) => {
    const path = request.url.split("?")[0];
    if (request.headers.origin) return say(response, 403, "Not for web pages");
    if (request.method === "GET" && path === "/spent")
      return response.end(JSON.stringify({ spent: spent(), limit }) + "\n");
    if (request.method === "GET" && path === MODELS)
      return fetch(upstream + MODELS)
        .then(async (r) => response.end(await r.text()))
        .catch(() => say(response, 502, "OpenRouter can’t be reached"));
    if (request.method !== "POST" || !PAID.test(path))
      return say(response, 404, "Only model requests");
    pay(request, response, path).catch(() => response.destroy());
  });
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file)
    throw Error("Say where the costs are written, for example spent.jsonl");
  // Only this computer can reach it. A second one can't start on the same port, so nothing is counted twice.
  counter({ file, key: process.env.OPENROUTER_API_KEY }).listen(
    PORT,
    "127.0.0.1",
    () => process.stdout.write(`Ready on http://127.0.0.1:${PORT}/api/v1\n`),
  );
}

module.exports = { counter, costIn };
