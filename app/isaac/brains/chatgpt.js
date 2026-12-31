// Continue with ChatGPT: OpenAI's official way for open-source apps on your own
// computer. developers.openai.com/siwc/token-sharing-open-source/sign-in
// The pass is kept encrypted and goes to OpenAI only.
const crypto = require("node:crypto");
const { waitForCallback } = require("./callback");
const { Failure } = require("./failure");
const { json } = require("./wire");
const { priceOf } = require("./prices");
const { services } = require("./models");

const issuer = "https://auth.openai.com";
const accounts = issuer + "/api/accounts";
const api = services.chatgpt.base;
const plan = "chatgpt.tokens.use.direct";
const scope = `openid profile email offline_access resource.invoke ${plan}`;
const usagePage = "https://chatgpt.com/settings/usage";
const newApp = "dynamic_agent_client";
const minute = 60_000;
const lightUpTo = 0.5; // dollars per million tokens read, a quarter of the middle model

const random = () => crypto.randomBytes(32).toString("base64url");
const service = "ChatGPT";
// A refresh with one of these can never work again. Anything else may be the network.
const ended =
  /invalid_grant|invalid_refresh_token|token_expired|refresh_token_(?:expired|invalidated|reused)/;

/** chatgpt({ request, files, lock, openPage, now }) */
function chatgpt({ request, files, lock, openPage, now }) {
  // { hostId, clientId?, sub?, otherAccount?, askAgain?, pass?, models? }, only the pass is secret
  let saved = files.read("chatgpt") ?? {};
  const save = (change) => {
    const next = { ...saved, ...change };
    files.write("chatgpt", next);
    saved = next;
  };
  const pass = () => {
    const text = saved.pass && lock.open(saved.pass);
    return text ? JSON.parse(text) : undefined;
  };
  const keep = (t) =>
    lock.close(
      JSON.stringify({
        access: t.access_token,
        refresh: t.refresh_token,
        until: now() + t.expires_in * 1000,
      }),
    );
  const forget = () => save({ pass: undefined, models: undefined });

  /** A form to the sign-in service. -> { ok, status, reply } */
  async function form(path, fields) {
    let response;
    try {
      response = await request(accounts + path, {
        method: "POST",
        body: new URLSearchParams(fields),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Failure("offline", service);
    }
    const text = await response.text().catch(() => "");
    let reply = {};
    try {
      reply = JSON.parse(text);
    } catch {}
    return { ok: response.ok, reply, text };
  }

  async function checkIdToken(token, clientId, nonce) {
    const wrong = () => new Error("The answer from ChatGPT wasn’t genuine.");
    const part = (text) => JSON.parse(Buffer.from(text, "base64url"));
    const [head, body, signature] = String(token).split(".");
    let claims, header;
    try {
      [header, claims] = [part(head), part(body)];
    } catch {
      throw wrong();
    }
    const { keys } = await json({
      request,
      url: issuer + "/.well-known/jwks.json",
      service,
      ms: 15_000,
    });
    const jwk = keys?.find((k) => k.kid === header.kid);
    const genuine =
      header.alg === "RS256" &&
      jwk &&
      crypto.verify(
        "RSA-SHA256",
        Buffer.from(`${head}.${body}`),
        crypto.createPublicKey({ key: jwk, format: "jwk" }),
        Buffer.from(signature, "base64url"),
      );
    if (
      !genuine ||
      claims.iss !== issuer ||
      ![claims.aud].flat().includes(clientId) ||
      !(claims.exp * 1000 > now()) ||
      claims.nonce !== nonce ||
      !claims.sub
    )
      throw wrong();
    return claims.sub;
  }

  const listModels = async (access) => {
    const { models } = await json({
      request,
      url: api + "/models",
      headers: { authorization: "Bearer " + access },
      service,
      ms: 30_000,
    });
    if (!Array.isArray(models)) throw new Failure("unreadable", service);
    return models
      .filter((m) => m.visibility === "list" && typeof m.slug === "string")
      .map((m) => ({
        id: m.slug,
        name: m.display_name ?? m.slug,
        sees: m.input_modalities?.includes("image") ?? true,
        // Their words, for example "Our most capable model".
        strongest: /most capable|flagship|strongest/i.test(m.description ?? ""),
      }));
  };

  let running;
  async function signIn() {
    lock.check(); // before anybody signs in for nothing
    running?.abort(); // the user clicked again, so the first page was lost
    const mine = (running = new AbortController());
    if (!saved.hostId) save({ hostId: "urn:uuid:" + crypto.randomUUID() });
    // Another account needs its own registration. Until it has one, the first stays as it is.
    const known = saved.otherAccount ? {} : saved;
    const [state, nonce, verifier] = [random(), random(), random()];
    const { port, answer } = await waitForCallback({
      state,
      ms: 5 * minute,
      signal: mine.signal,
    });
    answer.catch(() => {}); // it is awaited below, after the page is open
    const redirect = `http://127.0.0.1:${port}/auth/callback`;
    const query = new URLSearchParams({
      client_id: known.clientId ?? newApp,
      ...(!known.clientId && { agent_name_hint: "Isaac" }),
      ...(saved.askAgain && { prompt: "consent" }),
      ext_agent_host_id: saved.hostId,
      response_type: "code",
      redirect_uri: redirect,
      scope,
      resource: api,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: crypto
        .createHash("sha256")
        .update(verifier)
        .digest("base64url"),
    });
    try {
      await openPage(`${accounts}/authorize?${query}`);
      const back = await answer;
      if (back.get("error") === "access_denied")
        throw Error("You didn’t allow Isaac to use your ChatGPT account.");
      const code = back.get("code");
      const clientId = back.get("client_id") ?? known.clientId;
      if (
        back.has("error") ||
        !code ||
        !clientId ||
        clientId === newApp ||
        (known.clientId && clientId !== known.clientId) ||
        (back.has("iss") && back.get("iss") !== issuer)
      )
        throw Error("The sign-in with ChatGPT didn’t finish. Try again.");
      const { ok, reply } = await form("/oauth/token", {
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: redirect,
        resource: api,
      });
      if (!ok) throw Error("ChatGPT didn’t accept the sign-in. Try again.");
      const sub = await checkIdToken(reply.id_token, clientId, nonce);
      mine.signal.throwIfAborted();
      if (known.sub && known.sub !== sub) {
        save({ otherAccount: true });
        throw Error(
          "That was another ChatGPT account. Continue with ChatGPT once more to use it.",
        );
      }
      const registered = { clientId, sub, otherAccount: undefined };
      if (!reply.scope?.split(" ").includes(plan)) {
        save({ ...registered, askAgain: true, pass: undefined });
        throw new Failure("no_plan");
      }
      save({ ...registered, askAgain: undefined, pass: keep(reply) });
      // The sign-in holds even if this fails. models() asks again.
      save({ models: await listModels(reply.access_token).catch(() => []) });
    } finally {
      mine.abort(); // closes the door if it is still open
      if (running === mine) running = undefined;
    }
  }

  let refreshing;
  async function refresh({ refresh: token }) {
    const { ok, reply, text } = await form("/oauth/token", {
      grant_type: "refresh_token",
      client_id: saved.clientId,
      refresh_token: token,
      resource: api,
    });
    if (pass()?.refresh !== token) throw new Failure("sign_in"); // signed out meanwhile
    if (ok) {
      save({ pass: keep({ refresh_token: token, ...reply }) });
      return reply.access_token;
    }
    if (!ended.test(text)) throw new Failure("busy", service);
    forget();
    throw new Failure("sign_in");
  }

  return {
    usagePage,
    signedIn: () => Boolean(pass()),
    signIn,
    /** Deletes the pass here in any case, and tells whether OpenAI confirmed it too. */
    async signOut() {
      running?.abort();
      const old = pass();
      forget();
      if (!old) return { revoked: true };
      const { ok } = await form("/oauth/revoke", {
        client_id: saved.clientId,
        token: old.refresh,
        token_type_hint: "refresh_token",
      }).catch(() => ({ ok: false }));
      return { revoked: ok };
    },
    /** The key for a request, renewed when its hour is nearly over. */
    async access() {
      const now1 = pass();
      if (!now1) throw new Failure("sign_in");
      if (now1.until - now() > minute) return now1.access;
      // A second renewal with the same pass would end the sign-in.
      refreshing ??= refresh(now1).finally(() => (refreshing = undefined));
      return refreshing;
    },
    models: () => saved.models ?? [],
    async update() {
      save({ models: await listModels(await this.access()) });
      return saved.models;
    },
    /**
     * The list for Settings. `ms(model)` is what the test on this computer took.
     * light_guess: OpenAI says nothing about how much of a plan a model uses,
     * so this comes from its public prices.
     */
    marked(models, ms) {
      const timed = models.filter((m) => ms(m.id));
      const fastest = Math.min(...timed.map((m) => ms(m.id)));
      const strongest = models.find((m) => m.strongest);
      return models.map((m) => ({
        id: m.id,
        name: m.name,
        sees: m.sees,
        marks: [
          timed.length > 1 && ms(m.id) === fastest && "fastest",
          m === strongest && "strongest",
          priceOf("chatgpt", m.id, now())?.in <= lightUpTo && "light_guess",
        ].filter(Boolean),
      }));
    },
    /**
     * The model to start with, if the account lists it. Otherwise the best
     * listed one that costs no more, so that nothing heavier is ever picked.
     */
    notHeavier(model) {
      const listed = (saved.models ?? []).map((m) => m.id);
      if (listed.includes(model)) return model;
      const cost = (id) => priceOf("chatgpt", id, now())?.in;
      return listed
        .filter((id) => cost(id) <= cost(model))
        .sort((a, b) => cost(b) - cost(a))[0];
    },
  };
}

module.exports = { chatgpt, usagePage };
