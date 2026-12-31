// The OpenAI chat format: Google, OpenRouter and every server someone adds.
const { Failure, codeFor } = require("./failure");
const { stream, inline } = require("./wire");

const headers = (key) => (key ? { authorization: "Bearer " + key } : {});

function body({
  id,
  model,
  think,
  system,
  history,
  text,
  picture,
  tools,
  must,
}) {
  // Only OpenRouter passes this mark on, and only Claude needs it.
  const cached = id === "openrouter" && /claude/.test(model);
  return {
    model,
    stream: true,
    // OpenRouter always sends its figures and has no use for this.
    ...(id !== "openrouter" && { stream_options: { include_usage: true } }),
    // Left out for other servers, because some refuse one name and some the other.
    ...((id === "openrouter" || id === "google") && { max_tokens: 16_000 }),
    ...think,
    ...(tools.length && {
      tools: tools.map(({ name, description, schema }) => ({
        type: "function",
        function: { name, description, parameters: schema },
      })),
      ...(must && { tool_choice: "required" }),
    }),
    messages: [
      {
        role: "system",
        content: cached
          ? system.map((part, i) => ({
              type: "text",
              text: part,
              ...(i === system.length - 1 && {
                cache_control: { type: "ephemeral" },
              }),
            }))
          : system.join("\n\n"),
      },
      {
        role: "user",
        content:
          picture || (cached && history)
            ? [
                ...(history
                  ? [
                      {
                        type: "text",
                        text: history,
                        ...(cached && {
                          cache_control: { type: "ephemeral" },
                        }),
                      },
                    ]
                  : []),
                ...(picture
                  ? [
                      {
                        type: "image_url",
                        image_url: { url: inline(picture).url },
                      },
                    ]
                  : []),
                { type: "text", text },
              ]
            : [history, text].filter(Boolean).join("\n\n"),
      },
    ],
  };
}

function counts(u) {
  const all = u.prompt_tokens ?? 0;
  const { cached_tokens: read = 0, cache_write_tokens: write = 0 } =
    u.prompt_tokens_details ?? {};
  return {
    newIn: Math.max(0, all - read - write),
    cacheRead: read,
    cacheWrite: write,
    // Google counts hidden thinking only in the total, but charges for it.
    out: Math.max(u.completion_tokens ?? 0, (u.total_tokens ?? 0) - all),
    ...(Number.isFinite(u.cost) && { chargedUsd: u.cost }),
  };
}

async function ask(ask) {
  const { base, path, service, key, onText } = ask;
  const calls = [];
  let text = "";
  let used;
  let finish;
  for await (const e of stream({
    ...ask,
    url: base + path,
    headers: headers(key),
    body: body(ask),
  })) {
    if (e.error)
      throw new Failure(
        codeFor(Number(e.error.code), JSON.stringify(e.error)),
        service,
        true,
      );
    if (e.usage) used = e.usage;
    const choice = e.choices?.[0];
    if (!choice) continue;
    finish = choice.finish_reason ?? finish;
    const part = choice.delta ?? choice.message ?? {}; // message: a server that doesn't stream
    if (part.refusal) finish = "content_filter";
    if (typeof part.content === "string" && part.content) {
      text += part.content;
      onText?.(part.content);
    }
    for (const piece of part.tool_calls ?? []) {
      // Some servers leave the index out and send each call whole.
      const at = piece.index ?? (piece.id ? calls.length : calls.length - 1);
      const call = (calls[at] ??= { name: "", json: "" });
      call.name += piece.function?.name ?? "";
      call.json += piece.function?.arguments ?? "";
    }
  }
  const usage = used ? counts(used) : true;
  if (finish === "content_filter") throw new Failure("blocked", service, usage);
  if (finish !== "stop" && finish !== "tool_calls")
    throw new Failure("unreadable", service, usage);
  return { usage, text, calls: calls.filter(Boolean) };
}

module.exports = { ask, headers };
