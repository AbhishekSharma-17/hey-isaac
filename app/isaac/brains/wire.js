// One request to a service. `request` works like the browser's own and comes
// from the app, so this file opens no connection by itself.
const { events } = require("./chat-stream");
const { Failure, codeFor } = require("./failure");

// Each word of an answer comes with some 300 bytes around it, and an answer may have 16,000.
const mostBytes = 16 * 1024 * 1024;

const refusal = async (response, service) =>
  new Failure(
    codeFor(response.status, (await response.text()).slice(0, 20_000)),
    service,
  );

/** Only our own reasons leave this file, because others can repeat the address or the key. */
function reason(error, { signal, quiet, service, sent }) {
  if (error instanceof Failure) return error;
  if (signal?.aborted) return new Failure("stopped", service, true);
  if (quiet.aborted) return new Failure("slow", service, true);
  if (!sent) return new Failure("offline", service);
  const broken = /invalid response|too large/.test(error.message);
  return new Failure(broken ? "unreadable" : "failed", service, true);
}

/**
 * The events of a streamed answer. It gives up after `silence` ms without one,
 * or after `total` ms in all.
 * A server that doesn't stream gives its whole answer as one event.
 */
async function* stream({
  request,
  url,
  headers,
  body,
  service,
  signal,
  silence,
  total,
}) {
  const quiet = new AbortController();
  let timer;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => quiet.abort(), silence);
  };
  const both = AbortSignal.any([quiet.signal, ...(signal ? [signal] : [])]);
  const whole = total && setTimeout(() => quiet.abort(), total);
  let sent = false;
  heard();
  try {
    both.throwIfAborted();
    const response = await request(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      redirect: "error", // a key never follows to another address
      signal: both,
    });
    if (!response.ok) throw await refusal(response, service);
    sent = true;
    heard();
    // ChatGPT's stream names no type at all, so only plain JSON is not a stream.
    if (/application\/json/.test(response.headers.get("content-type") ?? "")) {
      yield await response.json();
      return;
    }
    for await (const event of events(response.body, both, mostBytes)) {
      heard();
      yield event;
    }
  } catch (error) {
    throw reason(error, { signal, quiet: quiet.signal, service, sent });
  } finally {
    clearTimeout(timer);
    clearTimeout(whole);
  }
}

/** One request with one JSON answer. form: a FormData instead of a body, which names its own type. */
async function json({
  request,
  url,
  headers,
  body,
  form,
  service,
  signal,
  ms,
}) {
  const quiet = AbortSignal.timeout(ms);
  const both = AbortSignal.any([quiet, ...(signal ? [signal] : [])]);
  let sent = false;
  try {
    both.throwIfAborted();
    const response = await request(url, {
      ...((body || form) && {
        method: "POST",
        body: form ?? JSON.stringify(body),
      }),
      headers: {
        ...(body && { "content-type": "application/json" }),
        ...headers,
      },
      redirect: "error",
      signal: both,
    });
    if (!response.ok) throw await refusal(response, service);
    sent = true;
    return await response.json().catch((error) => {
      both.throwIfAborted();
      throw error instanceof SyntaxError ? Error("invalid response") : error;
    });
  } catch (error) {
    throw reason(error, { signal, quiet, service, sent });
  }
}

/** "data:image/jpeg;base64,…" and its two halves. */
function inline(picture) {
  const [a, b] = picture;
  const type =
    a === 0x89 && b === 0x50
      ? "image/png"
      : a === 0x52 && b === 0x49
        ? "image/webp"
        : "image/jpeg";
  const data = Buffer.from(picture).toString("base64");
  return { type, data, url: `data:${type};base64,${data}` };
}

module.exports = { stream, json, inline };
