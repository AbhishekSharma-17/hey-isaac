const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { counter } = require("../scripts/paid-tests");

const listen = (server) =>
  new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${server.address().port}`),
    ),
  );

// Priced so that the request below can cost $0.25 at most:
// $0.02 spare, $0.23 for 23 output tokens counted twice, nothing for input.
const price = { prompt: "0", completion: "0.005" };
const body = JSON.stringify({ model: "demo/one", max_tokens: 23 });

/** A pretend OpenRouter behind the real counter. */
async function setup(
  t,
  answer,
  { limit = 10, before = "", pricing = price } = {},
) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "paid-"));
  const file = path.join(folder, "spent.jsonl");
  fs.writeFileSync(file, before);
  const seen = [];
  const router = http.createServer(async (request, response) => {
    if (request.url.endsWith("/models"))
      return response.end(
        JSON.stringify({ data: [{ id: "demo/one", pricing }] }),
      );
    let body = "";
    for await (const chunk of request) body += chunk;
    seen.push({ url: request.url, key: request.headers.authorization, body });
    answer(response, seen.length);
  });
  const upstream = await listen(router);
  const server = counter({ file, key: "made-up", limit, upstream });
  const url = await listen(server);
  t.after(() => {
    server.closeAllConnections();
    router.closeAllConnections();
    server.close();
    router.close();
    fs.rmSync(folder, { recursive: true });
  });
  return {
    seen,
    ask: (at = "/api/v1/chat/completions", options = {}) =>
      fetch(url + at, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer from-the-test",
        },
        body,
        ...options,
      }),
    get: (at) => fetch(url + at),
    spent: async () => (await (await fetch(url + "/spent")).json()).spent,
    lines: () =>
      fs.readFileSync(file, "utf8").trim().split("\n").map(JSON.parse),
  };
}
const costs = (usd) => (response) =>
  response.end(JSON.stringify({ choices: [], usage: { cost: usd } }));

test("adds up what each answer cost and uses its own key", async (t) => {
  const { ask, seen, spent, lines } = await setup(t, costs(0.02));
  assert.equal((await (await ask()).json()).usage.cost, 0.02);
  await (await ask()).text();
  assert.equal(await spent(), 0.04);
  assert.equal(seen[0].key, "Bearer made-up");
  assert.deepEqual(
    lines().map(({ usd, held }) => [usd, !!held]),
    [
      [0.25, true],
      [0.02, false],
      [0.25, true],
      [0.02, false],
    ],
  );
});

test("finds the cost at the end of a stream, in both formats", async (t) => {
  const { ask, spent } = await setup(t, (response, n) =>
    response.end(
      n === 1
        ? 'data: {"choices":[{}]}\n\ndata: {"choices":[],"usage":{"cost":0.5}}\n\ndata: [DONE]\n\n'
        : 'event: response.completed\ndata: {"response":{"usage":{"cost":0.25}}}\n\n',
    ),
  );
  await (await ask()).text();
  await (
    await ask("/api/v1/responses", {
      body: '{"model":"demo/one","max_output_tokens":23}',
    })
  ).text();
  assert.equal(await spent(), 0.75);
});

test("counts a request that the test gave up on", async (t) => {
  let finish;
  const { ask, spent } = await setup(t, (response) => {
    response.write('data: {"choices":[{}]}\n\n');
    finish = () => response.end('data: {"usage":{"cost":0.1}}\n\n');
  });
  const stop = new AbortController();
  await ask(undefined, { signal: stop.signal });
  stop.abort();
  await new Promise((resolve) => setTimeout(resolve, 50));
  finish();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await spent(), 0.1);
});

test("refuses at the limit, also with what earlier runs spent", async (t) => {
  const { ask, seen } = await setup(t, costs(0.3), {
    limit: 1,
    before: '{"id":"a","usd":0.5}\n',
  });
  assert.equal((await ask()).status, 200); // 0.8 now
  const refused = await ask();
  assert.equal(refused.status, 402);
  assert.match((await refused.json()).error.message, /\$0\.80 of \$1/);
  assert.equal(seen.length, 1);
});

test("requests at the same time can’t pass the limit together", async (t) => {
  const { ask } = await setup(t, costs(0.25), { limit: 0.6 });
  const all = await Promise.all([ask(), ask(), ask(), ask()]);
  assert.equal(all.filter((r) => r.status === 200).length, 2);
});

test("an unknown cost counts as the most it could be", async (t) => {
  const { ask, spent } = await setup(t, (response, n) =>
    n === 1 ? response.end("{}") : response.destroy(),
  );
  await (await ask()).text();
  assert.equal((await ask()).status, 502);
  assert.equal(await spent(), 0.5);
});

test("a counter that ended in the middle still counts that request", async (t) => {
  let arrived;
  const there = new Promise((resolve) => (arrived = resolve));
  const { ask, lines } = await setup(t, () => arrived());
  const stop = new AbortController();
  const asked = ask(undefined, { signal: stop.signal }).catch(() => {});
  await there;
  assert.deepEqual(
    lines().map(({ usd, held }) => [usd, held]),
    [[0.25, true]],
  );
  stop.abort();
  await asked;
});

test("refuses what nobody can put a price on", async (t) => {
  const { ask, seen } = await setup(t, costs(0));
  const good = { model: "demo/one", max_tokens: 5 };
  const says = (part) => ({ messages: [{ role: "user", content: [part] }] });
  for (const [more, at] of [
    [{ max_tokens: undefined }],
    [{ model: "demo/other" }],
    [{ n: 2 }],
    [{ plugins: [{ id: "web" }] }],
    [{ service_tier: "priority" }],
    [{ tools: [{ type: "openrouter:web_search" }] }],
    [{ tools: [{ type: "web_search_20250305" }] }, "/api/v1/messages"],
    [
      says({
        type: "file",
        file: { file_data: "data:application/pdf;base64,AA" },
      }),
    ],
    [{}, "/api/v1/responses"], // max_tokens isn't its limit
  ]) {
    const body = JSON.stringify({ ...good, ...more });
    assert.equal((await ask(at, { body })).status, 400, body);
  }
  assert.equal((await ask(undefined, { body: "no JSON" })).status, 400);
  assert.equal(seen.length, 0);
});

test("one expensive request can’t pass the limit", async (t) => {
  const { ask, seen } = await setup(t, costs(0));
  const large = JSON.stringify({ model: "demo/one", max_tokens: 1000 });
  assert.equal((await ask(undefined, { body: large })).status, 402);
  const both = {
    model: "demo/one",
    max_tokens: 5,
    max_completion_tokens: 9999,
  };
  assert.equal(
    (await ask(undefined, { body: JSON.stringify(both) })).status,
    402,
  );
  assert.equal(seen.length, 0);
});

test("a picture counts as a picture, other long text by its length", async (t) => {
  const { ask, spent } = await setup(t, (response) => response.end("{}"), {
    pricing: { prompt: "0.000002", completion: "0" },
  });
  const send = async (part) => {
    const before = await spent();
    const messages = [{ role: "user", content: [part] }];
    await (
      await ask(undefined, {
        body: JSON.stringify({ model: "demo/one", max_tokens: 5, messages }),
      })
    ).text();
    return (await spent()) - before;
  };
  const long = "A".repeat(400000);
  const url = "data:image/jpeg;base64," + long;
  const picture = await send({ type: "image_url", image_url: { url } });
  assert.ok(picture > 0.04 && picture < 0.05, String(picture));
  assert.ok((await send({ type: "text", text: long })) > 1.6);
});

test("a refused request costs nothing", async (t) => {
  const { ask, spent } = await setup(t, (response) =>
    response.writeHead(429).end("{}"),
  );
  assert.equal((await ask()).status, 429);
  assert.equal(await spent(), 0);
});

test("only the model addresses pass, and never from a web page", async (t) => {
  const { ask, get, seen } = await setup(t, costs(0));
  assert.equal((await get("/api/v1/key")).status, 404);
  assert.equal((await ask("/api/v1/keys")).status, 404);
  assert.equal(
    (await ask(undefined, { headers: { origin: "https://a.test" } })).status,
    403,
  );
  assert.equal(seen.length, 0);
  assert.equal((await get("//")).status, 404);
  assert.equal((await get("/api/v1/models")).status, 200);
});

test("won’t start without a key or with a broken list", () => {
  assert.throws(() => counter({ file: "/nowhere" }), /missing/);
  assert.throws(() => counter({ file: "/nowhere", key: "a\nb" }), /missing/);
  const file = path.join(os.tmpdir(), `broken-${process.pid}.jsonl`);
  fs.writeFileSync(file, '{"usd":"1"}\n');
  assert.throws(() => counter({ file, key: "made-up" }), /Bad line/);
  fs.rmSync(file);
});
