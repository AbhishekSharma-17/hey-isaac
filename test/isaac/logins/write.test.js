// Writing that breaks off, two programs at once, and links in the way (PASSWORDS.md section 8, "Power cut").
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { skip, start, using, newFolder } = require("./program");
const second = require("./second");
const { master, chip, chipBytes, body, many, login } = require("./stores");

const before = body(many(2));
const after = body(many(30));
const chipB = Buffer.concat([chip.publicKeys, Buffer.alloc(32, 3)]);
const none = Buffer.alloc(32);
const file = (folder) => path.join(folder, "logins.isaac");
const left = (folder) => fs.existsSync(file(folder) + ".new");

const key = crypto.randomBytes(32);
const template = second.make({ chip, json: before, key });
/** A store that only the chip key opens, made without the program under test. */
function store() {
  const folder = newFolder();
  fs.mkdirSync(folder, { mode: 0o700 });
  fs.writeFileSync(file(folder), template);
  return folder;
}
const version = template.subarray(25 + 203, 25 + 203 + 24);

/** Each change: how it is asked for, and what a finished one looks like, read with the second program. */
const changes = {
  create: {
    folder: newFolder,
    order: (folder) => ["create", folder, null, chipBytes(chip), after],
    old: (folder) => !fs.existsSync(file(folder)),
    done: (bytes) => second.open(bytes, { chipKey: chip.key }).json === after,
  },
  write: {
    folder: store,
    order: (folder) => ["write", folder, key, version, after, null, chipB],
    done: (bytes) =>
      second.open(bytes, { chipKey: chipB.subarray(130) }).json === after,
  },
  replace: {
    folder: store,
    order: (folder) => ["replace", folder, key, "a new password", chipB],
    done: (bytes) => {
      const seen = second.open(bytes, { chipKey: chipB.subarray(130) });
      return bytes[24] === 2 && seen.json === before && !seen.key.equals(key);
    },
  },
  delete: {
    folder: store,
    order: (folder) => ["delete", folder],
    gone: true,
  },
};
const fileKey = (folder) => {
  const bytes = fs.readFileSync(file(folder));
  for (const chipKey of [chip.key, chipB.subarray(130)])
    try {
      return second.open(bytes, { chipKey }).key;
    } catch {}
};
function state(change, folder) {
  if (!fs.existsSync(file(folder)))
    return change.gone ? "new" : change.old ? "old" : "lost";
  const bytes = fs.readFileSync(file(folder));
  if (!change.old && bytes.equals(template)) return "old";
  return change.done(bytes) ? "new" : "broken";
}

