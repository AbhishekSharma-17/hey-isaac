// Claude through its own address. platform.claude.com/docs/en/api/messages
const { Failure } = require("./failure");
const { stream, inline } = require("./wire");

const headers = (key) => ({
  "x-api-key": key,
  "anthropic-version": "2026-10-21",
});

function body({ model, think, system, history, text, picture, tools, must }) {
  const image = picture && inline(picture);
  return {
    model,
    stream: true,
    max_tokens: 16_000, // hidden thinking counts too
    ...think,
    ...(tools.length && {
      tools: tools.map(({ name, description, schema }) => ({
        name,
        description,
        input_schema: schema,
      })),
      ...(must && { tool_choice: { type: "any" } }),
    }),
    system: system.map((part, i) => ({
      type: "text",
      text: part,
      ...(i === system.length - 1 && { cache_control: { type: "ephemeral" } }),
    })),
    messages: [
      {
        role: "user",
        content: [
          // It only grows at its end, so most of it is read from the cache.
          ...(history
            ? [
                {
                  type: "text",
                  text: history,
                  cache_control: { type: "ephemeral" },
                },
              ]
            : []),
          { type: "text", text },
          ...(image
            ? [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: image.type,
                    data: image.data,
                  },
                },
              ]
            : []),
        ],
      },
    ],
  };
}

const counts = (u) => ({
  newIn: u.input_tokens ?? 0, // Anthropic leaves the cached ones out
  cacheRead: u.cache_read_input_tokens ?? 0,
  cacheWrite: u.cache_creation_input_tokens ?? 0,
  out: u.output_tokens ?? 0,
});

async function ask(ask) {
  const { service, base, key, onText } = ask;
  const blocks = [];
  let used;
  let stop;
  for await (const e of stream({
    ...ask,
    url: base + "/messages",
    headers: headers(key),
    body: body(ask),
  })) {
    if (e.type === "message_start") used = { ...e.message.usage };
    else if (e.type === "content_block_start")
      blocks[e.index] = { ...e.content_block, text: "", json: "" };
    else if (e.type === "content_block_delta") {
      const block = blocks[e.index] ?? {};
      if (e.delta.type === "text_delta") {
        block.text += e.delta.text;
        onText?.(e.delta.text);
      } else if (e.delta.type === "input_json_delta")
        block.json += e.delta.partial_json;
    } else if (e.type === "message_delta") {
      used = { ...used, ...e.usage };
      stop = e.delta.stop_reason;
    }
  }
  const usage = used ? counts(used) : true;
  if (stop === "refusal") throw new Failure("blocked", service, usage);
  if (stop !== "end_turn" && stop !== "tool_use")
    throw new Failure("unreadable", service, usage);
  const all = blocks.filter(Boolean);
  return {
    usage,
    text: all.map((b) => b.text).join(""),
    calls: all
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ name: b.name, json: b.json })),
  };
}

module.exports = { ask, headers };
