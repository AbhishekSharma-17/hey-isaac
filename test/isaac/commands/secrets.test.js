const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const test = require("node:test");
const { outputs } = require("./outputs.json");
const {
  blackOut,
  holdsKeys,
  leftOut,
} = require("../../../app/isaac/commands/secrets");

test("CMD-11 the 10 outputs of the test set lose their keys and nothing else", () => {
  for (const item of outputs) {
    const fill = (text) =>
      text.replace(/\{\{(\w+)\}\}/g, (_, name) => item.keys[name].join(""));
    const clean = blackOut(fill(item.output));
    for (const key of item.containsKey)
      assert.ok(!clean.includes(fill(key)), `${item.id} shows ${key}`);
    for (const word of item.mustStay ?? [])
      assert.ok(clean.includes(word), `${item.id} lost ${word}`);
  }
});

test("CMD-11 blacks out keys in many forms", () => {
  const secret = "Zx9" + "kQ2mP7vL4";
  for (const text of [
    `API_KEY=${secret}`,
    `"clientSecret": "${secret}"`,
    `password: '${secret}'`,
    `DB_PASSWORD_1=${secret}`,
    `--token ${secret}`,
    `--password=${secret}`,
    `Authorization: Basic ${secret}`,
    `mysql://root:${secret}@localhost/x`,
    `https://x.test/?a=1&access_token=${secret}&b=2`,
    `gh` + `p_${secret}${secret}`,
    `API_\u001b[31mKEY=${secret}`,
    `API_KEY=\u200b${secret}`,
    `2:DB_PASSWORD="${secret}"`,
    `app.yml:12:password: ${secret}`,
    `https://x.test/cb?token=${secret}`,
    `{db:{password:"${secret}"}}`,
    `a=b=c:secret=${secret}`,
    `DB_PASSWORD=x7&Kp)2m${secret}`,
    `a.env:3:DB_PASSWORD=x7;${secret}`,
    `password                 = ${secret}`,
    `STRIPE_KEY_LIVE=${secret}`,
    `SECRET_KEY_BASE: ${secret}`,
    `PASSWORD_SALT=${secret}`,
    `<db.password>${secret}</db.password>`,
    `x ${secret}bT4wN8rJ1cF6hY3sD5gA${secret} y`,
  ])
    assert.ok(!blackOut(text).includes(secret), text);
  const block = (word) => `-----${word} RSA PRIVATE ` + "KEY-----";
  const cut = blackOut(`${block("BEGIN")}\nMIIabc\nMIIdef`);
  assert.doesNotMatch(cut, /MII/);
  const tail = blackOut(`MIIabc\nMIIdef\n${block("END")}\nafter`);
  assert.doesNotMatch(tail, /MII/);
  assert.match(tail, /after/);
});

test("CMD-11 leaves ordinary output readable", () => {
  for (const text of [
    "commit 9f1c2ab47d3e5f60718293a4b5c6d7e8f9012345",
    "7d3f8a52-1c6e-4b0f-9a2d-5e8c7b6a4f31",
    "src/components/ShoppingCartOverview/index.test.js:42: total",
    "token: string",
    "password: undefined",
    "added 120 packages in 3s",
    "https://example.com/a/b?page=2",
    "keyboard: English",
  ])
    assert.equal(blackOut(text), text);
});

test("CMD-11 leaves ordinary paths and addresses readable", () => {
  for (const text of [
    "saved to /Users/user/Projects/Shop2024/src/index",
    "/var/folders/9x/k3l_2b1d4zq8m5v0c7w6n9pr0000gn/T/Isaac-Commands-7",
    "/private/var/folders/zz/zyxvpxvq6csfxvn_n0000000000000/T/Build42",
    "/home/user/Documents/Invoices2026/January/Total",
    "~/Library/Developer/Xcode/DerivedData/Shop2024/Build/Products",
    "./packages/Shop2024/dist/ShoppingCartOverview/index",
    "../Shop2024/node_modules/ReactDom18/lib/server",
    "/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX14.sdk/System/Library",
    "/Users/user/Library/Caches/Homebrew/downloads/9f1c2ab47d3e5f60718293a4b5c6d7e8f9012345/Python3",
    "cwd=/Users/user/Projects/Shop2024/src/index",
    "app.js:12:/Users/user/Projects/Shop2024/src/index",
    "PATH=/usr/bin:/Users/user/Library/Android2024/platform-tools/bin",
    "https://example.com/Projects/Shop2024/issues/ShoppingCart/comments",
    "http://localhost:3000/Projects/Shop2024/issues/ShoppingCart/comments",
    "--prefix=/Users/user/Projects/Shop2024/build/output",
    '{"file":"/Users/user/Projects/Shop2024/src/index"}',
    "/Users/user/Library/Developer/CoreSimulator/Devices/7D3F8A52-1C6E-4B0F-9A2D-5E8C7B6A4F31/data",
    "/usr/share/icons/Adwaita/symbolic/Devices/Computer2024/large",
    "at /Users/user/Projects/Shop2024/src/CartView.swift:42:7",
    "/Volumes/Backup2026/Photos/Summer/Lisbon/Originals",
  ])
    assert.equal(blackOut(text), text);
});

