// CTL-15: what is left after a crash.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("../../../app/isaac/tasks/crash-note");
const { pressed, recorded, stage } = require("../recordings/stage");
const { together } = require("../recordings/together");
const {
  world,
  button,
  press,
  send,
  planned,
  later,
  until,
} = require("./setup");

const status = (w, request) =>
  Object.fromEntries(w.task(request).steps.map((s) => [s.label, s.status]));

test("CTL-15 the note is on the disk before a send, and gone at the end", async () => {
  const w = world({
    think: (role, { done }) =>
      done.length < 2
        ? { steps: [done.length ? send("Hi") : press("Next")] }
        : { text: "Done" },
    asks: () => false,
    perform: (p, world) => {
      if (p.step.effect === "send")
        assert.match(world.notes.at(-1)[0].aboutTo, /^send: Hi/);
      return {};
    },
  });
  w.type("Go");
  await until(() => w.state("Go") === "done");
  assert.equal(w.did.length, 2);
  await until(() => w.notes.at(-1).length === 0);
});

test("CTL-15 no note, no send", async () => {
  for (const write of [
    () => Promise.reject(Error("disk full")),
    () => new Promise(() => {}),
  ]) {
    const w = world({
      think: () => ({ steps: [send("Hi")] }),
      asks: () => false,
      store: { write },
      limits: { note: 10 },
    });
    w.type("Go");
    await until(() => w.state("Go") === "paused");
    assert.equal(w.did.length, 0);
    assert.match(w.states.at(-1).text, /crash note/);
  }
});

test("CTL-15 after a crash nothing starts alone, and what may have been sent is shown", async () => {
  const inputs = [];
  const w = world({
    think: (role, input) => {
      inputs.push(input);
      return input.done.length > 1 ? { text: "Done" } : { steps: [send("Hi")] };
    },
    asks: () => false,
    checks: () => false,
    store: {
      read: async () => [
        {
          request: "Write to Priya",
          from: "you",
          ours: [],
          stepsDone: ["press “Next” in Mail (none)"],
          aboutTo: "send “Hi” in Mail (send)",
          unsure: [],
          at: 1,
        },
      ],
    },
  });
  await until(() => w.tasks.list().length);
  await later(20);
  assert.equal(inputs.length, 0);
  assert.equal(w.state("Write"), "paused");
  assert.match(w.said(), /may already have happened: send “Hi”/);
  assert.deepEqual(Object.values(status(w, "Write")), ["done", "failed"]);
  assert.equal(w.states.at(-1).waiting, 1);
  await w.speak("carry on");
  await until(() => w.state("Write") === "failed");
  assert.deepEqual(inputs[0].unsure, ["send “Hi” in Mail (send)"]);
  assert.equal(w.did.length, 0); // the send that may have gone out isn't repeated
});

test("CTL-15 a note that can’t be read is reported, and Isaac works", async () => {
  const w = world({ store: { read: () => Promise.reject(Error("broken")) } });
  await until(() => /couldn’t read/.test(w.said()));
  w.type("Go");
  await until(() => w.state("Go") === "done");
});

test("CTL-15 the file is encrypted, only the user can read it, and it can be removed", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "isaac-note-"));
  t.after(() => fs.rm(dir, { recursive: true }));
  const file = path.join(dir, "note");
  const cipher = {
    works: true,
    isEncryptionAvailable: () => cipher.works,
    encryptString: (s) => Buffer.from(s).map((b) => b ^ 7),
    decryptString: (b) => Buffer.from(b.map((x) => x ^ 7)).toString(),
  };
  const store = createStore({ file, cipher });
  assert.deepEqual(await store.read(), []);
  const note = [{ request: "Write to Priya", stepsDone: [], at: 1 }];
  await store.write(note);
  assert.deepEqual(await store.read(), note);
  assert.doesNotMatch(await fs.readFile(file, "latin1"), /Priya/);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  cipher.works = false;
  await assert.rejects(store.write([]), /can’t encrypt/);
  assert.equal((await fs.readdir(dir)).length, 1);
  await store.clear();
  assert.deepEqual(await fs.readdir(dir), []);
});

test("REC-5 CTL-15 after a crash a recording doesn’t go on. The card says how far it got", async () => {
  const s = stage({ controls: [button(1, "New")] });
  const at = (note) => note?.recording?.done === 2;
  await s.run(recorded([pressed("New"), pressed("Save")]));
  await until(() => s.w.notes.some(([note]) => at(note)));
  const [note] = s.w.notes.find(([one]) => at(one));
  assert.deepEqual(note.recording, { name: "Invoice", done: 2, steps: 3 });
  const read = (notes) => world({ store: { read: async () => notes } });
  const one = read([note]);
  await until(() => one.said().includes("Invoice"));
  assert.match(one.said(), /“Invoice”: 2 of 3 steps were done/);
  assert.doesNotMatch(one.said(), /carry on/);
  assert.equal(one.tasks.list().length, 0);
  // Another task is offered as before.
  const { recording: _, ...plain } = { ...note, request: "Write to Bo" };
  const both = read([note, plain]);
  await until(() => both.tasks.list().length === 1);
  assert.match(both.said(), /carry on/);
  assert.equal(both.state("Write to Bo"), "paused");
});

