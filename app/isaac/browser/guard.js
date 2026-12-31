// The browser's session: who a page may talk to, and what it never gets. It
// checks the address before a request leaves, and once more the computer that
// answered, before the page gets anything of it.
const { randomUUID } = require("node:crypto");
const { networkInterfaces } = require("node:os");
const { browserURL, isOwn, isPublic } = require("./address");

const KNOWN_MS = 30_000; // how long a lookup counts
const MOST = 500; // names

const reasons = {
  scheme: "Isaac’s own browser opens only secure https addresses.",
  network:
    "This address leads to this computer or its own network, so Isaac’s own browser doesn’t open it.",
  unknown: "I couldn’t find out where this address leads.",
};

/** “Electron” and Isaac's name in it would tell every site who is there. */
const plainAgent = (agent) =>
  agent.replace(/ (?!Mozilla|AppleWebKit|Chrome|Safari)[\w.-]+\/[\d.]+/g, "");

/** createGuard({ session }) -> { session, refusal(webContentsId), check(address) } */
function createGuard({ session: sessions, interfaces = networkInterfaces }) {
  const isOpen = (ip) => isPublic(ip) && !isOwn(ip, interfaces());
  const session = sessions.fromPartition("browser-" + randomUUID(), {
    cache: false,
  });
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_wc, _what, answer) => answer(false));
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, answer) => answer({}));
  session.setSpellCheckerLanguages([]); // it would download a word list
  session.setSpellCheckerEnabled(false);
  session.setUserAgent(plainAgent(session.getUserAgent()));

  const known = new Map(); // host -> { until, answer }
  const refused = new Map(); // webContents id -> why its page didn't open
  const files = new Map(); // request id -> { of: webContents id, at }

  async function lookUp(url) {
    // With a proxy the proxy itself connects, and only it knows where to.
    const isProxied = (await session.resolveProxy(url.href)) !== "DIRECT";
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    if (/^[\d.]+$/.test(literal) || literal.includes(":"))
      return { isProxied, why: isOpen(literal) ? null : "network" };
    const found = await session.resolveHost(literal).then(
      ({ endpoints }) => endpoints.map((e) => e.address),
      () => [],
    );
    if (!found.length) return { isProxied, why: "unknown" };
    return { isProxied, why: found.every(isOpen) ? null : "network" };
  }
  /** { isProxied, why }. why: null, or a key of `reasons`. */
  function check(url) {
    const old = known.get(url.host);
    if (old && old.until > Date.now()) return old.answer;
    const answer = lookUp(url).catch(() => ({ why: "unknown" }));
    known.delete(url.host);
    known.set(url.host, { until: Date.now() + KNOWN_MS, answer });
    if (known.size > MOST) known.delete(known.keys().next().value);
    return answer;
  }

  async function before({ id, url: address, resourceType, webContentsId }) {
    // A link that gives a file begins no page, so nothing else tells of it.
    if (resourceType === "other")
      files.set(id, { of: webContentsId, at: Date.now() });
    const url = URL.parse(address);
    const isPage = resourceType === "mainFrame";
    if (isPage) refused.delete(webContentsId);
    if (["data:", "blob:"].includes(url?.protocol) && !isPage) return {};
    if (isPage && url?.protocol === "http:" && !url.port)
      return { redirectURL: "https:" + url.href.slice("http:".length) };
    const { why } = ["https:", "wss:"].includes(url?.protocol)
      ? await check(url)
      : { why: "scheme" };
    if (why && isPage) refused.set(webContentsId, reasons[why]);
    return { cancel: !!why };
  }
  /** A name can lead somewhere else by now. `ip` is who really answered. */
  async function after({ url: address, ip, resourceType, webContentsId }) {
    const url = URL.parse(address);
    if (!ip || isOpen(ip) || !url || (await check(url)).isProxied) return {};
    if (resourceType === "mainFrame")
      refused.set(webContentsId, reasons.network);
    return { cancel: true };
  }
  const answering = (judge) => (details, done) =>
    judge(details).then(done, () => done({ cancel: true }));
  session.webRequest.onBeforeRequest(answering(before));
  session.webRequest.onHeadersReceived(answering(after));
  session.webRequest.onCompleted(({ id }) => files.delete(id));
  session.webRequest.onErrorOccurred(({ id }) => files.delete(id));

  return {
    session,
    /** Why the last page of this tab didn't open, for people, or null. */
    refusal: (id) => refused.get(id) ?? null,
    /** Has this tab asked for a file since then, and got no answer yet? */
    asksForFile: (id, since) =>
      [...files.values()].some(({ of, at }) => of === id && at >= since),
    /** The address in full, or an error for people. */
    async check(address) {
      const url = browserURL(address);
      const why = url ? (await check(URL.parse(url))).why : "scheme";
      if (why) throw Object.assign(Error(reasons[why]), { code: "refused" });
      return url;
    },
  };
}

module.exports = { createGuard, plainAgent };
