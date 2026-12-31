// No secret stays in memory (PASSWORDS.md section 4): after every call the program searches its own memory.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { skip, sanitize, start, using, newFolder } = require("./program");
const { chip, chipBytes, body, login } = require("./stores");

const file = (folder) => path.join(folder, "logins.isaac");
const none = Buffer.alloc(32);

const hidden = (bytes) => Buffer.from(bytes.map((b) => b ^ 0x5a));

test(
  "PWD-12 no key, password or login is left in memory, whichever step fails",
  {
    skip:
      skip ||
      (process.platform !== "linux" && "reads its own memory through /proc") ||
      (sanitize && "the sanitizer keeps copies of its own"),
  },
  async () => {
    const newKey = Buffer.from(Array.from({ length: 32 }, (_, i) => 0xc0 + i));
    const password = "made-up master password for wiping";
    const wrong = "another made-up password, wrong";
    const chipKey = crypto.randomBytes(32);
    const own = { publicKeys: chip.publicKeys, key: chipKey };
    const marks = {
      username: "someone-made-up",
      password: "Tr0ub4dor&3-made-up",
    };
    const secret = body([login(1, marks)]);
    const more = body([login(1, { ...marks, label: "changed-made-up" })]);

    // A store with both ways in, whose password key is known here.
    const both = newFolder();
    let passwordKeys;
    let fileKey;
    await using("hooked", async ({ ask }) => {
      [, fileKey] = await ask("create", both, password, chipBytes(own), secret);
      const salt = fs.readFileSync(file(both)).subarray(26, 42);
      const knownSalt = Buffer.from(
        Array.from({ length: 16 }, (_, i) => 0xa0 + i),
      );
      const from = async (...parts) =>
        (await ask("argon", ...parts, 8, 3, 1))[1];
      passwordKeys = [
        await from(password, salt),
        await from(password, knownSalt),
        await from(wrong, knownSalt),
      ];
    })();
    const bytes = fs.readFileSync(file(both));
    const nonce = bytes.subarray(317, 341);

    const words = [
      password,
      wrong,
      marks.username,
      marks.password,
      "changed-made-up",
    ];
    const secrets = [
      fileKey,
      newKey,
      ...passwordKeys,
      chipKey,
      ...words.map((w) => Buffer.from(w)),
    ];
    const orders = {
      create: ["create", password, chipBytes(own), secret],
      password: ["password", password],
      "wrong password": ["password", wrong],
      chip: ["chip", chipKey],
      "wrong chip key": ["chip", newKey],
      read: ["read", fileKey],
      write: ["write", fileKey, nonce, more, null, chipBytes(own)],
      "write over a newer one": ["write", fileKey, none, more],
      "write what doesn't fit": ["write", fileKey, nonce, more + "x"],
      replace: ["replace", fileKey, wrong, chipBytes(own)],
    };
    const program = async (name, [order, ...parts]) => {
      const { ask, raw, kill } = start("hooked");
      try {
        await raw("cost", 8);
        await raw("known");
        const clean = async (why) => {
          const [, , unwiped] = await raw("calls");
          assert.equal(unwiped, "0", `${why}: memory given back unwiped`);
          for (const [i, one] of secrets.entries()) {
            const [found] = await raw("places", hidden(one));
            assert.equal(found, 0, `${why}: secret ${i} is still there`);
          }
        };
        let steps = 1;
        for (let at = 0; at <= steps; at++) {
          const folder = newFolder();
          if (order !== "create") {
            fs.mkdirSync(folder);
            fs.writeFileSync(file(folder), bytes);
          }
          await raw("fail", at, "no");
          await ask(order, folder, ...parts);
          if (!at) steps = (await raw("calls"))[1].split(",").length - 1;
          await clean(`${name}, step ${at}`);
        }
      } finally {
        kill();
      }
    };
    await Promise.all(
      Object.entries(orders).map(([name, o]) => program(name, o)),
    );

    // The search itself works: it finds what is really there.
    await using("hooked", async ({ raw }) => {
      const word = Buffer.from("forgotten bytes!");
      assert.deepEqual(await raw("places", hidden(word)), [0]);
      await raw("keep", word);
      assert.deepEqual(await raw("places", hidden(word)), [2]);
    })();
  },
);
