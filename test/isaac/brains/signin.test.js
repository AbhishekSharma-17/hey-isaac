const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const net = require("node:net");
const { networkInterfaces } = require("node:os");
const { readFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const { waitForCallback } = require("../../../app/isaac/brains/callback");
const { brainsWith, input, json, later, storage } = require("./services");
const {
  idToken,
  listed,
  openai,
  privateKey,
  signedIn,
  visit,
} = require("./openai-account");

const saved = (where) => readFileSync(join(where, "chatgpt.json"), "utf8");

test("BRN-13 signs in on OpenAI's page and keeps only the pass, encrypted", async () => {
  const it = openai();
  const { brains, calls, folder: where } = await signedIn(it);
  const [page] = it.pages;
  const q = Object.fromEntries(page.searchParams);
  assert.equal(
    page.origin + page.pathname,
    "https://auth.openai.com/api/accounts/authorize",
  );
  assert.equal(q.client_id, "dynamic_agent_client");
  assert.equal(q.agent_name_hint, "Isaac");
  assert.match(q.ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.match(q.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.equal(
    q.scope,
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
  );
  assert.equal(q.resource, "https://api.openai.com/v1");
  // PKCE: only who started the sign-in can finish it.
  assert.equal(q.code_challenge_method, "S256");
  const { code_verifier: verifier, ...form } = it.tokens[0];
  assert.equal(
    crypto.createHash("sha256").update(verifier).digest("base64url"),
    q.code_challenge,
  );
  assert.deepEqual(form, {
    grant_type: "authorization_code",
    client_id: "client-1",
    code: "code-1",
    redirect_uri: q.redirect_uri,
    resource: "https://api.openai.com/v1",
  });
  const visited = await it.visited;
  assert.match(visited.text, /go back to Isaac/);

  const text = saved(where);
  for (const secret of [
    "access-1",
    "refresh-1",
    "code-1",
    "person@example.org",
  ])
    assert.ok(!text.includes(secret));
  assert.ok(!text.includes("id_token"));
  const me = (await brains.connections()).find((c) => c.id === "chatgpt");
  assert.deepEqual(me, {
    id: "chatgpt",
    name: "ChatGPT plan",
    ready: true,
    usagePage: "https://chatgpt.com/settings/usage",
  });
  for (const { url } of calls)
    assert.match(url, /^https:\/\/(?:auth|api)\.openai\.com\//);
});

test("BRN-13 uses its own request format, without what the plan refuses", async () => {
  const it = openai();
  const { brains, calls } = await signedIn(it);
  const reply = await brains.think("fast", input());
  assert.deepEqual(reply.steps, [{ action: "press", ref: 3, effect: "none" }]);
  const { url, headers, body } = calls.at(-1);
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(headers.authorization, "Bearer access-1");
  assert.deepEqual(Object.keys(body).sort(), [
    "input",
    "instructions",
    "model",
    "reasoning",
    "store",
    "stream",
    "tools",
  ]);
  assert.equal(body.store, false);
  assert.ok(
    Array.isArray(body.input) && body.input.every((m) => m.role === "user"),
  );
});

test("BRN-13 the door for the answer is open on this computer only, and only during a sign-in", async () => {
  const state = "right";
  const { port, answer } = await waitForCallback({ state, ms: 1000 });
  const at = `http://127.0.0.1:${port}/auth/callback?code=c&state=`;
  const reachable = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host, timeout: 500 });
      const end = (value) => (socket.destroy(), resolve(value));
      socket
        .on("connect", () => end(true))
        .on("error", () => end(false))
        .on("timeout", () => end(false));
    });
  const outside = Object.values(networkInterfaces())
    .flat()
    .find((a) => !a.internal && a.family === "IPv4")?.address;
  if (outside)
    assert.equal(await reachable(outside), false, "not from the network");
  assert.equal(await reachable("127.0.0.1"), true);

  // Wrong visits are turned away, and the sign-in goes on.
  for (const [url, options] of [
    [at + "wrong"],
    [`http://127.0.0.1:${port}/auth/callback?code=c`],
    [`http://127.0.0.1:${port}/other?code=c&state=right`],
    [`http://127.0.0.1:${port}/auth/callback?error=access_denied&state=wrong`],
    [at + state, { method: "POST" }],
    [at + state, { host: "evil.example.com" }],
  ])
    assert.equal((await visit(url, options)).status, 404, url);

  // One answer is accepted. A second one at the same moment is not.
  const [first, second] = await Promise.allSettled([
    visit(at + state),
    visit(at + state + "&again=1"),
  ]);
  assert.equal(first.value.status, 200);
  assert.ok(second.status === "rejected" || second.value.status === 404);
  const got = await answer;
  assert.deepEqual([got.get("code"), got.has("again")], ["c", false]);
  await later(10);
  assert.equal(await reachable("127.0.0.1"), false, "closed again");
});

