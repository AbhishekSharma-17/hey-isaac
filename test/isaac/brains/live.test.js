// The connection that stays open: only another way to send the same question.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLive } = require("../../../app/isaac/brains/live");
const { ask } = require("../../../app/isaac/brains/responses");

const later = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const event = (type, more) => ({ type, ...more });
const answer = (text) => [
  event("response.created"),
  event("response.output_text.delta", { delta: text }),
  event("response.completed", {
    response: { usage: { input_tokens: 9, output_tokens: 1 } },
  }),
];

/** says(question, socket): what the service does with a question over the open connection. */
function setup(says, options) {
  const sockets = [];
  const plain = [];
  const live = createLive({
    async request(url, init) {
      plain.push(JSON.parse(init.body));
      const lines = answer("usual").map(
        (e) => `data: ${JSON.stringify(e)}\n\n`,
      );
      return new Response(lines.join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
    open(url, { headers }) {
      const ws = { url, headers, readyState: 1, sent: [] };
      ws.tell = (...events) =>
        events.forEach((e) => ws.onmessage({ data: JSON.stringify(e) }));
      ws.close = () => {
        if (ws.readyState === 3) return;
        ws.readyState = 3;
        queueMicrotask(() => ws.onclose?.());
      };
      ws.send = (data) => {
        ws.sent.push(JSON.parse(data));
        queueMicrotask(() => says(ws.sent.at(-1), ws));
      };
      sockets.push(ws);
      return ws;
    },
    ...options,
  });
  const question = (text, more) =>
    ask({
      service: "OpenAI",
      base: "https://api.example.com/v1",
      key: "one",
      model: "m",
      system: ["You help"],
      text,
      tools: [],
      silence: 1000,
      request: live.ask,
      ...more,
    });
  return { live, question, sockets, plain };
}

test("SPD-5 the first question goes the usual way, and the next ones over one open connection, each whole", async () => {
  const s = setup((_, ws) => ws.tell(...answer("open")));
  assert.equal((await s.question("a")).text, "usual");
  await later();
  const got = await s.question("b");
  assert.deepEqual([got.text, got.usage.newIn], ["open", 9]);
  assert.equal((await s.question("c")).text, "open");
  assert.equal(s.sockets.length, 1);
  const [ws] = s.sockets;
  assert.equal(ws.url, "wss://api.example.com/v1/responses");
  assert.deepEqual(ws.headers, { authorization: "Bearer one" });
  for (const [i, sent] of ws.sent.entries()) {
    assert.equal(sent.type, "response.create");
    assert.equal(sent.instructions, "You help");
    assert.equal(sent.input[0].content[0].text, ["b", "c"][i]);
    assert.equal(sent.store, false);
    assert.ok(!("previous_response_id" in sent) && !("stream" in sent));
  }
});

test("SPD-5 a second question at the same time goes the usual way", async () => {
  const s = setup(() => {});
  await s.question("a");
  await later();
  const slow = s.question("b");
  await later();
  assert.equal((await s.question("c")).text, "usual");
  s.sockets[0].tell(...answer("open"));
  assert.equal((await slow).text, "open");
});

for (const [what, says, options] of [
  ["refuses", (_, ws) => ws.tell(event("error", { status: 429 }))],
  ["closes", (_, ws) => ws.close()],
  ["says nothing", () => {}, { signMs: 20 }],
])
  test(`SPD-5 if the open connection ${what}, the question goes the usual way and a new one opens`, async () => {
    const s = setup(says, options);
    await s.question("a");
    await later();
    assert.equal((await s.question("b")).text, "usual");
    await later();
    assert.equal(s.plain.length, 2);
    assert.equal(s.sockets.length, 2);
    assert.equal(s.sockets[0].readyState, 3);
  });

test("a connection that breaks in the middle of an answer is a failure, and nothing is asked twice", async () => {
  const s = setup((_, ws) => {
    ws.tell(...answer("open").slice(0, 2));
    setTimeout(() => ws.close(), 5);
  });
  await s.question("a");
  await later();
  await assert.rejects(s.question("b"), { code: "unreadable" });
  assert.equal(s.plain.length, 1);
});

test("CTL-9 new words end an answer at once, and the next question finds a new connection open", async () => {
  const s = setup(({ input }, ws) => {
    ws.tell(event("response.created"));
    if (input[0].content[0].text === "c") ws.tell(...answer("open").slice(1));
  });
  await s.question("a");
  await later();
  const stop = new AbortController();
  const old = s.question("b", { signal: stop.signal });
  await later();
  stop.abort();
  await assert.rejects(old, { code: "stopped" });
  await later();
  assert.equal(s.sockets[0].readyState, 3);
  assert.equal((await s.question("c")).text, "open");
});

test("an idle connection closes, and another key gets its own", async () => {
  const s = setup((_, ws) => ws.tell(...answer("open")), { idleMs: 20 });
  s.live.ready("https://api.example.com/v1/responses", { authorization: "x" });
  await later();
  s.live.ready("https://api.example.com/v1/responses", { authorization: "y" });
  await later();
  assert.deepEqual(
    s.sockets.map((ws) => ws.readyState),
    [3, 1],
  );
  await later(40);
  assert.equal(s.sockets[1].readyState, 3);
});
