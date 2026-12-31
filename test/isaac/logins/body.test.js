// What may stand inside the file, and the one form of a site (PASSWORDS.md section 3).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, using } = require("./program");
const { stores, login, body, many } = require("./stores");

const one = login(1);
const good = JSON.parse(body([one]));
/** The good body with one login changed. */
const with_ = (more) =>
  JSON.stringify({ ...good, logins: [{ ...one, ...more }] });
const settings = (more) => JSON.stringify({ ...good, settings: more });
const text = JSON.stringify(good);

test(
  "PWD-12 the logins may be written in every way that JSON allows",
  { skip },
  using("plain", async ({ raw }) => {
    const fine = {
      ...Object.fromEntries(
        Object.entries(stores).map(([k, v]) => [k, v.json]),
      ),
      "gaps and lines": JSON.stringify(good, null, "\t").replace(
        /\n/g,
        "\r\n ",
      ),
      "spaces after it": text + " ".repeat(5000),
      "other order": JSON.stringify({
        logins: [Object.fromEntries(Object.entries(one).reverse())],
        settings: { minutes: 1, approve: "click" },
      }),
      "escaped slashes": text.replaceAll("/", "\\/"),
      "escaped letters": text.replace("https", "\\u0068ttps"),
      "escaped pair": with_({ label: "x" }).replace('"x"', '"\\ud83d\\uDDDD"'),
      "empty texts": with_({
        label: "",
        username: "",
        password: "",
        sites: [],
      }),
      "a name used as a value": with_({ label: '"password":"x"' }),
      "saved in 1970": with_({ savedAt: 0 }),
    };
    for (const [name, json] of Object.entries(fine))
      assert.deepEqual(await raw("fits", json), [0], name);
  }),
);

test(
  "PWD-12 anything else inside the file is refused",
  { skip },
  using("plain", async ({ raw }) => {
    const label = (bytes) =>
      Buffer.concat([
        Buffer.from(text.slice(0, text.indexOf('"Shop 1"') + 1)),
        Buffer.from(bytes),
        Buffer.from(text.slice(text.indexOf('"Shop 1"') + 7)),
      ]);
    assert.deepEqual(await raw("fits", label("fine")), [0]);
    const bad = {
      nothing: "",
      spaces: "   ",
      "a list": "[]",
      "no settings": JSON.stringify({ logins: [] }),
      "no logins": JSON.stringify({ settings: good.settings }),
      "logins twice": text.slice(0, -1) + ',"logins":[]}',
      "one more name": text.slice(0, -1) + ',"more":1}',
      "a comma at the end": text.slice(0, -1) + ",}",
      "a line end after it": text + "\n",
      "a zero after it": text + "\0",
      "a second one after it": text + "{}",
      "a mark before it": "\ufeff" + text,
      "unknown approve": settings({ approve: "always", minutes: 10 }),
      "approve too long": settings({ approve: "x".repeat(99), minutes: 10 }),
      "no minutes": settings({ approve: "click" }),
      "0 minutes": settings({ approve: "click", minutes: 0 }),
      "more than a day": settings({ approve: "click", minutes: 1441 }),
      "-1 minutes": settings({ approve: "click", minutes: -1 }),
      "1.5 minutes": settings({ approve: "click", minutes: 1.5 }),
      "minutes as text": settings({ approve: "click", minutes: "10" }),
      "minutes with a zero before": text.replace(":10}", ":010}"),
      "minutes like 1e1": text.replace(":10}", ":1e1}"),
      "endless minutes": text.replace(":10}", `:${"9".repeat(400)}}`),
      "short id": with_({ id: "ab" }),
      "long id": with_({ id: "a".repeat(33) }),
      "large letters in the id": with_({ id: "A".repeat(32) }),
      "other letters in the id": with_({ id: "g".repeat(32) }),
      "no password": with_({ password: undefined }),
      "password as a number": with_({ password: 1 }),
      "password null": with_({ password: null }),
      "password twice": text.replace('"label"', '"password":"x","label"'),
      "protected as a number": with_({ protected: 1 }),
      "protected cut": text.replace(":false", ":fals"),
      "savedAt before 1970": with_({ savedAt: -1 }),
      "savedAt with a fraction": with_({ savedAt: 1.5 }),
      "sites as text": with_({ sites: "https://a.example" }),
      "a site with a path": with_({ sites: ["https://a.example/"] }),
      "a site in large letters": with_({ sites: ["https://A.example"] }),
      "a site without https": with_({ sites: ["http://a.example"] }),
      "a bad second site": with_({ sites: ["https://a.example", "x"] }),
      "a very long site": with_({ sites: ["https://" + "a.".repeat(500)] }),
      "a line end in a text": label("a\nb"),
      "a zero in a text": label("a\\u0000b"),
      "an unknown escape": label("\\x41"),
      "a cut escape": label("\\u12"),
      "half a pair": label("\\ud83d"),
      "half a pair, then a letter": label("\\ud83d\\u0041"),
      "the second half alone": label("\\udddd"),
      "broken UTF-8": label([0xc3]),
      "UTF-8 with a letter written too long": label([0xc0, 0xaf]),
      "the same with three bytes": label([0xe0, 0x80, 0xaf]),
      "the same with four": label([0xf0, 0x80, 0x80, 0xaf]),
      "half a pair in UTF-8": label([0xed, 0xa0, 0x80]),
      "above the last letter": label([0xf4, 0x90, 0x80, 0x80]),
      "no letter at all": label([0xff]),
      "very deep": "[".repeat(100000),
    };
    for (const [name, json] of Object.entries(bad))
      assert.deepEqual(await raw("fits", json), [1], name);
    const all = Buffer.from(text);
    for (let size = 0; size < all.length; size++)
      assert.deepEqual(
        await raw("fits", all.subarray(0, size)),
        [1],
        `cut after ${size}`,
      );
  }),
);