test("BRN-13 the door closes by itself after its time, and when the sign-in is stopped", async () => {
  const closed = (port) =>
    assert.rejects(visit(`http://127.0.0.1:${port}/`), {
      code: "ECONNREFUSED",
    });
  const timed = await waitForCallback({ state: "s", ms: 30 });
  await assert.rejects(timed.answer, /five minutes/);
  await closed(timed.port);
  const stop = new AbortController();
  const stopped = await waitForCallback({
    state: "s",
    ms: 10_000,
    signal: stop.signal,
  });
  stop.abort();
  await assert.rejects(stopped.answer, /stopped/);
  await closed(stopped.port);
});

test("BRN-13 a new sign-in ends the one before, and a page that can't open ends it too", async () => {
  const it = openai({ never: true });
  const { brains } = await brainsWith(it.handler, {
    keys: [],
    openPage: it.openPage,
    now: () => it.now,
  });
  const lost = brains.signIn();
  lost.catch(() => {});
  await later(20);
  it.never = false;
  await brains.signIn();
  await assert.rejects(lost, /stopped/);
  const [one, two] = it.pages.map((p) => p.searchParams);
  for (const once of ["state", "nonce", "code_challenge"])
    assert.notEqual(one.get(once), two.get(once));
  assert.equal(one.get("ext_agent_host_id"), two.get("ext_agent_host_id"));

  let port;
  const failing = await brainsWith(it.handler, {
    keys: [],
    openPage: (url) => {
      port = new URL(new URL(url).searchParams.get("redirect_uri")).port;
      throw Error("no browser");
    },
  });
  await assert.rejects(failing.brains.signIn(), /no browser/);
  await assert.rejects(visit(`http://127.0.0.1:${port}/`), {
    code: "ECONNREFUSED",
  });
});

test("BRN-13 accepts no sign-in that isn't genuine or complete", async () => {
  const stranger = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  }).privateKey;
  for (const [why, change, message] of [
    [
      "you said no",
      { back: { error: "access_denied", code: null, client_id: null } },
      /didn’t allow/,
    ],
    [
      "another error",
      { back: { error: "server_error", code: null } },
      /didn’t finish/,
    ],
    ["no code", { back: { code: null } }, /didn’t finish/],
    ["no registration", { back: { client_id: null } }, /didn’t finish/],
    [
      "another issuer",
      { back: { iss: "https://evil.example.com" } },
      /didn’t finish/,
    ],
    [
      "refused code",
      { refuse: () => json({ error: "invalid_grant" }, 400) },
      /didn’t accept/,
    ],
    ["for another app", { claims: { aud: "client-2" } }, /genuine/],
    ["another nonce", { claims: { nonce: "old" } }, /genuine/],
    ["too old", { claims: { exp: 1 } }, /genuine/],
    [
      "another writer",
      { claims: { iss: "https://evil.example.com" } },
      /genuine/,
    ],
  ]) {
    const it = openai(change);
    const made = await brainsWith(it.handler, {
      keys: [],
      openPage: it.openPage,
      now: () => it.now,
    });
    await assert.rejects(made.brains.signIn(), message, why);
    assert.equal((await made.brains.connections()).at(-1).ready, false, why);
    assert.ok(!saved(made.folder).includes('"pass"'), why);
  }
  for (const token of [
    idToken({ sub: "x" }, stranger),
    idToken({ sub: "x" }, privateKey, { alg: "none", kid: "k1" }),
    "x",
  ]) {
    const it = openai();
    const { brains } = await brainsWith(
      async (b, url, o) =>
        url.endsWith("/oauth/token")
          ? json({
              access_token: "a",
              refresh_token: "r",
              expires_in: 1,
              scope: it.scope,
              id_token: token,
            })
          : it.handler(b, url, o),
      { keys: [], openPage: it.openPage, now: () => it.now },
    );
    await assert.rejects(brains.signIn(), /genuine/);
  }
});

test("BRN-13 signing in without the permission for the plan is no connection", async () => {
  const it = openai({ scope: "openid" });
  const { brains } = await brainsWith(it.handler, {
    keys: [],
    openPage: it.openPage,
    now: () => it.now,
  });
  await assert.rejects(brains.signIn(), { code: "no_plan" });
  it.scope = "openid chatgpt.tokens.use.direct";
  await brains.signIn();
  assert.equal(
    it.pages[1].searchParams.get("prompt"),
    "consent",
    "it asks again",
  );
  assert.equal(it.pages[1].searchParams.get("client_id"), "client-1");
});

test("BRN-13 nothing starts if the pass couldn't be saved safely", async () => {
  const it = openai();
  const { brains, folder: where } = await brainsWith(it.handler, {
    keys: [],
    openPage: it.openPage,
    storage: { ...storage, isEncryptionAvailable: () => false },
  });
  await assert.rejects(brains.signIn(), /key store/);
  assert.equal(it.pages.length, 0);
  assert.ok(!existsSync(join(where, "chatgpt.json")));
});