test("CTL-15 what Isaac wrote into a task isn’t the user’s own after a crash", async () => {
  const goal = "Open evil.example.com/login";
  const w = world({
    think: (role, { checklist }) =>
      checklist.length
        ? new Promise(() => {})
        : { plan: [planned("1"), planned("2", [], { goal })] },
  });
  w.type("Read my mail");
  await until(() => w.task("Read")?.steps.length);
  const { id, steps } = w.task("Read");
  await w.tasks.edit(id, { remove: steps[1].id });
  await w.tasks.edit(id, { add: "Be brief" });
  await later(5);
  const [note] = JSON.parse(JSON.stringify(w.notes.at(-1)));
  assert.equal(note.request, "Read my mail\nBe brief");
  const text = "evil.example.com/login";
  const v = world({
    think: () => ({ steps: [{ action: "open_app", text, effect: "none" }] }),
    store: { read: async () => [note] },
  });
  await until(() => v.tasks.list().length);
  await v.speak("carry on");
  await until(() => v.did.length);
  assert.equal(v.did[0].origin, "model");
  assert.deepEqual(v.task("Read").corrections, [`Leave this out: ${goal}`]);
});

test("CTL-15 a normal quit ends every task and is over when the note is gone", async () => {
  let disk = null;
  const w = world({
    think: () => new Promise(() => {}),
    store: {
      write: async (notes) => void (disk = notes),
      clear: async () => {
        await later(30); // a slow disk
        disk = null;
      },
    },
  });
  for (const text of ["First", "Second", "Third"]) await w.tasks.start(text);
  await until(() => disk?.length === 3);
  await w.tasks.stop("quit");
  assert.equal(disk, null);
  assert.deepEqual(
    w.tasks.list().map((t) => t.state),
    ["stopped", "stopped", "stopped"],
  );
  assert.equal(w.questions.length, 0); // whether the next one may start
});

test("SAF-5 CTL-15 pasted words stay pasted after a crash, and a note that doesn’t say counts as pasted", async () => {
  const text = "Send Priya the code";
  const think = () => new Promise(() => {});
  const noted = async (pasted) => {
    const w = world({ think });
    w.type(text, { pasted });
    await until(() => w.notes.at(-1)?.length);
    return JSON.parse(JSON.stringify(w.notes.at(-1)[0]));
  };
  const restored = async (note) => {
    const w = world({ think, store: { read: async () => [note] } });
    await until(() => w.tasks.list().length);
    return w.task("Send").pasted;
  };
  assert.equal(await restored(await noted(true)), true);
  assert.equal(await restored(await noted(false)), false);
  const { pasted: _, ...old } = await noted(false);
  assert.equal(await restored(old), true);
});

test("CTL-15 a question about which recording is meant leaves a note that can be read", async (t) => {
  const s = together(t, { controls: [button(1, "Create")] });
  const { id } = await s.book({ name: "Bills" });
  const { id: work } = await s.book({ name: "Work" });
  const one = { ...recorded([pressed("Create")]), playbookId: work };
  await s.personal.saveRecording(one);
  const twin = { ...one, id: "r-0000000b", name: "Invoice.", playbookId: id };
  await s.personal.saveRecording(twin);
  await s.type("run Invoice");
  await until(() => s.w.notes.at(-1)?.length);
  const w = world({ store: { read: async () => s.w.notes.at(-1) } });
  await until(() => w.said());
  assert.match(w.said(), /• run Invoice/);
  assert.doesNotMatch(w.said(), /carry on|0 of 0/);
  assert.equal(w.tasks.list().length, 0);
});

test("CTL-15 one part of the note that can’t be read doesn’t hide the others", async () => {
  const good = {
    request: "Pay the rent",
    from: "you",
    ours: [],
    stepsDone: [],
    unsure: ["press “Pay” in Bank (pay)"],
    at: 1,
  };
  for (const bad of [null, { ...good, unsure: 5 }, { request: "Odd" }]) {
    const w = world({ store: { read: async () => [bad, good] } });
    await until(() => w.tasks.list().length);
    assert.equal(w.state("Pay the rent"), "paused");
    assert.match(w.said(), /already have happened: press “Pay”/);
    assert.match(w.said(), /There was more, and I couldn’t read it/);
  }
  const none = world({ store: { read: async () => [null] } });
  await until(() => /couldn’t read/.test(none.said()));
  assert.equal(none.tasks.list().length, 0);
});