for (const [name, change] of Object.entries(changes))
  test(
    `PWD-12 "${name}" that breaks off at any step leaves the old file or the new one`,
    { skip },
    async () => {
      const once = async (at, how) => {
        const program = start("hooked");
        const folder = change.folder();
        await program.raw("cost", 8);
        await program.raw("fail", at, how);
        let answer;
        try {
          answer = await program.ask(...change.order(folder));
        } catch (e) {
          if (e.code !== 9) throw e; // 9: ended by the test
          answer = ["died"];
        }
        const now = state(change, folder);
        const [, steps] =
          answer[0] === "died" ? [] : await program.raw("calls");
        const [errno] = answer[0] === "died" ? [] : await program.raw("why");
        await (answer[0] === "died" ? program.ended : program.end());
        return { folder, now, steps, answer, errno };
      };
      const clean = await once(0, "");
      assert.deepEqual([clean.answer[0], clean.now], ["ok", "new"]);
      const steps = clean.steps.split(",").slice(0, -1);
      assert.ok(steps.includes("owner") && steps.includes("flock"));
      // Flushed before it is renamed, and the folder after that. Killing can't show this.
      if (name === "delete") assert.match(clean.steps, /unlink,unlink,flush,/);
      else assert.match(clean.steps, /write,flush,close,rename,flush,/);

      const seen = new Set();
      const jobs = steps.flatMap((step, i) =>
        [
          "no",
          "die",
          ...(step === "write" ? ["half", "halfdie", "again"] : []),
          ...(step === "read" || step === "flock" ? ["again"] : []),
        ].map((how) => async () => {
          const why = `step ${i + 1}, ${step}, ${how}`;
          const { folder, now, answer, errno } = await once(i + 1, how);
          const [r, given] = answer;
          seen.add(r);
          assert.match(now, /^(old|new)$/, why);
          if (how === "half" || how === "again") assert.equal(r, "ok", why);
          else if (how === "no") {
            assert.match(r, /^(ok|failed|refused|unsure)$/, why);
            if (step === "owner") assert.equal(r, "refused", why);
            if (r === "ok") assert.equal(step, "close", why); // of something that was only read
            if (r === "failed")
              assert.equal(errno, step === "random" ? 5 : 28, why);
          }
          if (r === "ok" || r === "unsure") {
            assert.equal(now, "new", why);
            // The file key that was given is the one of the file that lies there.
            if (given) assert.equal(fileKey(folder).equals(given), true, why);
          }
          if (r === "failed" || r === "refused") {
            assert.equal(now, "old", why);
            assert.equal(left(folder), false, why);
            if (name === "create") assert.deepEqual(given, none, why);
            if (name === "replace") assert.deepEqual(given, key, why);
          }
          // Whatever happened, the next change works and clears up.
          await using("hooked", async ({ ask }) => {
            if (now === "new") {
              assert.equal(
                (await ask("delete", folder))[0],
                change.gone ? "no_file" : "ok",
                why,
              );
            } else {
              assert.equal((await ask(...change.order(folder)))[0], "ok", why);
              assert.equal(state(change, folder), "new", why);
            }
            assert.equal(left(folder), false, why);
          })();
        }),
      );
      await Promise.all(
        Array.from({ length: 8 }, async () => {
          for (let job; (job = jobs.pop());) await job();
        }),
      );
      assert.ok(["ok", "failed", "unsure", "died"].every((r) => seen.has(r)));
    },
  );

test(
  "PWD-12 killed at 200 random moments while writing, the file is always the old or the new one",
  { skip },
  async () => {
    let leftovers = 0;
    const one = async () => {
      const folder = store();
      const program = start();
      await program.raw(
        "rewrite",
        folder,
        key,
        before,
        after,
        null,
        chipBytes(chip),
      );
      await new Promise((r) => setTimeout(r, Math.random() * 25));
      program.kill();
      assert.equal((await program.ended).signal, "SIGKILL");
      leftovers += left(folder);
      const { json } = second.open(fs.readFileSync(file(folder)), {
        chipKey: chip.key,
      });
      assert.ok(json === before || json === after);
    };
    await Promise.all(
      Array.from({ length: 10 }, async () => {
        for (let i = 0; i < 20; i++) await one();
      }),
    );
    // Otherwise it was never killed in the middle.
    assert.ok(
      leftovers > 0,
      "no kill came between the first byte and the rename",
    );
  },
);

test(
  "PWD-12 four programs that add logins at once lose none",
  { skip },
  async () => {
    const folder = store();
    const each = 15;
    await Promise.all(
      Array.from({ length: 4 }, (_, n) =>
        using("plain", async ({ ask }) => {
          for (let i = 0; i < each;) {
            const [, version, text] = await ask("read", folder, key);
            const now = JSON.parse(text);
            now.logins.push(login(100 * (n + 1) + i));
            const [r] = await ask(
              "write",
              folder,
              key,
              version,
              JSON.stringify(now),
              null,
              chipBytes(chip),
            );
            if (r === "ok") i++;
            else assert.match(r, /^(changed|busy)$/);
          }
        })(),
      ),
    );
    const { json } = second.open(fs.readFileSync(file(folder)), {
      chipKey: chip.key,
    });
    const ids = new Set(JSON.parse(json).logins.map((l) => l.id));
    assert.equal(ids.size, 2 + 4 * each);
  },
);

test(
  "PWD-12 two programs that make a store at once make one",
  { skip },
  async () => {
    for (let i = 0; i < 10; i++) {
      const folder = newFolder();
      const make = (n) => async () => {
        let answer;
        await using("hooked", async ({ ask }) => {
          answer = await ask("create", folder, `password ${n}`, null, before);
        })();
        return answer;
      };
      const answers = await Promise.all([make(0)(), make(1)()]);
      const won = answers.findIndex(([r]) => r === "ok");
      assert.deepEqual(answers[1 - won], ["exists", none]);
      await using("hooked", async ({ ask }) =>
        assert.deepEqual(
          await ask("password", folder, `password ${won}`),
          answers[won],
        ),
      )();
    }
  },
);