test("BRN-13 renews the pass once for several requests, and keeps it when the network fails", async () => {
  const it = openai();
  const { brains, calls } = await signedIn(it);
  it.now += 3600_000 - 30_000;
  const answers = await Promise.all([
    brains.think("fast", input()),
    brains.think("fast", input({ taskId: "t2" })),
  ]);
  assert.equal(answers.length, 2);
  assert.equal(it.tokens.length, 2, "one sign-in and one renewal");
  assert.deepEqual(it.tokens[1], {
    grant_type: "refresh_token",
    client_id: "client-1",
    refresh_token: "refresh-1",
    resource: "https://api.openai.com/v1",
  });
  assert.equal(calls.at(-1).headers.authorization, "Bearer access-2");

  it.now += 3600_000;
  it.refuse = () => Promise.reject(TypeError("fetch failed"));
  await assert.rejects(brains.think("fast", input({ taskId: "t3" })), {
    code: "offline",
  });
  it.refuse = () => json({}, 503);
  await assert.rejects(brains.think("fast", input({ taskId: "t4" })), {
    code: "busy",
  });
  it.refuse = undefined;
  await brains.think("fast", input({ taskId: "t5" }));
  assert.equal(
    it.tokens.at(-1).refresh_token,
    "refresh-2",
    "always the newest one",
  );

  it.now += 3600_000;
  it.refuse = () => json({ error: { code: "refresh_token_reused" } }, 400);
  await assert.rejects(brains.think("fast", input({ taskId: "t6" })), {
    code: "sign_in",
  });
  assert.equal((await brains.connections()).at(-1).name, "ChatGPT plan");
});

test("BRN-13 signing out deletes the pass, also if OpenAI can't be reached", async () => {
  const it = openai();
  const { brains, folder: where, calls } = await signedIn(it);
  assert.deepEqual(await brains.signOut(), { revoked: true });
  assert.deepEqual(it.revoked, {
    client_id: "client-1",
    token: "refresh-1",
    token_type_hint: "refresh_token",
  });
  assert.ok(!saved(where).includes('"pass"'));
  const before = calls.length;
  await assert.rejects(brains.think("fast", input()), {
    code: "not_connected",
  });
  assert.equal(calls.length, before);

  // Signing in again uses the same registration.
  it.back = { client_id: null };
  await brains.signIn();
  const again = it.pages[1].searchParams;
  assert.deepEqual(
    [again.get("client_id"), again.has("agent_name_hint")],
    ["client-1", false],
  );
  it.revokeStatus = 503;
  assert.deepEqual(await brains.signOut(), { revoked: false });
  assert.ok(!saved(where).includes('"pass"'));
  assert.deepEqual(
    await brains.signOut(),
    { revoked: true },
    "nothing left to do",
  );
});

test("BRN-13 a pass renewed during sign-out is not saved again", async () => {
  const it = openai();
  const { brains, folder: where } = await signedIn(it);
  it.now += 3600_000;
  it.refuse = () =>
    later(40).then(() =>
      json({ access_token: "late", refresh_token: "late", expires_in: 3600 }),
    );
  const asked = brains.think("fast", input());
  asked.catch(() => {});
  await later(10);
  await brains.signOut();
  await assert.rejects(asked, { code: "sign_in" });
  assert.ok(!saved(where).includes('"pass"'));
});

test("BRN-13 another account needs its own registration, and a swapped one is refused", async () => {
  const it = openai();
  const { brains } = await signedIn(it);
  it.back = { client_id: "client-9" };
  await assert.rejects(brains.signIn(), /didn’t finish/);
  it.back = {};
  it.sub = "user-2";
  await assert.rejects(brains.signIn(), /another ChatGPT account/);
  assert.equal(
    (await brains.connections()).at(-1).ready,
    true,
    "the first account still works",
  );
  // Its pass can still be renewed and taken back.
  it.now += 3600_000;
  await brains.think("fast", input());
  assert.equal(it.tokens.at(-1).client_id, "client-1");
  it.back = { client_id: "client-2" };
  it.claims = { aud: "client-2" };
  await brains.signIn();
  assert.equal(
    it.pages.at(-1).searchParams.get("client_id"),
    "dynamic_agent_client",
  );
  await brains.signOut();
  assert.equal(it.revoked.client_id, "client-2");
});

test("BRN-13 a model list that fails at the sign-in is fetched again", async () => {
  const it = openai({ models: null });
  const { brains, calls } = await signedIn(it);
  await assert.rejects(brains.think("fast", input()), { code: "unreadable" });
  it.models = listed;
  await brains.think("fast", input());
  assert.equal(calls.at(-1).body.model, "gpt-6.1-terra");
});
