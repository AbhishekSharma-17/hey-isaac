// Files that Isaac didn't write, or that somebody changed (PASSWORDS.md section 8, "Refused").
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { skip, using, newFolder } = require("./program");
const second = require("./second");
const { master, chip, chipBytes, body, many } = require("./stores");

const json = body(many(2));
const none = Buffer.alloc(32);
const HEAD = { password: 25 + 89, chip: 25 + 203, both: 25 + 89 + 203 };

async function store(ask, password, withChip) {
  const folder = newFolder();
  const [r, key] = await ask(
    "create",
    folder,
    password,
    withChip && chipBytes(withChip),
    json,
  );
  assert.equal(r, "ok");
  const name = path.join(folder, "logins.isaac");
  return { folder, key, name, bytes: fs.readFileSync(name) };
}
/** Every way to open this file fails, and gives nothing. */
async function refused(ask, { folder, key, name }, bytes, why) {
  fs.writeFileSync(name, bytes);
  const answers = [
    await ask("password", folder, master),
    await ask("chip", folder, chip.key),
    await ask("read", folder, key),
  ];
  for (const [r, given, text] of answers) {
    assert.match(r, /^(refused|wrong_key|no_slot)$/, why);
    assert.equal(given.equals(Buffer.alloc(given.length)), true, why);
    assert.equal(text?.length ?? 0, 0, why);
  }
  assert.equal(answers[2][0], "refused", why);
  return answers.map(([r]) => r);
}

test(
  "PWD-12 every single byte of a small store, changed once, is noticed",
  { skip },
  () => {
    const lanes = 8;
    const part = (lane) =>
      using("hooked", async ({ ask }) => {
        const one = await store(ask, master, chip);
        for (let i = lane; i < one.bytes.length; i += lanes) {
          const bytes = Buffer.from(one.bytes);
          bytes[i] ^= 1 << crypto.randomInt(8);
          await refused(ask, one, bytes, `byte ${i}`);
        }
        fs.writeFileSync(one.name, one.bytes);
        assert.deepEqual(await ask("password", one.folder, master), [
          "ok",
          one.key,
        ]);
      })();
    return Promise.all(Array.from({ length: lanes }, (_, i) => part(i)));
  },
);

test(
  "PWD-12 a file cut short at any length, or too long, is refused before anything is computed",
  { skip },
  () => {
    const all = (answers) =>
      assert.deepEqual(answers, ["refused", "refused", "refused"]);
    const one = (password, withChip) =>
      using("hooked", async ({ ask, raw }) => {
        const it = await store(ask, password, withChip);
        const longer = (more) => Buffer.concat([it.bytes, Buffer.alloc(more)]);
        for (let size = 0; size < it.bytes.length; size++)
          all(
            await refused(ask, it, it.bytes.subarray(0, size), `${size} bytes`),
          );
        for (const more of [1, 16, 4095, 4097, 1048576, 1048577, 3e6])
          all(await refused(ask, it, longer(more), `${more} more`));
        // One page more fits the form, but not the check value.
        await refused(ask, it, longer(4096), "one page more");
        // A file far too long isn't even read.
        fs.writeFileSync(it.name, longer(3e6));
        await raw("fail", 0);
        await ask("password", it.folder, master);
        assert.equal((await raw("calls"))[1], "open,openat,fstat,close,close,");
      })();
    return Promise.all([one(master, chip), one(master, null), one(null, chip)]);
  },
);

test(
  "PWD-12 a file that grows or shrinks while it is read is refused, and so are a pipe and a folder",
  { skip },
  using("hooked", async ({ ask, raw }) => {
    const one = await store(ask, master, chip);
    const calls = "open,openat,fstat,mmap,read,read".split(",");
    for (const [at, how] of [
      [calls.indexOf("read") + 1, "end"],
      [calls.indexOf("read") + 1, "more"],
      [calls.lastIndexOf("read") + 1, "more"],
    ]) {
      await raw("fail", at, how);
      assert.deepEqual(await ask("read", one.folder, one.key), [
        "refused",
        Buffer.alloc(24),
        Buffer.alloc(0),
      ]);
      // Only one piece of memory: nothing was unlocked.
      assert.equal((await raw("calls"))[1].match(/mmap/g).length, 1);
    }
    await raw("fail", 0);
    assert.equal((await ask("read", one.folder, one.key))[0], "ok");
    fs.rmSync(one.name);
    execFileSync("mkfifo", [one.name]);
    assert.equal((await ask("password", one.folder, master))[0], "refused");
    fs.rmSync(one.name);
    fs.mkdirSync(one.name);
    assert.equal((await ask("password", one.folder, master))[0], "refused");
  }),
);

