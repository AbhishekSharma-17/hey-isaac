// OpenAI's sign-in and one ChatGPT account, both made up.
const crypto = require("node:crypto");
const http = require("node:http");
const { brainsWith, json, later } = require("./services");

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwks = { keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }] };
const base64 = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
function idToken(claims, key = privateKey, head = { alg: "RS256", kid: "k1" }) {
  const signed = `${base64(head)}.${base64(claims)}`;
  return `${signed}.${crypto.sign("RSA-SHA256", Buffer.from(signed), key).toString("base64url")}`;
}

/** A browser's visit: { status, text }. */
const visit = (url, { host, method = "GET" } = {}) =>
  new Promise((resolve, reject) => {
    const request = http.request(
      url,
      { method, headers: host ? { host } : {}, agent: false },
      (res) => {
        let text = "";
        res.on("data", (d) => (text += d));
        res.on("end", () => resolve({ status: res.statusCode, text }));
      },
    );
    request.on("error", reject);
    request.end();
  });

const press = {
  calls: {
    act: { steps: [{ action: "press", ref: 3, effect: "none" }] },
  },
};
const names = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"];
const listed = names.map((slug) => ({
  slug,
  display_name: slug.toUpperCase(),
  visibility: "list",
  input_modalities: ["text", "image"],
  description: slug === "gpt-6.3-astra" ? "Our most capable model" : "Fast",
}));

/** OpenAI with one ChatGPT account. Change what it does through the object it returns. */
function openai(change = {}) {
  const it = {
    sub: "user-1",
    scope: "openid chatgpt.tokens.use.direct",
    models: [...listed, { slug: "hidden", visibility: "hide" }],
    answer: () => press,
    back: {}, // what the browser brings back on top of it
    claims: {},
    pages: [],
    tokens: [],
    number: 0,
    now: Date.parse("2026-12-26T10:00:00Z"),
    ...change,
  };
  it.openPage = async (address) => {
    const url = new URL(address);
    it.pages.push(url);
    const q = url.searchParams;
    it.nonce = q.get("nonce");
    it.challenge = q.get("code_challenge");
    const back = new URL(q.get("redirect_uri"));
    const more = {
      code: "code-1",
      state: q.get("state"),
      client_id: "client-1",
      ...it.back,
    };
    for (const [k, v] of Object.entries(more))
      if (v !== null) back.searchParams.set(k, v);
    if (it.never) return;
    // Later than the page opens, as a person would.
    it.visited = later(5).then(() => visit(back));
  };
  it.handler = async (body, url, options) => {
    if (url.endsWith("/jwks.json")) return json(jwks);
    if (url.endsWith("/oauth/token")) {
      it.tokens.push(Object.fromEntries(body));
      if (it.refuse) return it.refuse();
      it.number++;
      return json({
        access_token: "access-" + it.number,
        refresh_token: "refresh-" + it.number,
        expires_in: 3600,
        scope: it.scope,
        id_token: idToken({
          iss: "https://auth.openai.com",
          aud: "client-1",
          sub: it.sub,
          exp: it.now / 1000 + 600,
          nonce: it.nonce,
          ...it.claims,
        }),
      });
    }
    if (url.endsWith("/oauth/revoke")) {
      it.revoked = Object.fromEntries(body);
      return new Response("", { status: it.revokeStatus ?? 200 });
    }
    if (url.endsWith("/v1/models")) return json({ models: it.models });
    return it.answer(body, url, options);
  };
  return it;
}
const signedIn = async (it, more = {}) => {
  const made = await brainsWith(it.handler, {
    keys: [],
    openPage: it.openPage,
    now: () => it.now,
    ...more,
  });
  await made.brains.signIn();
  return made;
};

module.exports = {
  idToken,
  listed,
  names,
  openai,
  press,
  privateKey,
  signedIn,
  visit,
};
