// Monocypher as it lies here, against published values and against a second program (PASSWORDS.md section 8).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { skip, native, using, sanitize } = require("./program");
const second = require("./second");

const h = (text) => Buffer.from(text.replace(/\s/g, ""), "hex");
const full = 262144;

test("PWD-12 Monocypher lies here unchanged", () => {
  const readme = fs.readFileSync(path.join(native, "README.md"), "utf8");
  const sums = [...readme.matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)];
  assert.deepEqual(
    sums.map((s) => s[2]),
    ["monocypher.c", "monocypher.h", "LICENSE-monocypher.md"],
  );
  for (const [, sum, name] of sums) {
    const file = fs.readFileSync(path.join(native, name));
    assert.equal(crypto.hash("sha256", file), sum, name);
  }
});

test("PWD-12 the cost of Argon2id in the app is 256 MB and 3 passes, 1 lane", () => {
  const code = fs.readFileSync(path.join(native, "store.c"), "utf8");
  assert.match(code, /ARGON_BLOCKS = 262144,/);
  assert.match(code, /ARGON_PASSES = 3\b/);
  assert.match(code, /\{CRYPTO_ARGON2_ID, ARGON_BLOCKS, ARGON_PASSES, 1\}/);
  assert.doesNotMatch(code, /HOOKS|getenv|#\s*ifndef/);
});

test(
  "PWD-12 Argon2id gives the values of RFC 9106 and of its reference program",
  { skip },
  using("plain", async ({ ask }) => {
    const rfc = [Buffer.alloc(32, 1), Buffer.alloc(16, 2), 32, 3, 4];
    assert.deepEqual(
      await ask("argon", ...rfc, Buffer.alloc(8, 3), Buffer.alloc(12, 4)),
      [
        "ok",
        h("0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659"),
      ],
    );
    // One lane, as in our file: values from the test suite of the reference program.
    for (const [blocks, passes, wanted] of [
      [
        65536,
        2,
        "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7",
      ],
      [
        256,
        2,
        "9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe",
      ],
    ])
      assert.deepEqual(
        await ask("argon", "password", "somesalt", blocks, passes, 1),
        ["ok", h(wanted)],
      );
  }),
);

test(
  "PWD-12 XChaCha20-Poly1305 gives the published values",
  { skip },
  using("plain", async ({ ask }) => {
    // draft-irtf-cfrg-xchacha-03, sections 2.2.1 and A.3.1
    const range = (from, size) =>
      Buffer.from(Array.from({ length: size }, (_, i) => from + i));
    assert.deepEqual(
      second.hchacha20(range(0, 32), h("000000090000004a0000000031415927")),
      h("82413b4227b27bfed30e42508a877d73a0f9e4d58a74a853c12ec41326d3ecdc"),
    );
    const text =
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.";
    const parts = [
      range(0x80, 32),
      range(0x40, 24),
      h("50515253c0c1c2c3c4c5c6c7"),
    ];
    const mac = h("c0875924c1c7987947deafd8780acf49");
    const locked = h(`
      bd6d179d3e83d43b9576579493c0e939572a1700252bfaccbed2902c21396cbb
      731c7f1b0b4aa6440bf3a82f4eda7e39ae64c6708c54c216cb96b72e1213b452
      2f8c9ba40db5d945b11b69b982c1bb9e3f3fac2bc369488f76b2383565d3fff9
      21f9664c97637da9768812f615c68b13b52e`);
    assert.deepEqual(await ask("seal", ...parts, text), ["ok", mac, locked]);
    assert.deepEqual(
      second.seal(...parts, Buffer.from(text)),
      Buffer.concat([mac, locked]),
    );
  }),
);

const noNode =
  !second.canArgon && "this Node has no Argon2 of its own (24.7 or newer)";
test(
  "PWD-12 100 random passwords give the same key as Node's Argon2",
  { skip: skip || noNode },
  async () => {
    const lanes = sanitize ? 4 : 8;
    await Promise.all(
      Array.from({ length: lanes }, (_, lane) =>
        using("plain", async ({ ask }) => {
          for (let i = lane; i < 100; i += lanes) {
            const password = crypto.randomBytes(1 + crypto.randomInt(200));
            const salt = crypto.randomBytes(16);
            const theirs = await new Promise((resolve, reject) =>
              crypto.argon2(
                "argon2id",
                {
                  message: password,
                  nonce: salt,
                  parallelism: 1,
                  tagLength: 32,
                  memory: full,
                  passes: 3,
                },
                (e, key) => (e ? reject(e) : resolve(key)),
              ),
            );
            assert.deepEqual(await ask("argon", password, salt, full, 3, 1), [
              "ok",
              theirs,
            ]);
          }
        })(),
      ),
    );
  },
);
