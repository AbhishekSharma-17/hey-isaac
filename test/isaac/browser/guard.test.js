// Who a page may talk to, with a pretend session.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createGuard, plainAgent } = require("../../../app/isaac/browser/guard");

const open = "93.184.216.34";
/** hosts: name -> its addresses now. */
function guarded({ hosts = {}, proxy = "DIRECT", mine = [] } = {}) {
  const got = { lookups: [], answers: {} };
  const session = {
    getUserAgent: () => "",
    setUserAgent() {},
    setSpellCheckerLanguages: (list) => (got.languages = list),
    setSpellCheckerEnabled: (isOn) => (got.spelling = isOn),
    resolveProxy: async () => proxy,
    async resolveHost(host) {
      got.lookups.push(host);
      const found = [hosts[host] ?? open].flat();
      if (found[0] === "nobody") throw Error("ERR_NAME_NOT_RESOLVED");
      return { endpoints: found.map((address) => ({ address })) };
    },
    webRequest: {
      onBeforeRequest: (f) => (got.before = f),
      onHeadersReceived: (f) => (got.after = f),
      onCompleted: (f) => (got.completed = f),
      onErrorOccurred: (f) => (got.failed = f),
    },
  };
  for (const name of [
    "setPermissionCheckHandler",
    "setPermissionRequestHandler",
    "setDevicePermissionHandler",
    "setDisplayMediaRequestHandler",
  ])
    session[name] = (f) => (got.answers[name] = f);
  const partitions = [];
  const guard = createGuard({
    interfaces: () => ({ en0: mine }),
    session: {
      fromPartition(name, options) {
        partitions.push([name, options]);
        return session;
      },
    },
  });
  const ask = (when) => (url, more) =>
    new Promise((resolve) =>
      got[when](
        { url, resourceType: "xhr", webContentsId: 1, ...more },
        resolve,
      ),
    );
  return {
    ...got,
    got,
    guard,
    partitions,
    before: ask("before"),
    after: ask("after"),
  };
}

test("WEB-6 a request to a private address is stopped, whatever asks for it", async () => {
  const { before } = guarded({
    hosts: {
      "router.example": "192.168.1.1",
      "both.example": [open, "10.0.0.1"],
      "nobody.example": "nobody",
    },
  });
  for (const resourceType of ["mainFrame", "subFrame", "script", "webSocket"])
    for (const url of [
      "https://router.example/",
      "https://both.example/",
      "https://nobody.example/",
      "https://127.0.0.1/",
      "https://[::1]:8443/",
      "wss://router.example/",
      "ws://open.example/",
      "ftp://open.example/",
      "file:///etc/passwd",
      "not an address",
    ])
      assert.deepEqual(
        await before(url, { resourceType }),
        { cancel: true },
        url,
      );
  for (const url of ["https://open.example/a", "wss://open.example/"])
    assert.deepEqual(await before(url), { cancel: false });
  assert.deepEqual(await before("data:text/plain,x"), {});
  assert.deepEqual(
    await before("data:text/html,x", { resourceType: "mainFrame" }),
    {
      cancel: true,
    },
  );
});

test("WEB-6 a click waits only for the files it asked for itself", async () => {
  const { got, guard, before } = guarded();
  const ask = (id, more) =>
    before(`https://open.example/${id}`, { id, webContentsId: 7, ...more });
  await ask(1, { resourceType: "other" });
  assert.equal(guard.asksForFile(7, Date.now() + 1), false); // an old one
  assert.equal(guard.asksForFile(8, 0), false); // another tab
  assert.equal(guard.asksForFile(7, 0), true);
  got.failed({ id: 1 });
  await ask(2, { resourceType: "image" });
  assert.equal(guard.asksForFile(7, 0), false);
});

test("WEB-6 the user's own network is closed under its public addresses too", async () => {
  const address = "2a02:8070:1234:5600:1c2:3ff:fe4:5";
  const router = "2a02:8070:1234:5600::1";
  const { before, after } = guarded({
    hosts: { "router.example": router },
    mine: [{ address, internal: false }],
  });
  assert.equal((await before("https://router.example/")).cancel, true);
  assert.equal((await before(`https://[${router}]/`)).cancel, true);
  assert.equal((await before("https://open.example/")).cancel, false);
  const got = await after("https://open.example/", { ip: router });
  assert.equal(got.cancel, true);
});

test("WEB-6 a page with an old address is asked for its secure one", async () => {
  const { before } = guarded();
  const page = { resourceType: "mainFrame" };
  assert.deepEqual(await before("http://open.example/a?b", page), {
    redirectURL: "https://open.example/a?b",
  });
  assert.deepEqual(await before("http://open.example:8080/", page), {
    cancel: true,
  });
  assert.deepEqual(await before("http://open.example/"), { cancel: true });
});

test("WEB-6 who really answered is checked again, except behind a proxy", async () => {
  const { after, guard } = guarded();
  const url = "https://open.example/";
  assert.deepEqual(await after(url, { ip: open }), {});
  const page = { ip: "192.168.1.1", resourceType: "mainFrame" };
  assert.deepEqual(await after(url, page), { cancel: true });
  assert.match(guard.refusal(1), /its own network/);
  assert.deepEqual(await after(url, { ip: "::ffff:10.0.0.1" }), {
    cancel: true,
  });
  // There it is the address of the proxy, which may well be on this computer.
  const proxied = guarded({ proxy: "PROXY 127.0.0.1:3128" });
  assert.deepEqual(await proxied.after(url, { ip: "127.0.0.1" }), {});
});

test("WEB-6 a refused page says why, and the next one starts afresh", async () => {
  const { before, guard } = guarded({ hosts: { "nobody.example": "nobody" } });
  const page = { resourceType: "mainFrame" };
  await before("https://nobody.example/", page);
  assert.match(guard.refusal(1), /where this address leads/);
  await before("https://open.example/", page);
  assert.equal(guard.refusal(1), null);
  await assert.rejects(guard.check("file:///etc/passwd"), { code: "refused" });
  await assert.rejects(guard.check("https://127.0.0.1/"), { code: "refused" });
  assert.equal(
    await guard.check("https://open.example"),
    "https://open.example/",
  );
});

test("one lookup counts for a while, or a page with hundreds of pictures would crawl", async () => {
  const { before, lookups } = guarded();
  for (const path of ["a", "b", "c"])
    await before("https://open.example/" + path);
  assert.deepEqual(lookups, ["open.example"]);
});

test("WEB-6 every permission is refused, and nothing is kept on the disk", () => {
  const { answers, partitions, got } = guarded();
  assert.equal(answers.setPermissionCheckHandler(null, "geolocation"), false);
  assert.equal(
    answers.setDevicePermissionHandler({ deviceType: "usb" }),
    false,
  );
  for (const what of [
    "media",
    "notifications",
    "clipboard-read",
    "openExternal",
  ])
    answers.setPermissionRequestHandler(null, what, (is) =>
      assert.equal(is, false),
    );
  answers.setDisplayMediaRequestHandler({}, (given) =>
    assert.deepEqual(given, {}),
  );
  // It would download a word list.
  assert.deepEqual([got.spelling, got.languages], [false, []]);
  const [[name, options]] = partitions;
  assert.doesNotMatch(name, /^persist:/);
  assert.deepEqual(options, { cache: false });
});

test("no website learns that this is Isaac", () => {
  assert.equal(
    plainAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Isaac/0.1.0 Chrome/150.0.0.0 Electron/45.7.0 Safari/537.36",
    ),
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
  );
});