test("PWD-12 200 logins are far below the limit", { skip }, () =>
  assert.ok(body(many(200)).length < 100000),
);

test(
  "PWD-4 every spelling of an address gives one form of its site",
  { skip },
  using("plain", async ({ ask }) => {
    const long = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
    for (const [address, site] of [
      ["https://www.amazon.in", "https://www.amazon.in"],
      ["https://www.amazon.in/ap/signin?a=b@c:d#e", "https://www.amazon.in"],
      ["HTTPS://WWW.Amazon.IN:443/", "https://www.amazon.in"],
      ["https://a.example:0443?x", "https://a.example"],
      ["https://a.example:8443#x", "https://a.example:8443"],
      ["https://a.example:65535", "https://a.example:65535"],
      ["https://a.example:80", "https://a.example:80"],
      ["https://xn--bcher-kva.example", "https://xn--bcher-kva.example"],
      ["https://my_shop.a-b.example", "https://my_shop.a-b.example"],
      ["https://192.168.0.1:8443/login", "https://192.168.0.1:8443"],
      ["https://localhost", "https://localhost"],
      [`https://${long}:65535`, `https://${long}:65535`],
    ])
      assert.deepEqual(
        await ask("site", address),
        ["ok", Buffer.from(site)],
        address,
      );
  }),
);

const hostile = [
  "",
  "https://",
  "https:///",
  "https:a.example",
  "https:/a.example",
  "https:\\\\a.example",
  "http://a.example",
  "ftp://a.example",
  "javascript://a.example",
  "view-source:https://a.example",
  " https://a.example",
  "https://a.example ",
  "https://a.exa\nmple",
  "https://a.example/\t",
  "https://a.example\0.evil.example",
  "https://user@a.example",
  "https://a.example:443@evil.example",
  "https://a.example\\@evil.example",
  "https://a.example\\.evil.example",
  "https://a.example%2eevil.example",
  "https://%61.example",
  "https://bücher.example",
  "https://аmazon.in", // the first letter is Cyrillic
  "https://amazon。in",
  "https://a.example.",
  "https://.a.example",
  "https://a..example",
  "https://a.example:",
  "https://a.example:/",
  "https://a.example:0",
  "https://a.example:65536",
  "https://a.example:4294967739",
  "https://a.example:44x",
  "https://a.example:443:443",
  "https://a.example:-1",
  "https://[::1]",
  "https://[::ffff:192.168.0.1]:443",
  "https://2130706433",
  "https://0x7f.0.0.1",
  "https://127.0.0.0x1",
  "https://127.1",
  "https://127.0.0.01",
  "https://1.2.3.4.5",
  "https://256.1.1.1",
  "https://a*.example",
  "https://a.example;b",
  "https://" + "a".repeat(64) + ".example",
  "https://" + "a.".repeat(127) + "a",
  "https://" + "a".repeat(100000),
];
test(
  `PWD-4 ${hostile.length} hostile addresses give no site`,
  { skip },
  using("plain", async ({ ask }) => {
    for (const address of hostile)
      assert.deepEqual(
        await ask("site", address),
        ["bad_input", Buffer.alloc(0)],
        address.slice(0, 60),
      );
  }),
);
