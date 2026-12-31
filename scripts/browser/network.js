// The internet of the checks: a name server and one web server that stands for
// all websites, on a “public” and on a “private” address of this container.
const { createSocket } = require("node:dgram");
const { readFileSync } = require("node:fs");
const { createServer } = require("node:https");
const net = require("node:net");
const { pages } = require("./pages");

// On a Mac both are the computer itself: mac.js sends every name there.
const isMac = process.platform === "darwin";
const PUBLIC = isMac ? "127.0.0.1" : "93.184.216.34";
const PRIVATE = isMac ? "::1" : "192.168.1.1";
const PORT = isMac ? 8443 : 443;
const KEYS = process.env.KEYS ?? "/tmp";

async function startNetwork() {
  const seen = []; // { host, path, on, cookie }
  const lines = []; // connections to the private address that aren't web pages
  const lookups = new Map();

  const names = createSocket("udp4");
  names.on("message", (message, { port, address }) => {
    const parts = [];
    let i = 12;
    for (; message[i]; i += message[i] + 1)
      parts.push(message.toString("ascii", i + 1, i + 1 + message[i]));
    const name = parts.join(".");
    const isFour = message.readUInt16BE(i + 1) === 1;
    if (isFour) lookups.set(name, (lookups.get(name) ?? 0) + 1);
    const isPrivate =
      name.startsWith("private") ||
      (name.startsWith("changing") && lookups.get(name) > 1);
    const known = isFour && !name.startsWith("unknown");
    const head = Buffer.from([message[0], message[1], 0x81, 0x80]);
    const counts = Buffer.from([0, 1, 0, known ? 1 : 0, 0, 0, 0, 0]);
    const answer = Buffer.from([
      ...[0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4],
      ...(isPrivate ? PRIVATE : PUBLIC).split(".").map(Number),
    ]);
    const reply = [head, counts, message.subarray(12, i + 5)];
    names.send(
      Buffer.concat(known ? [...reply, answer] : reply),
      port,
      address,
    );
  });
  if (!isMac)
    await new Promise((resolve) => names.bind(53, "127.0.0.1", resolve));

  const keys = {
    key: readFileSync(KEYS + "/key.pem"),
    cert: readFileSync(KEYS + "/cert.pem"),
  };
  const answering = async (request, response) => {
    const { host, cookie = "" } = request.headers;
    const url = new URL(request.url, "https://" + host);
    const on = request.socket.localAddress;
    seen.push({ host, path: url.pathname, on, cookie, url: url.href });
    const page = pages[url.pathname];
    if (!page) return response.writeHead(404).end("nothing");
    const answer = page(url, request);
    const { status = 200, headers, body = "", wait, isEndless } = answer;
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    response.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      ...headers,
    });
    if (isEndless) response.write(body);
    else response.end(body);
  };
  for (const at of isMac ? [PUBLIC, PRIVATE] : ["0.0.0.0"])
    await new Promise((resolve) =>
      createServer(keys, answering).listen(PORT, at, resolve),
    );
  const other = net.createServer((line) => {
    lines.push(line.localPort);
    line.on("error", () => {});
  });
  await new Promise((resolve) => other.listen(5555, PRIVATE, resolve));
  const quic = createSocket(isMac ? "udp6" : "udp4");
  quic.on("message", () => lines.push("udp"));
  await new Promise((resolve) => quic.bind(PORT, PRIVATE, resolve));

  return {
    seen,
    lines,
    /** What reached the private computer, as "host/path". */
    onPrivate: () =>
      seen.filter((s) => s.on === PRIVATE).map((s) => s.host + s.path),
  };
}

module.exports = { startNetwork };
