// Making, opening and changing a store, and the same file read and written by a second program.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { skip, using, newFolder } = require("./program");
const second = require("./second");
const { stores, master, chip, chipBytes, body, many } = require("./stores");

const noNode =
  !second.canArgon && "this Node has no Argon2 of its own (24.7 or newer)";
const json = body(many(2));
const none = Buffer.alloc(32);
const file = (folder) => path.join(folder, "logins.isaac");
const mode = (name) => fs.statSync(name).mode & 0o7777;
const chipB = {
  publicKeys: Buffer.from(chip.publicKeys).fill(9, 66),
  key: Buffer.alloc(32, 3),
};
chipB.publicKeys[65] = 4;

/** A new store with the cheap build. */
async function made(ask, { password = master, withChip, text = json } = {}) {
  const folder = newFolder();
  const [r, key] = await ask(
    "create",
    folder,
    password,
    withChip && chipBytes(withChip),
    text,
  );
  assert.equal(r, "ok");
  return { folder, key };
}

for (const [name, store] of Object.entries(stores))
  test(
    `PWD-12 the store "${name}" goes both ways between store.c and the second program, at full cost`,
    { skip: skip || noNode },
    using("plain", async ({ ask }) => {
      const { password, json } = store;
      const mine = newFolder();
      const [r, key] = await ask(
        "create",
        mine,
        password,
        store.chip && chipBytes(store.chip),
        json,
      );
      assert.equal(r, "ok");
      const seen = second.open(fs.readFileSync(file(mine)), { password });
      assert.deepEqual(seen, { key, json });

      const theirs = newFolder();
      const wanted = crypto.randomBytes(32);
      fs.mkdirSync(theirs);
      fs.writeFileSync(
        file(theirs),
        second.make({ password, chip: store.chip, json, key: wanted }),
      );
      assert.deepEqual(await ask("password", theirs, password), ["ok", wanted]);
      const [read, , text] = await ask("read", theirs, wanted);
      assert.deepEqual([read, text.toString()], ["ok", json]);
    }),
  );

test(
  "PWD-12 the file is laid out as section 3 says, and says nothing about the logins",
  { skip },
  using("hooked", async ({ ask, raw }) => {
    const { folder, key } = await made(ask, { withChip: chip });
    const bytes = fs.readFileSync(file(folder));
    assert.equal(bytes.length, 25 + 89 + 203 + 24 + 16 + 4096);
    assert.equal(bytes.subarray(0, 8).toString(), "ISAACPW1");
    assert.deepEqual([bytes[24], bytes[25], bytes[25 + 89]], [2, 1, 2]);
    assert.deepEqual(bytes.subarray(115, 245), chip.publicKeys);
    assert.deepEqual(second.open(bytes, { chipKey: chip.key }), { key, json });
    assert.deepEqual(await raw("look", folder), [
      0,
      bytes.subarray(8, 24).toString("hex"),
      "password",
      "chip",
      chip.publicKeys.subarray(0, 65).toString("hex"),
      chip.publicKeys.subarray(65).toString("hex"),
    ]);
    for (const word of ["Shop", "example", "password", "settings"])
      assert.equal(bytes.includes(word), false, word);
    assert.deepEqual([mode(folder), mode(file(folder))], [0o700, 0o600]);
    assert.deepEqual(fs.readdirSync(folder), ["logins.isaac", "logins.lock"]);
  }),
);

test(
  "PWD-12 a chip store that the second program made opens with the finished key",
  { skip },
  using("hooked", async ({ ask }) => {
    const folder = newFolder();
    fs.mkdirSync(folder);
    const key = crypto.randomBytes(32);
    fs.writeFileSync(file(folder), second.make({ chip, json, key }));
    assert.deepEqual(await ask("chip", folder, chip.key), ["ok", key]);
    assert.deepEqual(await ask("chip", folder, chipB.key), ["wrong_key", none]);
    assert.deepEqual(await ask("password", folder, master), ["no_slot", none]);
  }),
);

test(
  "PWD-12 a wrong master password or key opens nothing and gives nothing",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder, key } = await made(ask);
    for (const wrong of [
      master + " ",
      master.slice(1),
      master.toUpperCase(),
      "x",
    ])
      assert.deepEqual(await ask("password", folder, wrong), [
        "wrong_key",
        none,
      ]);
    for (const bad of ["", Buffer.from([0xff, 0xfe]), "x".repeat(1025)])
      assert.deepEqual(await ask("password", folder, bad), ["bad_input", none]);
    assert.deepEqual(await ask("chip", folder, chip.key), ["no_slot", none]);
    const almost = Buffer.from(key);
    almost[31] ^= 1;
    const [r, version, text] = await ask("read", folder, almost);
    assert.deepEqual(
      [r, version, text.length],
      ["refused", Buffer.alloc(24), 0],
    );
    const empty = newFolder();
    for (const order of ["password", "chip", "read", "look", "delete"])
      assert.equal((await ask(order, empty, chip.key))[0], "no_file", order);
  }),
);