test("CMD-11 a key with slashes in it is no path, also if it begins with one", () => {
  const made = (n) =>
    createHash("sha512").update(`made-up ${n}`).digest("base64");
  // Without a digit nobody can tell a key from words, as before.
  const all = Array.from({ length: 3000 }, (_, n) =>
    made(n).slice(0, 40),
  ).filter((key) => /\d/.test(key.slice(1, 24)));
  const slashes = all.filter((key) => /.\/./.test(key));
  assert.ok(slashes.length > 20);
  const first = all.map((key) => "/" + key.slice(1));
  for (const key of [...slashes.slice(0, 200), ...first])
    for (const text of [key, `=${key}`, `x: ${key}`])
      assert.ok(!blackOut(text).includes(key), key);
  // Inside a path or an address, and never a part of it alone.
  for (const key of all.slice(0, 200).map((k) => k.replace(/[+/]/g, "a")))
    for (const piece of [key, key.slice(0, 24)])
      for (const text of [
        `/Users/user/Projects/Shop2024/${piece}/index`,
        `~/Library/Shop2024/Sessions/${piece}`,
        `/Users/user/my.app/Contents/Shop2024/${piece}`,
        `https://example.com/Shop2024/hook/${piece}`,
        `https://example.com/Shop2024/Orders2024/call?code=${piece}abcdefghijk`,
      ])
        assert.ok(!blackOut(text).includes(piece), text);
  // Without capitals too.
  const small = "/Users/user/Shop2024/" + "k3l2b1d4zq8m5" + "v0c7w6n9pr0a";
  assert.doesNotMatch(blackOut(small), /k3l2b1/);
});

// Made-up keys of the usual kinds, the same in every run.
const madeKey = (n) => {
  const bytes = createHash("sha512").update(`key ${n}`).digest();
  const hex = bytes.toString("hex");
  const uuid = hex
    .slice(0, 32)
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
  return [
    hex.slice(0, 32),
    hex.slice(0, 40),
    hex.slice(0, 64),
    hex.slice(0, 40).toUpperCase(),
    uuid,
    uuid.toUpperCase(),
    bytes.toString("base64url").slice(0, 43),
    bytes.toString("base64url").slice(0, 22) + "7",
  ][n % 8];
};

test("CMD-11 a key in a web address goes, whatever stands around it", () => {
  for (let n = 0; n < 900; n++) {
    const [key, id] = [madeKey(n), madeKey(8 * n + 4)];
    for (const text of [
      `https://contoso.webhook.office.com/webhookb2/${id}@${id}/IncomingWebhook/${key}/${id}`,
      `https://outlook.office.com/webhook/${id}@${id}/IncomingWebhook/${key}/${id}`,
      `https://api.example.com/v1/Tokens2/${key}`,
      `https://ci.example.com/Trigger/Build7/${key}`,
      `https://example.com/PasswordReset1/${id}/${key}`,
      `https://example.com/api/Key1/${key}`,
      `https://example.com/api/Key1/${key}/Delete`,
      `https://example.com:8443/Invite2026/Accept/${key}#top`,
      `//cdn.example.com/Private2026/Files/${key}/Total.pdf`,
      `url=https://example.com/Share2026/Folder/${key}`,
      `https://example.com/Shop2024/Login?next=/Orders2024/${key}`,
      `curl -X POST https://example.com/Hooks2024/Deploy/${key}`,
      `POST /Webhooks2/Deploy/${key}`,
      `/srv/Vault2/Keys/${key}`,
    ])
      assert.ok(!blackOut(text).includes(key), text);
  }
});

test("CMD-11 stays quick with strange output", () => {
  for (const text of [
    "a",
    "a_",
    "key",
    "://",
    "A1b",
    "-----BEGIN ",
    "x:\n",
    "eyJ",
    "-eyJ",
    "token=",
    "a=",
    "key=process.env.",
    "key=<",
    "key='",
    "key" + "1".repeat(76) + "x=abcdefgh ",
    "key" + "_1".repeat(36) + "x=abcdefgh ",
    "<key",
    "<a.",
    "/Aa1/",
    "/Users/user/Shop2024/Zx9kQ2mP7vL4/Total.",
    "key  ",
    "= ",
  ]) {
    const from = Date.now();
    blackOut(text.repeat(1_000_000 / text.length));
    assert.ok(Date.now() - from < 2000, text);
  }
});

test("CMD-11 knows the files that hold keys", () => {
  for (const file of [
    ".env",
    "/a/.ENV.local",
    "prod.env",
    "/u/.ssh/id_rsa",
    "a.pem",
    "/u/.aws/credentials",
    ".npmrc",
    "/x/Login Data",
    "secrets.yml",
  ])
    assert.ok(holdsKeys(file), file);
  for (const file of [
    ".env.example",
    "env.js",
    "/u/.ssh/id_rsa.pub",
    "keyboard.js",
    "README.md",
    "src/auth.js",
    "src/auth",
    "src/tokens",
    "tokens.css",
  ])
    assert.ok(!holdsKeys(file), file);
});

test("CMD-11 a search leaves out what may not be shown alone", () => {
  const fits = (glob, name) =>
    new RegExp(
      "^" +
        glob.replace(/\./g, "\\.").replace(/\*/g, ".*").replace(/\?/g, ".") +
        "$",
    ).test(name);
  const files =
    ".env .env.local .ENV prod.env .vault-token .htpasswd .bash_history .s3cfg cookies Secrets.yaml id.asc terraform.tfstate.backup token.txt tokens.json auth.json server.pem id_ed25519 .npmrc credentials.json".split(
      " ",
    );
  for (const file of [...files, "Login Data"]) {
    assert.ok(holdsKeys(file), file);
    assert.ok(
      leftOut.files.some((glob) => fits(glob, file)),
      file,
    );
  }
  for (const code of ["cookies.ts", "auth.ts", "tokens.css"])
    assert.ok(!leftOut.files.some((glob) => fits(glob, code)), code);
});
