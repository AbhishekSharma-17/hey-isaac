// A second program for the same file, written from docs/PASSWORDS.md section 3 and not from store.c. Node gives
// Argon2 (from 24.7 on) and ChaCha20-Poly1305 with a short nonce. The step to the long nonce is here.
const crypto = require("node:crypto");

const MAGIC = Buffer.from("ISAACPW1");
const canArgon = typeof crypto.argon2Sync === "function";

/** HChaCha20: a key and 16 bytes give a new key. */
function hchacha20(key, input) {
  const s = new Uint32Array(16);
  s.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);
  for (let i = 0; i < 8; i++) s[4 + i] = key.readUInt32LE(4 * i);
  for (let i = 0; i < 4; i++) s[12 + i] = input.readUInt32LE(4 * i);
  const turn = (a, b, by) => {
    s[a] ^= s[b];
    s[a] = (s[a] << by) | (s[a] >>> (32 - by));
  };
  const quarter = (a, b, c, d) => {
    s[a] += s[b];
    turn(d, a, 16);
    s[c] += s[d];
    turn(b, c, 12);
    s[a] += s[b];
    turn(d, a, 8);
    s[c] += s[d];
    turn(b, c, 7);
  };
  for (let i = 0; i < 10; i++) {
    for (let n = 0; n < 4; n++) quarter(n, n + 4, n + 8, n + 12);
    for (let n = 0; n < 4; n++)
      quarter(n, 4 + ((n + 1) % 4), 8 + ((n + 2) % 4), 12 + ((n + 3) % 4));
  }
  const out = Buffer.alloc(32);
  [0, 1, 2, 3, 12, 13, 14, 15].forEach((w, i) =>
    out.writeUInt32LE(s[w], 4 * i),
  );
  return out;
}

const cipher = (make, key, nonce, extra) => {
  const short = Buffer.concat([Buffer.alloc(4), nonce.subarray(16)]);
  const one = make(
    "chacha20-poly1305",
    hchacha20(key, nonce.subarray(0, 16)),
    short,
    { authTagLength: 16 },
  );
  one.setAAD(extra);
  return one;
};
/** The check value first, then the locked bytes. */
function seal(key, nonce, extra, text) {
  const one = cipher(crypto.createCipheriv, key, nonce, extra);
  const locked = Buffer.concat([one.update(text), one.final()]);
  return Buffer.concat([one.getAuthTag(), locked]);
}
/** Throws if anything was changed. */
function unseal(key, nonce, extra, locked) {
  const one = cipher(crypto.createDecipheriv, key, nonce, extra);
  one.setAuthTag(locked.subarray(0, 16));
  return Buffer.concat([one.update(locked.subarray(16)), one.final()]);
}

const argon = (password, salt, memory = 262144) =>
  crypto.argon2Sync("argon2id", {
    message: Buffer.from(password),
    nonce: salt,
    parallelism: 1,
    tagLength: 32,
    memory,
    passes: 3,
  });

const random = crypto.randomBytes;

/** A whole file. `chip` is { publicKeys: 130 bytes, key }, `memory` only for tests of the cheap build. */
function make({
  password,
  chip,
  json,
  id = random(16),
  key = random(32),
  memory,
}) {
  const owner = Buffer.concat([MAGIC, id]);
  const slot = (own, withKey) => {
    const nonce = random(24);
    const locked = seal(withKey, nonce, Buffer.concat([owner, own]), key);
    return Buffer.concat([own, nonce, locked]);
  };
  const slots = [];
  if (password !== undefined) {
    const salt = random(16);
    const own = Buffer.concat([Buffer.from([1]), salt]);
    slots.push(slot(own, argon(password, salt, memory)));
  }
  if (chip)
    slots.push(
      slot(Buffer.concat([Buffer.from([2]), chip.publicKeys]), chip.key),
    );
  const head = Buffer.concat([owner, Buffer.from([slots.length]), ...slots]);
  const text = Buffer.from(json);
  const pages = Math.ceil(text.length / 4096) * 4096;
  const body = Buffer.concat([text, Buffer.alloc(pages - text.length, " ")]);
  const nonce = random(24);
  return Buffer.concat([head, nonce, seal(key, nonce, head, body)]);
}

/** Opens a whole file with { password } or { chipKey }. Gives the file key and the text of the logins. */
function open(file, { password, chipKey, memory }) {
  if (!file.subarray(0, 8).equals(MAGIC)) throw Error("not our file");
  const owner = file.subarray(0, 24);
  let at = 25;
  let key;
  for (let i = 0; i < file[24]; i++) {
    const before = file[at] === 1 ? 17 : 131;
    const own = file.subarray(at, at + before);
    const nonce = file.subarray(at + before, at + before + 24);
    const locked = file.subarray(at + before + 24, at + before + 72);
    const extra = Buffer.concat([owner, own]);
    if (file[at] === 1 && password !== undefined)
      key = unseal(
        argon(password, own.subarray(1), memory),
        nonce,
        extra,
        locked,
      );
    if (file[at] === 2 && chipKey) key = unseal(chipKey, nonce, extra, locked);
    at += before + 72;
  }
  const nonce = file.subarray(at, at + 24);
  const body = unseal(key, nonce, file.subarray(0, at), file.subarray(at + 24));
  return { key, json: body.toString().replace(/ +$/, "") };
}

module.exports = { canArgon, argon, hchacha20, seal, unseal, make, open };