test(
  "PWD-12 a new store never replaces one, and takes only what fits",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder } = await made(ask);
    const before = fs.readFileSync(file(folder));
    assert.deepEqual(await ask("create", folder, "another one", null, json), [
      "exists",
      none,
    ]);
    assert.deepEqual(fs.readFileSync(file(folder)), before);

    const at = newFolder();
    const noPoint = chipBytes(chip);
    noPoint[65] = 3;
    for (const [why, ...parts] of [
      ["bad_input", null, null, json],
      ["bad_input", "", null, json],
      ["bad_input", Buffer.from([0xff]), null, json],
      ["bad_input", "x".repeat(1025), null, json],
      ["bad_input", master, noPoint, json],
      ["bad_input", master, null, json + "x"],
      ["bad_input", master, null, null],
      ["full", master, null, json + " ".repeat(1048577 - json.length)],
    ])
      assert.deepEqual(await ask("create", at, ...parts), [why, none]);
    for (const folder of [at + "/", ""])
      assert.equal(
        (await ask("create", folder, master, null, json))[0],
        "bad_input",
      );
    assert.equal(fs.existsSync(at), false);
  }),
);

test(
  "PWD-12 the logins fill whole pages, up to exactly 1 MB",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder, key } = await made(ask);
    const head = 25 + 89 + 24 + 16;
    const long = (size) => {
      const label = (n) => body([{ ...many(1)[0], label: "x".repeat(n) }]);
      return label(size - label(0).length);
    };
    for (const [size, pages] of [
      [4095, 1],
      [4096, 1],
      [4097, 2],
      [1048576, 256],
    ]) {
      const [, version] = await ask("read", folder, key);
      const text = long(size);
      assert.equal(text.length, size);
      assert.deepEqual(await ask("write", folder, key, version, text), ["ok"]);
      assert.equal(fs.statSync(file(folder)).size, head + pages * 4096);
      const [r, , back] = await ask("read", folder, key);
      assert.equal(r, "ok");
      assert.ok(back.equals(Buffer.from(text)));
    }
    const [, version] = await ask("read", folder, key);
    assert.deepEqual(await ask("write", folder, key, version, long(1048577)), [
      "full",
    ]);
  }),
);

test(
  "PWD-10 changed logins are read back, with a new nonce for the same logins too",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder, key } = await made(ask);
    const seen = new Set();
    for (const text of [json, json, body([]), body(many(200)), json]) {
      const [, version] = await ask("read", folder, key);
      seen.add(version.toString("hex"));
      assert.deepEqual(await ask("write", folder, key, version, text), ["ok"]);
      assert.equal((await ask("read", folder, key))[2].toString(), text);
    }
    assert.equal(seen.size, 5);
    assert.deepEqual(await ask("password", folder, master), ["ok", key]);
  }),
);

test(
  "PWD-10 logins that somebody else changed meanwhile aren't overwritten",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder, key } = await made(ask);
    const [, version] = await ask("read", folder, key);
    assert.deepEqual(await ask("write", folder, key, version, body(many(3))), [
      "ok",
    ]);
    assert.deepEqual(await ask("write", folder, key, version, body([])), [
      "changed",
    ]);
    // Without saying which logins were read, nothing is written either.
    assert.deepEqual(await ask("write", folder, key, null, body([])), [
      "bad_input",
    ]);
    assert.equal((await ask("read", folder, key))[2].toString(), body(many(3)));
    const [, now] = await ask("read", folder, key);
    assert.deepEqual(await ask("write", folder, key, now, json + "x"), [
      "bad_input",
    ]);
    assert.deepEqual(await ask("write", folder, none, now, json), ["refused"]);
  }),
);

test(
  "PWD-12 a second way in can be added, with the same file key",
  { skip },
  using("hooked", async ({ ask }) => {
    const a = await made(ask);
    assert.deepEqual(await ask("add", a.folder, a.key, null, chipBytes(chip)), [
      "ok",
    ]);
    const b = await made(ask, { password: null, withChip: chip });
    assert.deepEqual(await ask("add", b.folder, b.key, master, null), ["ok"]);
    for (const { folder, key } of [a, b]) {
      assert.deepEqual(await ask("password", folder, master), ["ok", key]);
      assert.deepEqual(await ask("chip", folder, chip.key), ["ok", key]);
      assert.equal((await ask("read", folder, key))[2].toString(), json);
      // The password's slot stands first, whichever came first.
      assert.equal(fs.readFileSync(file(folder))[25], 1);
      assert.deepEqual(await ask("add", folder, key, "another", null), [
        "exists",
      ]);
      assert.deepEqual(await ask("add", folder, key, null, chipBytes(chipB)), [
        "exists",
      ]);
      assert.deepEqual(await ask("add", folder, key, null, null), [
        "bad_input",
      ]);
      assert.deepEqual(await ask("add", folder, none, "another", null), [
        "refused",
      ]);
    }
  }),
);

