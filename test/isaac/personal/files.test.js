// Nothing the user saved is lost, whatever happens to a file.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { start, final, texts } = require("./setup-parts");
const { settings } = require("../../../app/isaac/personal/choices");

const names = (folder) => fs.readdirSync(folder, { recursive: true });

test("a damaged or half-written file is replaced by its copy, and kept", async (t) => {
  const { personal, book, tell, folder, again } = start(t);
  await personal.set("theme", "ember");
  const { id } = await book();
  await tell("remember that the accountant is Priya");
  const files = [
    "settings.json",
    `playbooks/${id}/playbook.json`,
    "playbooks/general/memory.json",
  ];
  for (const file of files) {
    const path = join(folder, file);
    const whole = fs.readFileSync(path, "utf8");
    for (const broken of [whole.slice(0, whole.length / 2), "", "[1", "null"]) {
      fs.writeFileSync(path, broken);
      const { personal: next, saved } = again();
      assert.equal(next.get("theme"), "ember", file + broken);
      assert.equal(next.playbooks()[1].name, "Invoices", file + broken);
      assert.deepEqual(texts(next.playbooks()[0]), ["The accountant is Priya"]);
      const [problem] = saved.files.problems;
      assert.equal(problem.restored, true);
      assert.equal(fs.readFileSync(problem.kept, "utf8"), broken);
      assert.equal(fs.readFileSync(path, "utf8"), whole, "it is whole again");
    }
  }
});

test("without a good copy the damaged file stays, and the next change doesn't touch it", async (t) => {
  const { personal, folder, again } = start(t);
  await personal.set("theme", "ember");
  const path = join(folder, "settings.json");
  fs.writeFileSync(path, '{"theme":"led');
  fs.writeFileSync(path + ".copy", '{"theme":"led');
  const { personal: next, saved } = again();
  assert.equal(next.get("theme"), "graphite");
  assert.equal(saved.files.problems[0].restored, false);
  assert.deepEqual(await next.set("theme", "blue"), { ok: true });
  const { kept } = saved.files.problems[0];
  assert.equal(fs.readFileSync(kept, "utf8"), '{"theme":"led');
});

test("a playbook that can't be read leaves the others and its own facts alone", async (t) => {
  const { book, folder, again } = start(t);
  const { id } = await book();
  await book({ name: "Travel" });
  const path = join(folder, `playbooks/${id}/playbook.json`);
  for (const file of [path, path + ".copy"]) fs.writeFileSync(file, "{");
  const { personal } = again();
  assert.deepEqual(
    personal.playbooks().map((b) => b.name),
    ["General", "Travel"],
  );
  assert.ok(
    names(folder).some((f) => f.includes(id + "/playbook.json.damaged")),
  );
});

test("a full disk changes nothing and is said in plain words", async (t) => {
  const { personal, book, tell, folder } = start(t);
  await personal.set("theme", "ember");
  const { id } = await book();
  t.mock.method(fs, "writeFileSync", () => {
    throw Object.assign(Error("ENOSPC: no space left on device, " + folder), {
      code: "ENOSPC",
      syscall: "write",
    });
  });
  const answers = [
    await personal.set("theme", "graphite"),
    await personal.save({ ...personal.playbooks()[1], name: "Bills" }),
    await tell("remember that the accountant is Priya"),
  ];
  for (const { error } of answers) assert.match(error, /disk isn’t full/);
  assert.equal(personal.get("theme"), "ember");
  assert.equal(personal.playbooks().find((b) => b.id === id).name, "Invoices");
  assert.deepEqual(texts(personal.active()), []);
  t.mock.restoreAll();
  assert.ok(!names(folder).some((f) => f.includes(".new-")));
});

test(
  "the files are private",
  { skip: process.platform === "win32" },
  async (t) => {
    const { personal, tell, folder } = start(t);
    await personal.set("theme", "ember");
    await tell("remember that the accountant is Priya");
    for (const name of names(folder)) {
      const { mode } = fs.statSync(join(folder, name));
      assert.equal(mode & 0o077, 0, name);
    }
  },
);

