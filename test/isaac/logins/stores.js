// The five stores that both computers must open, with made-up logins only.
//
//   node test/isaac/logins/stores.js <folder>    writes them there, half by store.c and half by second.js
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const settings = { approve: "click_or_name", minutes: 10 };
const login = (n, more) => ({
  id: crypto
    .createHash("sha256")
    .update(`login ${n}`)
    .digest("hex")
    .slice(0, 32),
  label: `Shop ${n}`,
  username: `mia${n}@example.com`,
  password: `made-up p@ss ${n} "\\/`,
  sites: [`https://shop${n}.example.com`],
  protected: n % 7 === 0,
  savedAt: 1798329600 + n,
  ...more,
});
const many = (count) => Array.from({ length: count }, (_, n) => login(n));

const scripts = [
  ["काम", "मिया", "पासवर्ड १२३ नमस्ते"],
  ["العمل", "ميا", "كلمة السر ٤٥٦"],
  ["仕事 🗝️", "ミア", "秘密の言葉です𠮷"],
  ["Büro", "Zoë", "e\u0301 is not \u00e9\t\n"],
].map(([label, username, password], n) =>
  login(n, {
    label,
    username,
    password,
    sites: [
      `https://xn--bcher-kva.example`,
      `https://shop.example:${8000 + n}`,
    ],
  }),
);

/** Made up. The chip key stands for what the Mac's chip step would give, the public keys are no real points. */
const master = "made up horse battery staple";
const chip = {
  publicKeys: Buffer.concat(
    [1, 2].map((n) => Buffer.concat([Buffer.from([4]), Buffer.alloc(64, n)])),
  ),
  key: Buffer.from("a made-up finished 32-byte key !"),
};
const chipBytes = (one) => Buffer.concat([one.publicKeys, one.key]);

const body = (logins, more) =>
  JSON.stringify({ settings: { ...settings, ...more }, logins });
const stores = {
  "password-only": { by: "store.c", json: body(many(3)) },
  "chip-and-password": { by: "second.js", chip, json: body(many(3)) },
  empty: { by: "second.js", json: body([]) },
  "200-logins": { by: "store.c", json: body(many(200)) },
  scripts: {
    by: "second.js",
    json: body(scripts, { approve: "touch_id", minutes: 3 }),
    password: "Straße पासवर्ड 🗝️ made up",
  },
};
for (const one of Object.values(stores)) one.password ??= master;

module.exports = { stores, master, chip, chipBytes, login, body, many };

async function write(folder) {
  const { start } = require("./program");
  const second = require("./second");
  const program = start();
  for (const [name, { by, chip, json, password }] of Object.entries(stores)) {
    const at = path.join(folder, name);
    fs.mkdirSync(at, { recursive: true, mode: 0o700 });
    const file = path.join(at, "logins.isaac");
    fs.rmSync(file, { force: true });
    if (by === "second.js")
      fs.writeFileSync(file, second.make({ password, chip, json }), {
        mode: 0o600,
      });
    else {
      const [r] = await program.ask("create", at, password, null, json);
      if (r !== "ok") throw Error(`${name}: ${r}`);
      fs.rmSync(path.join(at, "logins.lock"));
    }
    fs.writeFileSync(path.join(at, "expected.json"), json + "\n");
  }
  await program.end();
  fs.writeFileSync(
    path.join(folder, "keys.txt"),
    [
      "All made up. None of this opens anything but the stores in this folder.",
      "",
      `Master password of all but "scripts": ${master}`,
      `Master password of "scripts" (UTF-8, NFC): ${stores.scripts.password}`,
      `The finished 32-byte key of the chip slot in "chip-and-password": ${chip.key.toString("hex")}`,
      `Its public keys are no real points: 04 and 64 times 01, 04 and 64 times 02.`,
      "",
      "expected.json is what each store holds, with a line end after it.",
      "",
    ].join("\n"),
  );
}
if (require.main === module && process.argv[2])
  write(path.resolve(process.argv[2]));