test(
  "PWD-5 changed safety settings lock the chip slot anew, so an older copy fails with the finger",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder, key } = await made(ask, { withChip: chip });
    const old = fs.readFileSync(file(folder));
    const [, version] = await ask("read", folder, key);
    const strict = body(many(2), { approve: "touch_id" });
    assert.deepEqual(await ask("write", folder, key, version, strict), [
      "bad_input", // the old copy would still open with the finger
    ]);
    assert.deepEqual(
      await ask("write", folder, key, version, strict, null, chipBytes(chipB)),
      ["ok"],
    );
    assert.deepEqual(await ask("chip", folder, chip.key), ["wrong_key", none]);
    assert.deepEqual(await ask("chip", folder, chipB.key), ["ok", key]);
    assert.deepEqual(await ask("password", folder, master), ["ok", key]);
    fs.writeFileSync(file(folder), old);
    assert.deepEqual(await ask("chip", folder, chipB.key), ["wrong_key", none]);

    const plain = await made(ask);
    const [, v] = await ask("read", plain.folder, plain.key);
    assert.deepEqual(
      await ask(
        "write",
        plain.folder,
        plain.key,
        v,
        json,
        null,
        chipBytes(chip),
      ),
      ["no_slot"],
    );
  }),
);

test(
  "PWD-12 a new master password or a way in less gives a new file key, and an old copy opens nothing new",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder, key } = await made(ask, { withChip: chip });
    const old = fs.readFileSync(file(folder));

    // The master password goes.
    const [r, second_] = await ask(
      "replace",
      folder,
      key,
      null,
      chipBytes(chipB),
    );
    assert.equal(r, "ok");
    assert.notDeepEqual(second_, key);
    assert.deepEqual(await ask("password", folder, master), ["no_slot", none]);
    assert.deepEqual(await ask("chip", folder, chip.key), ["wrong_key", none]);
    assert.deepEqual(await ask("chip", folder, chipB.key), ["ok", second_]);
    assert.equal((await ask("read", folder, key))[0], "refused");
    assert.equal((await ask("read", folder, second_))[2].toString(), json);
    const now = fs.readFileSync(file(folder));
    assert.deepEqual(now.subarray(0, 24), old.subarray(0, 24));

    // The old file put back: neither the new chip key nor the key in memory opens it, or writes into it.
    fs.writeFileSync(file(folder), old);
    assert.deepEqual(await ask("chip", folder, chipB.key), ["wrong_key", none]);
    assert.equal((await ask("read", folder, second_))[0], "refused");
    assert.deepEqual(
      await ask("write", folder, second_, old.subarray(317, 341), json),
      ["refused"],
    );

    // A new master password, and the chip goes.
    fs.writeFileSync(file(folder), now);
    const [, third] = await ask("replace", folder, second_, "a new one", null);
    assert.deepEqual(await ask("password", folder, master), [
      "wrong_key",
      none,
    ]);
    assert.deepEqual(await ask("password", folder, "a new one"), ["ok", third]);
    assert.deepEqual(await ask("chip", folder, chipB.key), ["no_slot", none]);

    // Nothing changes if the request doesn't fit.
    assert.deepEqual(await ask("replace", folder, third, null, null), [
      "bad_input",
      third,
    ]);
    assert.deepEqual(await ask("replace", folder, second_, "x", null), [
      "refused",
      second_,
    ]);
    assert.deepEqual(await ask("password", folder, "a new one"), ["ok", third]);
  }),
);

test(
  "PWD-10 delete all removes the file and what a power cut left",
  { skip },
  using("hooked", async ({ ask }) => {
    const { folder } = await made(ask);
    fs.writeFileSync(file(folder) + ".new", "left over");
    assert.deepEqual(await ask("delete", folder), ["ok"]);
    assert.deepEqual(fs.readdirSync(folder), ["logins.lock"]);
    assert.deepEqual(await ask("delete", folder), ["no_file"]);
    // A file that Isaac can't read goes too, and a new store can start.
    fs.writeFileSync(file(folder), "not a store");
    assert.deepEqual(await ask("delete", folder), ["ok"]);
    assert.equal((await ask("create", folder, master, null, json))[0], "ok");
  }),
);
