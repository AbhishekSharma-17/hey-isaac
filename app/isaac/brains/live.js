// A connection that stays open, for services that offer one. It only carries the same
// question a second way: every question is still whole and stands alone, so any model can
// take over at any time. Without the handshake the first words come 0.4 s sooner (measured
// on 31 December 2026). If anything is wrong with it, the question goes out as usual.
// developers.openai.com/api/docs/guides/websocket-mode
const ends = ["response.completed", "response.failed", "response.incomplete"];
const OPEN = 1; // WebSocket.OPEN

/**
 * request: like the browser's own. open(url, { headers }) -> a WebSocket, or a promise of one.
 * idleMs: after that long it closes, because it may be dead after a sleep.
 * signMs: so long the service has for its first sign.
 */
function createLive({ request, open, idleMs = 60_000, signMs = 5000 }) {
  let held = null; // { url, key, ws, isFree, hear, fail }: the newest one
  let timer;
  const fits = (one, url, headers) =>
    one?.url === url && one.key === headers.authorization;

  function drop(one) {
    if (held === one) held = null;
    one.ws?.close();
    one.fail?.();
  }
  function rest() {
    clearTimeout(timer);
    timer = setTimeout(() => held?.isFree && drop(held), idleMs);
    timer.unref?.();
  }

  /** Opens it ahead, so that the next question finds it open. */
  function ready(url, headers) {
    if (fits(held, url, headers)) return rest();
    if (held?.isFree) drop(held);
    const one = { url, key: headers.authorization, isFree: true };
    held = one;
    const lost = () => drop(one);
    const { authorization } = headers;
    Promise.resolve()
      .then(() =>
        open(url.replace(/^https:/, "wss:"), { headers: { authorization } }),
      )
      .then((ws) => {
        one.ws = ws;
        Object.assign(ws, { onclose: lost, onerror: lost });
        ws.onmessage = ({ data }) => one.hear?.(data);
        if (held !== one) ws.close();
      })
      .catch(lost);
    rest();
  }

  /** The answer in the form of a usual one, or null if the open connection didn't take it. */
  function send(one, { body, signal }) {
    const { stream: _, ...question } = JSON.parse(body);
    const text = new TextEncoder();
    return new Promise((resolve, reject) => {
      let out = null; // the answer, once it has begun
      const over = () => {
        clearTimeout(sign);
        signal?.removeEventListener("abort", stop);
        Object.assign(one, { hear: null, fail: null });
      };
      const fail = () => {
        over();
        if (out) out.error(Error("the connection was lost"));
        else resolve(null);
      };
      const stop = () => {
        over();
        if (out) out.error(signal.reason);
        else reject(signal.reason);
        drop(one); // nothing else ends an answer that is under way
        ready(one.url, { authorization: one.key });
      };
      const sign = setTimeout(() => drop(one), signMs);
      one.fail = fail;
      one.hear = (data) => {
        const event = JSON.parse(data);
        if (!out) {
          // The usual way gives the reason with its number.
          if (event.type === "error") return drop(one);
          clearTimeout(sign);
          const type = { "content-type": "text/event-stream" };
          const start = (controller) => (out = controller);
          resolve(
            new Response(new ReadableStream({ start }), { headers: type }),
          );
        }
        out.enqueue(text.encode(`data: ${JSON.stringify(event)}\n\n`));
        if (event.type !== "error" && !ends.includes(event.type)) return;
        over();
        out.close();
        if (event.type === "error" || held !== one) return drop(one);
        one.isFree = true;
        rest();
      };
      signal?.addEventListener("abort", stop, { once: true });
      one.isFree = false;
      one.ws.send(JSON.stringify({ type: "response.create", ...question }));
    });
  }

  /** Works like `request`. */
  async function ask(url, init) {
    init.signal?.throwIfAborted();
    const one = held;
    const isOpen =
      fits(one, url, init.headers) && one.isFree && one.ws?.readyState === OPEN;
    try {
      const answer = isOpen && (await send(one, init));
      return answer || (await request(url, init));
    } finally {
      ready(url, init.headers); // for the next one
    }
  }

  return { ask, ready };
}

module.exports = { createLive };
