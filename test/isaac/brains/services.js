// Pretend services for the tests of Brains: made-up answers in the exact forms
// from each service's documentation. No test reaches a network.
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { after } = require("node:test");
const { part } = require("../../../app/isaac/parts");
const { createBrains } = require("../../../app/isaac/brains");
const { pretend } = require("../pretend/part");

const later = (ms, signal) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
const sse = (events, end = "") =>
  new Response(
    events
      .map((e) => `event: ${e.type ?? "x"}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("") + end,
    { headers: { "content-type": "text/event-stream" } },
  );
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });

/** An answer { text?, calls?: { act: {…} }, usage? } in the form of the address that was asked. */
function answerFor(
  url,
  { text = "", calls = {}, usage = {}, stop, cost } = {},
) {
  const tools = Object.entries(calls).map(([name, input]) => [
    name,
    typeof input === "string" ? input : JSON.stringify(input),
  ]);
  const { fresh = 1000, read = 0, write = 0, out = 100 } = usage;
  if (url.endsWith("/messages"))
    return sse([
      {
        type: "message_start",
        message: {
          usage: {
            input_tokens: fresh,
            cache_read_input_tokens: read,
            cache_creation_input_tokens: write,
            output_tokens: 1,
          },
        },
      },
      { type: "ping" },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      },
      ...(text.match(/.{1,5}/gs) ?? []).map((piece) => ({
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: piece },
      })),
      { type: "content_block_stop", index: 0 },
      ...tools.flatMap(([name, input], i) => [
        {
          type: "content_block_start",
          index: i + 1,
          content_block: { type: "tool_use", id: "t" + i, name, input: {} },
        },
        ...input.match(/.{1,20}/gs).map((piece) => ({
          type: "content_block_delta",
          index: i + 1,
          delta: { type: "input_json_delta", partial_json: piece },
        })),
        { type: "content_block_stop", index: i + 1 },
      ]),
      {
        type: "message_delta",
        delta: {
          stop_reason: stop ?? (tools.length ? "tool_use" : "end_turn"),
        },
        usage: { output_tokens: out },
      },
      { type: "message_stop" },
    ]);
  if (url.endsWith("/responses"))
    return new Response(
      sse([
        { type: "response.created", response: {} },
        ...(text.match(/.{1,5}/gs) ?? []).map((delta) => ({
          type: "response.output_text.delta",
          delta,
        })),
        ...tools.map(([name, args]) => ({
          type: "response.output_item.done",
          item: { type: "function_call", name, arguments: args },
        })),
        {
          type: stop ?? "response.completed",
          response: {
            usage: {
              input_tokens: fresh + read + write,
              input_tokens_details: {
                cached_tokens: read,
                cache_write_tokens: write,
              },
              output_tokens: out,
            },
          },
        },
      ]).body, // the ChatGPT plan's stream comes without a content type
    );
  return sse(
    [
      ...(text.match(/.{1,5}/gs) ?? []).map((content) => ({
        choices: [{ index: 0, delta: { content }, finish_reason: null }],
      })),
      ...tools.map(([name, args], index) => ({
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                { index, id: "t" + index, function: { name, arguments: args } },
              ],
            },
            finish_reason: null,
          },
        ],
      })),
      {
        choices: [
          {
            index: 0,
            delta: {},
            finish_reason: stop ?? (tools.length ? "tool_calls" : "stop"),
          },
        ],
      },
      {
        choices: [],
        usage: {
          prompt_tokens: fresh + read + write,
          completion_tokens: out,
          prompt_tokens_details: {
            cached_tokens: read,
            cache_write_tokens: write,
          },
          ...(cost !== undefined && { cost }),
        },
      },
    ],
    "data: [DONE]\n\n",
  );
}

/**
 * A `request` function. handler(body, url, options) gives a Response, a value for
 * answerFor, or a promise. calls: { url, headers, body, signal } in order.
 */
function services(handler) {
  const calls = [];
  const request = async (url, options = {}) => {
    options.signal?.throwIfAborted();
    const body =
      typeof options.body === "string"
        ? JSON.parse(options.body)
        : options.body;
    calls.push({ ...options, url, body });
    const answer = await handler(body, url, options);
    options.signal?.throwIfAborted();
    return answer instanceof Response ? answer : answerFor(url, answer);
  };
  return { request, calls };
}

/** Electron's safeStorage. It only turns the text around, so that a plain key is easy to spot. */
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from([...text].reverse().join("")),
  decryptString: (data) => [...data.toString()].reverse().join(""),
};

const spec = (name, input = {}, risk = 1) => ({
  name,
  description: `does ${name}`,
  version: 1,
  input,
  risk,
  lock: "app",
  undo: false,
});
const actions = [
  spec("open_app", { properties: { app: {} }, required: ["app"] }),
  spec("press", { properties: {} }),
  spec("fill", { properties: {} }),
  spec("scroll", { properties: { down: {}, right: {} }, required: [] }),
  spec("media", {
    properties: { do: { enum: ["play", "pause"] } },
    required: ["do"],
  }),
  spec("click", {}),
];
const control = (ref, role, name, more) => ({
  ref,
  role,
  name,
  x: 100 * ref,
  y: 50,
  w: 80,
  h: 20,
  ...more,
});
const view = (more) => ({
  frameId: 1,
  at: 1,
  picture: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  width: 1440,
  height: 900,
  area: { x: 0, y: 0, w: 1440, h: 900 },
  app: { pid: 1, name: "Safari", id: "com.example.browser" },
  window: "Shop",
  where: "screen",
  controls: [
    control(1, "link", "Cart, 0 items"),
    control(2, "text box", "Search products", { filled: false }),
    control(3, "button", "Search"),
  ],
  complete: true,
  ...more,
});
const input = (more) => ({
  taskId: "t1",
  epoch: 0,
  request: "Press Search",
  view: view(),
  ...more,
});

const folders = [];
after(() => {
  for (const f of folders) rmSync(f, { recursive: true, force: true });
});
const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "brains-"));
  folders.push(made);
  return made;
};

/**
 * Brains with pretend neighbours, checked by parts.js on every call.
 * keys: services that get a key. settings: what personal.get answers.
 */
async function brainsWith(
  handler,
  { keys = ["anthropic"], settings = {}, ...more } = {},
) {
  const net = services(handler);
  const personal = pretend("personal", {
    get: (key) => settings[key] ?? (key === "decisions" ? true : undefined),
    playbooks: () => more.playbooks ?? [],
    context: () => more.context ?? { stable: [], perRequest: "" },
  });
  const gate = pretend("gate", {
    actions: () => more.actions ?? actions,
    ask: () =>
      typeof more.answer === "function" ? more.answer() : more.answer,
  });
  const commands = pretend("commands", {
    tools: [],
    brief: () => more.brief ?? "",
  });
  const where = more.folder ?? folder();
  const brains = part(
    "brains",
    createBrains({
      request: net.request,
      storage: more.storage ?? storage,
      openSocket: more.openSocket,
      openPage: more.openPage ?? (() => {}),
      folder: where,
      gate,
      personal,
      commands,
      compare: more.compare,
      now: more.now,
    }),
  );
  for (const id of keys)
    await brains.connect({ id, name: id, key: `${id}-key` });
  return {
    brains,
    calls: net.calls,
    gate,
    personal,
    commands,
    folder: where,
    settings,
  };
}

/** Gemini's answer to our questions: { name: id or true/false or [value, confidence] }. */
const decided = (values, usage = { total_input_tokens: 4000 }) =>
  json({
    answers: Object.fromEntries(
      Object.entries(values).map(([name, v]) => {
        const [value, confidence = 0.97] = [v].flat();
        return [
          name,
          typeof value === "boolean"
            ? {
                type: "noul",
                noul: value ? confidence : 1 - confidence,
                confidence,
              }
            : { type: "choice", choice: value, confidence },
        ];
      }),
    ),
    usage,
  });
const calm = { blocked: false, risky: false, size: "one" };

/** The question itself: what stands before it is the conversation so far. */
const textIn = (body) =>
  body.messages[0].content.findLast((c) => c.type === "text").text;

module.exports = {
  actions,
  answerFor,
  brainsWith,
  calm,
  control,
  decided,
  folder,
  input,
  json,
  later,
  services,
  spec,
  sse,
  storage,
  textIn,
  view,
};
