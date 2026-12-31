// Where recordings live: in the folder of their playbook, encrypted.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { cipher, start } = require("../personal/setup-parts");

const recording = (more) => ({
  id: "r-0000000a",
  playbookId: "general",
  name: "Invoice",
  purpose: "",
  inputs: [],
  steps: [
    {
      id: "1",
      label: "Press “Send”",
      app: "Books",
      window: "Invoices of Bo",
      action: "press",
      target: { role: "button", name: "Send" },
    },
  ],
  ...more,
});
const filesIn = (folder) =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));

test("SAF-9 a recording is there after a restart, and on the disk only encrypted", async (t) => {
  const { personal, book, again, folder } = start(t);
  const { id } = await book({ name: "Bills" });
  const mine = recording({ playbookId: id });
  assert.deepEqual(await personal.saveRecording(mine), { ok: true });
  const after = again().personal;
  assert.deepEqual(after.recordings(), [mine]);
  const bills = after.playbooks().find((b) => b.id === id);
  assert.deepEqual(bills.recordings, [mine.id]);
  for (const file of filesIn(folder))
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /Send|Bo|Invoice/);
  // Another change to the playbook leaves it alone.
  await after.save({ ...bills, instructions: "Goal: Pay", recordings: [] });
  assert.equal(again().personal.recordings().length, 1);
});

test("SAF-9 without the key store nothing is saved, and nothing is called damaged", async (t) => {
  const { personal, again, folder } = start(t);
  await personal.saveRecording(recording());
  const before = filesIn(folder);
  t.after(() => (cipher.isLocked = false));
  cipher.isLocked = true;
  const { personal: shut, saved } = again();
  assert.deepEqual(shut.recordings(), []);
  assert.equal(saved.library.isShut(), true);
  const { error } = await shut.saveRecording(recording({ id: "r-0000000b" }));
  assert.match(error, /key store/);
  assert.deepEqual(filesIn(folder), before);
  const { loss } = await shut.forget("everything"); // MEM-7
  assert.match(loss.lines.join(), /1 recording that can’t be read now/);
  assert.deepEqual(saved.files.problems, []);
  cipher.isLocked = false;
  assert.equal(again().personal.recordings().length, 1);
});

test("a damaged file costs only that recording, and is kept", async (t) => {
  const { personal, again, folder } = start(t);
  await personal.saveRecording(recording());
  await personal.saveRecording(recording({ id: "r-0000000b", name: "Other" }));
  for (const file of filesIn(folder).filter((f) => f.includes("0000000a")))
    fs.writeFileSync(file, "{broken");
  const { personal: next, saved } = again();
  assert.deepEqual(
    next.recordings().map((r) => r.name),
    ["Other"],
  );
  assert.equal(saved.files.problems.length, 1);
  assert.ok(filesIn(folder).some((f) => f.includes("damaged")));
});

test("REC-9 a name belongs to one recording or one playbook", async (t) => {
  const { personal, book } = start(t);
  await personal.saveRecording(recording());
  const second = { id: "r-0000000b", name: "invoice" };
  assert.ok((await personal.saveRecording(recording(second))).error);
  await book({ name: "Bills" });
  const third = { id: "r-0000000b", name: "Bills" };
  assert.ok((await personal.saveRecording(recording(third))).error);
  const same = { id: "new", name: "Invoice", instructions: "", facts: [] };
  const { error } = await personal.save({
    ...same,
    usesGeneral: true,
    recordings: [],
  });
  assert.match(error, /recording/);
});

test("MEM-7 deleting says first which recordings will be gone, and leaves nothing", async (t) => {
  const { personal, book, folder } = start(t);
  await personal.saveRecording(recording());
  const { loss } = await personal.removeRecording("r-0000000a");
  assert.deepEqual(loss.lines, ["1. Press “Send”"]);
  assert.equal(personal.recordings().length, 1);
  await personal.removeRecording("r-0000000a", loss.lossId);
  assert.deepEqual(personal.recordings(), []);
  assert.ok(!filesIn(folder).some((f) => f.includes("0000000a")));
  assert.ok((await personal.removeRecording("r-0000000a")).error);

  const { id } = await book({ name: "Bills" });
  await personal.saveRecording(recording({ playbookId: id }));
  const one = (await personal.remove(id)).loss;
  assert.ok(one.lines.includes("The recording “Invoice”"));
  await personal.remove(id, one.lossId);
  await personal.saveRecording(recording());
  const all = (await personal.forget("everything")).loss;
  assert.ok(all.lines.includes("The recording “Invoice”"));
  await personal.forget("everything", null, all.lossId);
  assert.deepEqual(personal.recordings(), []);
  assert.ok(!filesIn(folder).some((f) => f.includes("recordings")));
});

