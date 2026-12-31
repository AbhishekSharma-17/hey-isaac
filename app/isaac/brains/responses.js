// OpenAI's own format, for a key and for a ChatGPT plan. The plan refuses many
// settings (docs/ARCHITECTURE.md 22.5), so only those go out that it takes.
// developers.openai.com/siwc/token-sharing-open-source/models-and-inference
const { Failure, codeFor } = require("./failure");
const { stream, inline } = require("./wire");
const { headers } = require("./chat");

const body = ({
  model,
  think,
  system,
  history,
  text,
  picture,
  tools,
  must,
  hurry,
}) => ({
  model,
  store: false,
  stream: true,
  // Half the time for an answer, measured on 31 December 2026. With a key it costs
  // double, so only a plan asks for it. The plan's answer still says "default".
  ...(hurry && { service_tier: "priority" }),
  ...think,
  instructions: system.join("\n\n"),
  input: [
    {
      role: "user",
      content: [
        ...(history ? [{ type: "input_text", text: history }] : []),
        ...(picture
          ? [
              {
                type: "input_image",
                image_url: inline(picture).url,
                detail: "original", // anything else may shrink it
              },
            ]
          : []),
        { type: "input_text", text },
      ],
    },
  ],
  ...(tools.length && {
    tools: tools.map(({ name, description, schema }) => ({
      type: "function",
      name,
      description,
      parameters: schema,
      strict: false,
    })),
    ...(must && { tool_choice: "required" }),
  }),
});

function counts(u) {
  const { cached_tokens: read = 0, cache_write_tokens: write = 0 } =
    u.input_tokens_details ?? {};
  return {
    newIn: Math.max(0, (u.input_tokens ?? 0) - read - write),
    cacheRead: read,
    cacheWrite: write,
    out: u.output_tokens ?? 0,
  };
}

const responsesAt = (base) => base + "/responses";

async function ask(ask) {
  const { service, base, key, onText } = ask;
  const calls = [];
  let text = "";
  let refused = false;
  let end;
  for await (const e of stream({
    ...ask,
    url: responsesAt(base),
    headers: headers(key),
    body: body(ask),
  })) {
    if (e.type === "response.output_text.delta") {
      text += e.delta;
      onText?.(e.delta);
    } else if (e.type === "response.refusal.delta") refused = true;
    else if (
      e.type === "response.output_item.done" &&
      e.item.type === "function_call"
    )
      calls.push({ name: e.item.name, json: e.item.arguments });
    else if (
      ["response.completed", "response.failed", "response.incomplete"].includes(
        e.type,
      )
    )
      end = e;
    else if (e.type === "error") end = { type: e.type, response: { error: e } };
  }
  const usage = end?.response?.usage ? counts(end.response.usage) : true;
  if (end?.type === "response.failed" || end?.type === "error")
    throw new Failure(
      codeFor(0, JSON.stringify(end.response.error ?? "")),
      service,
      usage,
    );
  if (refused) throw new Failure("blocked", service, usage);
  if (end?.type !== "response.completed")
    throw new Failure("unreadable", service, usage);
  return { usage, text, calls };
}

module.exports = { ask, responsesAt };