test("an unknown setting or a wrong value is refused", async (t) => {
  const { personal } = start(t);
  const wrong = {
    models: [
      null,
      { fast: "haiku" },
      { fast: { connection: "a" } },
      { other: { connection: "a", model: "b" } },
      { fast: { connection: "a", model: "b", thinking: "very" } },
    ],
    whenPlanIsUp: [{ decide: { connection: "a", model: "b" } }, []],
    outside: ["yes", 1],
    monthlyLimit: [0, -1, "5", NaN, Infinity, 1e9, undefined],
    decisionModels: ["a", [1], ["a", "a"]],
    decisions: ["on", 1],
    hurry: [null, "yes"],
    picturesOfApps: [{ "com.example.app": "maybe" }, [], null],
    shortcuts: [
      ["a"],
      [{ action: "open" }],
      [{ action: "other", keys: "f5" }],
      [{ action: "playbook", keys: "f5" }],
      [{ action: "playbook", keys: "f5", playbookId: "../x" }],
      [{ action: "open", keys: "f5", playbookId: "p-12345678" }],
    ],
    macShortcuts: ["a", [""], [null], [{ action: "open", keys: "f5" }]],
    passwords: ["true", 1, null],
    size: ["tiny", null],
    language: ["english", ["en"], null],
    speechModel: ["qwen3-asr-0.6b", null],
    whenOpened: ["talk", true, null],
    micSharedWith: ["Zoom", [1]],
    theme: ["purple"],
    mode: ["bright"],
    quiet: [0],
    alwaysAllowed: [
      [{ kind: "pay", app: "a", name: "A" }],
      [{ kind: "delete", app: "a" }],
      [{ kind: "delete", app: "a", name: "A", everywhere: true }],
      null,
    ],
    asks: ["always", true, null],
    cursor: ["red", true, null],
    browser: ["safari", null],
    withoutWhisper: ["yes", 1],
    commands: ["on"],
    keepRequests: ["no"],
    isSetUp: [null],
  };
  assert.deepEqual(Object.keys(wrong).sort(), Object.keys(settings).sort());
  for (const [key, values] of Object.entries(wrong)) {
    const before = personal.get(key);
    for (const value of values)
      assert.ok((await personal.set(key, value)).error, `${key} ${value}`);
    assert.deepEqual(personal.get(key), before);
  }
  for (const key of ["mayAct", "constructor", "__proto__", "", undefined]) {
    assert.ok((await personal.set(key, true)).error, key);
    assert.throws(() => personal.get(key), /doesn’t know this setting/);
  }
});

test("a wrong value in the file counts as not set, and stays in the file", async (t) => {
  const { folder, again } = start(t);
  const path = join(folder, "settings.json");
  fs.writeFileSync(
    path,
    '{"monthlyLimit":"none","theme":"ember","heyIsaac":true,"newer":{"a":1}}',
  );
  const { personal } = again();
  assert.equal(personal.get("monthlyLimit"), null);
  await personal.set("quiet", true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path, "utf8")), {
    monthlyLimit: "none",
    theme: "ember",
    heyIsaac: true, // a setting that is gone
    newer: { a: 1 },
    quiet: true,
  });
});

test("a changed setting is told, saved, and can't be changed from outside", async (t) => {
  const { personal, again } = start(t);
  const told = [];
  personal.on("change", (key, value) => told.push([key, value]));
  const models = {
    fast: { connection: "google", model: "gemini-3.5-flash-lite" },
  };
  assert.deepEqual(await personal.set("models", models), { ok: true });
  assert.deepEqual(told, [["models", models]]);
  models.fast.model = "other";
  personal.get("models").fast.model = "other";
  told[0][1].fast.model = "other";
  assert.equal(personal.get("models").fast.model, "gemini-3.5-flash-lite");
  assert.deepEqual(again().personal.get("models"), personal.get("models"));
});

test("Eyes' answers go in and come back as Eyes expects them", async (t) => {
  const { personal } = start(t);
  const save = (id, answer) =>
    personal.set("picturesOfApps", {
      ...personal.get("picturesOfApps"),
      [id]: answer,
    });
  await save("com.example.game", "yes");
  await save("com.example.draw", "no");
  assert.deepEqual(personal.get("picturesOfApps"), {
    "com.example.game": "yes",
    "com.example.draw": "no",
  });
});

test("a late listener or a failing one doesn't stop a change", async (t) => {
  t.mock.method(console, "error", () => {});
  const { personal } = start(t);
  let told = 0;
  personal.on("change", () => {
    throw Error("broken");
  });
  const off = personal.on("change", () => told++);
  assert.deepEqual(await personal.set("theme", "blue"), { ok: true });
  off();
  await personal.set("theme", "graphite");
  assert.equal(told, 1);
  assert.equal(await personal.propose(final("Open the browser")), null);
});
