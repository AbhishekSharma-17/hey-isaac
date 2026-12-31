// The small door through which the browser brings back the ChatGPT sign-in.
// Only this computer can reach it, only while a sign-in runs, and only once.
const { createServer } = require("node:http");

const page = (text) =>
  `<!doctype html><meta charset="utf-8"><title>Isaac</title><p style="font:20px system-ui;padding:40px">${text}</p>`;

/**
 * waitForCallback({ state, ms, signal }) -> { port, answer }
 * answer: a promise of the address' parameters. It fails after `ms`.
 */
async function waitForCallback({ state, ms, signal }) {
  const server = createServer();
  const { promise: answer, resolve, reject } = Promise.withResolvers();
  let taken = false;
  server.on("request", (req, res) => {
    const url = URL.parse(req.url, "http://127.0.0.1");
    const own = `127.0.0.1:${server.address()?.port}`;
    // A page that guesses can't end or fake the sign-in: it is turned away and the wait goes on.
    if (
      taken ||
      req.method !== "GET" ||
      req.headers.host !== own ||
      url?.pathname !== "/auth/callback" ||
      url.searchParams.get("state") !== state
    )
      return res.writeHead(404, { connection: "close" }).end();
    taken = true;
    const ok = url.searchParams.has("code");
    res
      .writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'",
        "referrer-policy": "no-referrer",
        "cache-control": "no-store",
        connection: "close",
      })
      .end(
        page(
          ok
            ? "Done. You can close this tab and go back to Isaac."
            : "You are not signed in. You can close this tab and go back to Isaac.",
        ),
        () => resolve(url.searchParams),
      );
  });
  const timer = setTimeout(
    () => reject(Error("Nobody signed in within five minutes. Try again.")),
    ms,
  );
  const stop = () => reject(Error("The sign-in was stopped."));
  signal?.addEventListener("abort", stop, { once: true });
  const close = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    server.close();
    server.closeAllConnections();
  };
  answer.then(close, close);
  await new Promise((open, no) =>
    server.once("error", no).listen(0, "127.0.0.1", open),
  ).catch((error) => {
    reject(error);
    throw error;
  });
  return { port: server.address().port, answer };
}

module.exports = { waitForCallback };