test(
  "PWD-12 every wrong number or kind of slots is refused",
  { skip },
  using("hooked", async ({ ask }) => {
    const one = await store(ask, master, chip);
    const b = one.bytes;
    const password = b.subarray(25, HEAD.password);
    const chipSlot = b.subarray(HEAD.password, HEAD.both);
    const rest = b.subarray(HEAD.both);
    const all = (r, why) =>
      assert.deepEqual(r, ["refused", "refused", "refused"], why);
    for (let count = 0; count < 256; count++) {
      if (count === 2) continue;
      const bytes = Buffer.from(b);
      bytes[24] = count;
      all(await refused(ask, one, bytes, `${count} slots`), count);
    }
    for (let kind = 0; kind < 256; kind++) {
      const bytes = Buffer.from(b);
      if (kind !== 1) bytes[25] = kind;
      else bytes[HEAD.password] = 1;
      all(await refused(ask, one, bytes, `kind ${kind}`), kind);
    }
    for (const [why, ...slots] of [
      ["chip first", chipSlot, password],
      ["password twice", password, password],
      ["chip twice", chipSlot, chipSlot],
      ["three", password, chipSlot, password],
    ]) {
      const head = [b.subarray(0, 24), Buffer.from([slots.length]), ...slots];
      // Also with a body that is locked rightly for this head, by someone who knows the file key.
      const start = Buffer.concat(head);
      const nonce = crypto.randomBytes(24);
      const text = Buffer.alloc(4096, " ");
      text.write(json);
      all(await refused(ask, one, Buffer.concat([start, rest])), why);
      all(
        await refused(
          ask,
          one,
          Buffer.concat([
            start,
            nonce,
            second.seal(one.key, nonce, start, text),
          ]),
        ),
        why,
      );
    }
  }),
);

test(
  "PWD-12 a slot or a body from another store opens nothing",
  { skip },
  using("hooked", async ({ ask }) => {
    // The same master password and the same chip key, so only the store's own id tells the slots apart.
    const a = await store(ask, master, chip);
    const b = await store(ask, master, chip);
    const mix = (...from) => {
      const cuts = [0, 8, 24, 25, HEAD.password, HEAD.both, a.bytes.length];
      return Buffer.concat(
        from.map((one, i) => one.bytes.subarray(cuts[i], cuts[i + 1])),
      );
    };
    assert.deepEqual(mix(a, a, a, a, a, a), a.bytes);
    const answers = async (bytes) => refused(ask, a, bytes);
    assert.deepEqual(await answers(mix(a, a, a, b, a, a)), [
      "wrong_key",
      "refused",
      "refused",
    ]);
    assert.deepEqual(await answers(mix(a, a, a, a, b, a)), [
      "refused",
      "wrong_key",
      "refused",
    ]);
    assert.deepEqual(await answers(mix(a, a, a, a, a, b)), [
      "refused",
      "refused",
      "refused",
    ]);
    assert.deepEqual(await answers(mix(a, b, a, a, a, a)), [
      "wrong_key",
      "wrong_key",
      "refused",
    ]);
    // A whole foreign store opens with its own password, but never with the key in memory.
    fs.writeFileSync(a.name, b.bytes);
    assert.equal((await ask("read", a.folder, a.key))[0], "refused");
  }),
);

test(
  "PWD-12 a forged chip slot fails: whoever made it doesn't know the store secret",
  { skip },
  using("hooked", async ({ ask }) => {
    const one = await store(ask, null, chip);
    const forged = second.make({
      chip: { publicKeys: chip.publicKeys, key: crypto.randomBytes(32) },
      json: body([]),
      id: one.bytes.subarray(8, 24),
    });
    assert.deepEqual(await refused(ask, one, forged), [
      "no_slot",
      "wrong_key",
      "refused",
    ]);
  }),
);

test(
  "PWD-12 a file that is locked rightly but holds something else is refused",
  { skip },
  using("hooked", async ({ ask }) => {
    const folder = newFolder();
    fs.mkdirSync(folder);
    const name = path.join(folder, "logins.isaac");
    const key = crypto.randomBytes(32);
    for (const text of [
      json + "\n",
      json + "\0",
      json.replace("https:", "http:"),
      "{}",
      " ",
    ]) {
      fs.writeFileSync(name, second.make({ chip, json: text, key }));
      assert.deepEqual(await ask("chip", folder, chip.key), ["refused", none]);
      assert.equal((await ask("read", folder, key))[0], "refused");
    }
    // Public keys in another form than 04, x, y.
    for (const at of [0, 65]) {
      const publicKeys = Buffer.from(chip.publicKeys);
      publicKeys[at] = 2;
      const other = { publicKeys, key: chip.key };
      fs.writeFileSync(name, second.make({ chip: other, json, key }));
      assert.deepEqual(await ask("chip", folder, chip.key), ["refused", none]);
    }
  }),
);