test("REC-9 one playbook has no two recordings whose names sound the same", async (t) => {
  const { personal, book } = start(t);
  const { id } = await book({ name: "Bills" });
  assert.deepEqual(await personal.saveRecording(recording()), { ok: true });
  for (const name of ["Invoice.", "“invoice”", "Invoice  "]) {
    const twin = recording({ id: "r-0000000b", name });
    assert.match((await personal.saveRecording(twin)).error, /this name/, name);
  }
  // With another playbook Isaac can ask which one is meant.
  const other = recording({
    id: "r-0000000b",
    name: "Invoice.",
    playbookId: id,
  });
  assert.deepEqual(await personal.saveRecording(other), { ok: true });
  assert.deepEqual(await personal.saveRecording(recording()), { ok: true });
});

const inFolder = (folder, playbookId) =>
  filesIn(join(folder, "playbooks", playbookId)).filter((f) =>
    f.includes("0000000a"),
  );

test("REC-9 a moved recording keeps what it is, and is only in its new place", async (t) => {
  const { personal, book, again, folder } = start(t);
  const { id } = await book({ name: "Bills" });
  await personal.saveRecording(recording());
  assert.deepEqual(await personal.moveRecording("r-0000000a", id), {
    ok: true,
  });
  for (const now of [personal, again().personal]) {
    assert.deepEqual(now.recordings(), [recording({ playbookId: id })]);
    const [everywhere, bills] = now.playbooks();
    assert.deepEqual(everywhere.recordings, []);
    assert.deepEqual(bills.recordings, ["r-0000000a"]);
  }
  assert.deepEqual(inFolder(folder, "general"), []);
  const { error } = await personal.moveRecording("r-0000000a", "p-00000000");
  assert.ok(error);
  assert.ok((await personal.moveRecording("r-0000000b", id)).error);
  // Two of one playbook can't sound the same.
  const twin = recording({ id: "r-0000000b", name: "Invoice." });
  assert.deepEqual(await personal.saveRecording(twin), { ok: true });
  assert.match(
    (await personal.moveRecording("r-0000000b", id)).error,
    /this name/,
  );
  assert.equal(again().personal.recordings().length, 2);
});

test("REC-9 a move that is cut off anywhere loses nothing", async (t) => {
  const { personal, book, again, folder } = start(t);
  const { id } = await book({ name: "Bills" });
  await personal.saveRecording(recording());
  // The new place can't be written.
  const to = join(folder, "playbooks", id, "recordings");
  fs.writeFileSync(to, "");
  assert.ok((await personal.moveRecording("r-0000000a", id)).error);
  assert.deepEqual(personal.recordings(), [recording()]);
  fs.rmSync(to);
  assert.deepEqual(again().personal.recordings(), [recording()]);

  // Isaac ended before the old one was deleted.
  const from = join(folder, "playbooks", "general", "recordings");
  const kept = join(folder, "kept");
  fs.cpSync(from, kept, { recursive: true });
  await personal.moveRecording("r-0000000a", id);
  fs.cpSync(kept, from, { recursive: true });
  const moved = [recording({ playbookId: id })];
  assert.equal(inFolder(folder, "general").length, 2);
  const { personal: next, saved } = again();
  assert.deepEqual(next.recordings(), moved);
  assert.deepEqual(saved.files.problems, []);
  assert.deepEqual(inFolder(folder, "general"), []);

  // One that couldn't be deleted doesn't come back after the new one is gone.
  fs.cpSync(kept, from, { recursive: true });
  const { loss } = await next.removeRecording("r-0000000a");
  await next.removeRecording("r-0000000a", loss.lossId);
  assert.deepEqual(again().personal.recordings(), []);
});

test("REC-9 a recording that an older Isaac saved is still there and can be moved", async (t) => {
  const { personal, book, again, folder } = start(t);
  const { id } = await book({ name: "Bills" });
  await personal.saveRecording(recording());
  for (const file of inFolder(folder, "general")) {
    const { sealed } = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ sealed }));
  }
  const { personal: next } = again();
  assert.deepEqual(next.recordings(), [recording()]);
  await next.moveRecording("r-0000000a", id);
  assert.deepEqual(again().personal.recordings(), [
    recording({ playbookId: id }),
  ]);
});