test(
  "PWD-12 while another program holds the lock file, writing waits 5 seconds and reading not at all",
  { skip },
  using("hooked", async ({ ask }) => {
    const folder = store();
    const other = start();
    assert.equal((await other.raw("hold", folder))[0], 0);
    let from = Date.now();
    assert.equal((await ask("read", folder, key))[0], "ok");
    assert.ok(Date.now() - from < 2000);
    from = Date.now();
    assert.deepEqual(
      await ask("write", folder, key, version, after, null, chipB),
      ["busy"],
    );
    assert.ok(Date.now() - from >= 4900);
    assert.deepEqual(fs.readFileSync(file(folder)), template);
    // The lock ends with the program that held it.
    setTimeout(() => other.kill(), 300);
    assert.deepEqual(
      await ask("write", folder, key, version, after, null, chipB),
      ["ok"],
    );
  }),
);

test(
  "PWD-12 links in the place of the folder or its files are never followed",
  { skip },
  using("hooked", async ({ ask }) => {
    const target = store();
    const link = (folder, name, to) => {
      fs.rmSync(path.join(folder, name), { force: true });
      fs.symlinkSync(to, path.join(folder, name));
    };

    const a = store();
    link(a, "logins.isaac", file(target));
    assert.deepEqual(await ask("chip", a, chip.key), ["refused", none]);
    assert.equal((await ask("read", a, key))[0], "refused");
    assert.deepEqual(await ask("write", a, key, version, after, null, chipB), [
      "refused",
    ]);
    assert.equal((await ask("create", a, master, null, after))[0], "exists");
    assert.deepEqual(await ask("delete", a), ["ok"]); // only the link goes
    link(a, "logins.isaac", path.join(a, "nothing"));
    assert.equal((await ask("create", a, master, null, after))[0], "exists");

    const b = store();
    link(b, "logins.isaac.new", file(target));
    assert.deepEqual(await ask("write", b, key, version, after, null, chipB), [
      "ok",
    ]);
    assert.ok(fs.lstatSync(file(b)).isFile());

    const c = store();
    const planted = path.join(c, "planted");
    link(c, "logins.lock", planted);
    assert.deepEqual(await ask("write", c, key, version, after, null, chipB), [
      "refused",
    ]);
    assert.equal(fs.existsSync(planted), false);

    const d = newFolder();
    fs.symlinkSync(target, d);
    for (const [order, ...rest] of [
      ["read", key],
      ["write", key, version, after, null, chipB],
      ["create", master, null, after],
      ["delete"],
    ]) {
      assert.equal((await ask(order, d, ...rest))[0], "refused", order);
      assert.equal((await ask(order, d + "/", ...rest))[0], "bad_input", order);
    }

    // A second name for the file keeps the old file, and nothing is written into it.
    const e = store();
    fs.linkSync(file(e), path.join(e, "second name"));
    assert.deepEqual(await ask("write", e, key, version, after, null, chipB), [
      "ok",
    ]);
    assert.deepEqual(fs.readFileSync(path.join(e, "second name")), template);

    // Something that can't be removed stands where the new file goes.
    const f = store();
    fs.mkdirSync(file(f) + ".new");
    assert.deepEqual(await ask("write", f, key, version, after, null, chipB), [
      "failed",
    ]);
    assert.deepEqual(fs.readFileSync(file(f)), template);

    assert.deepEqual(fs.readFileSync(file(target)), template);
  }),
);

test(
  "PWD-12 writing takes the rights of everybody else away",
  { skip },
  using("hooked", async ({ ask }) => {
    const folder = store();
    fs.chmodSync(folder, 0o777);
    fs.chmodSync(file(folder), 0o666);
    assert.deepEqual(
      await ask("write", folder, key, version, after, null, chipB),
      ["ok"],
    );
    const mode = (name) => fs.statSync(name).mode & 0o7777;
    assert.deepEqual([mode(folder), mode(file(folder))], [0o700, 0o600]);
  }),
);
