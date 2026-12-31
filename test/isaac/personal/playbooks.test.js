const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { start, task, final, texts } = require("./setup-parts");
const { draftFrom } = require("../../../app/isaac/personal/draft");
const { said } = require("../../../app/isaac/personal/said");

const everythingIn = (folder) =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => fs.readFileSync(join(f.parentPath, f.name), "utf8"))
    .join("\n");

test("MEM-1 General and any number of playbooks, each with everything it needs", async (t) => {
  const { personal, book, again } = start(t);
  assert.deepEqual(
    personal.playbooks().map((b) => [b.id, b.name]),
    [["general", "General"]],
  );
  const models = {
    deep: { connection: "anthropic", model: "claude-sonnet-5-6" },
  };
  const more = { models, apps: ["Mail", "Finder"] };
  const made = await book(more);
  for (let i = 0; i < 30; i++) await book({ name: "Job " + i });
  const list = again().personal.playbooks();
  assert.equal(list.length, 32);
  assert.deepEqual(
    list.find((b) => b.id === made.id),
    {
      id: made.id,
      name: "Invoices",
      instructions: "Goal: File the invoices",
      facts: [],
      usesGeneral: true,
      recordings: [],
      ...more,
    },
  );
});

test("MEM-1 a playbook that makes no sense isn't saved", async (t) => {
  const { personal, book } = start(t);
  const made = await book();
  const wrong = {
    "same name": { ...made, id: "new", name: " invoices" },
    "General’s name": { ...made, name: "general" },
    "long name": { ...made, name: "x".repeat(61) },
    "two lines": { ...made, name: "a\nb" },
    "long text": { ...made, instructions: "x".repeat(12_001) },
    "a key": { ...made, instructions: "Use sk-" + "ant-0123456789abcdef" },
    "wrong models": { ...made, models: { fast: "haiku" } },
    "deleted long ago": { ...made, id: "p-00000000" },
    "a path": { ...made, id: "../../x" },
  };
  for (const [why, given] of Object.entries(wrong))
    assert.ok((await personal.save(given)).error, why);
  const [general] = personal.playbooks();
  assert.ok((await personal.save({ ...general, apps: ["Mail"] })).error);
  await personal.save({ ...general, name: "Other", instructions: "Be brief." });
  assert.equal(personal.playbooks()[0].name, "General");
  assert.equal(personal.playbooks().length, 2);
});

test("MEM-2 instructions and facts are kept apart, and neither spoils the other", async (t) => {
  const { personal, book, tell, folder } = start(t);
  const made = await book();
  await personal.open(made.id);
  await tell("remember that the accountant is Priya");
  const at = (name) =>
    fs.readFileSync(join(folder, "playbooks", made.id, name), "utf8");
  assert.doesNotMatch(at("playbook.json"), /Priya/);
  assert.doesNotMatch(at("memory.json"), /File the invoices/);
  await personal.save({ ...made, instructions: "Goal: New" });
  assert.deepEqual(texts(personal.active()), ["The accountant is Priya"]);
  const { stable, perRequest } = await personal.context("deep", made.id, {
    request: "Go",
  });
  assert.doesNotMatch(stable, /Priya/);
  assert.doesNotMatch(perRequest, /Goal/);
});

test("MEM-4 after “open” Isaac stays in the playbook", async (t) => {
  const { personal, book, set, again } = start(t);
  const { id } = await book();
  assert.equal((await personal.open(id)).id, id);
  for (const state of ["running", "done"])
    set([task({ playbookId: id, state })]);
  assert.equal(personal.active().id, id);
  await personal.open("general");
  assert.equal(personal.active().id, "general");
  await personal.open(id);
  assert.equal(again().personal.active().id, "general", "after a start");
  await assert.rejects(personal.open("p-00000000"), /isn’t there any more/);
  assert.equal(personal.active().id, id);
});

test("MEM-4 after “run” Isaac returns to General when the task is over", async (t) => {
  for (const state of ["done", "failed", "stopped"]) {
    let id;
    const { personal, tasks, set, book } = start(t);
    id = (await book()).id;
    const answer = await personal.run(id, "run Invoices for March");
    assert.deepEqual(answer, { ok: true, taskId: "t1" });
    const sent = tasks.calls.find(([f]) => f === "start");
    assert.deepEqual(sent, ["start", "run Invoices for March", id]);
    assert.equal(personal.active().id, id);
    set([task({ playbookId: id, state: "paused" })]);
    assert.equal(personal.active().id, id, "a pause isn't the end");
    set([task({ playbookId: id, state })]);
    assert.equal(personal.active().id, "general", state);
  }
});

test("MEM-4 a run that doesn't start leaves nothing behind", async (t) => {
  t.mock.method(console, "error", () => {});
  const { personal, book, tasks, tell } = start(t);
  const { id } = await book();
  tasks.next("start", { fails: "broken" });
  assert.match((await personal.run(id)).error, /didn’t start/);
  assert.equal(personal.active().id, "general");
  const empty = await book({ name: "Empty", instructions: " " });
  assert.match((await personal.run(empty.id)).error, /Write down first/);
  await tell("remember that tea is at four");
  assert.deepEqual(texts(personal.playbooks()[0]), ["Tea is at four"]);
});

test("MEM-4 a playbook runs beside another task, as a task of its own", async (t) => {
  const { personal, book, set, tasks } = start(t, {
    begin: (request, playbookId) => task({ id: "t2", request, playbookId }),
  });
  const { id } = await book();
  set([task({ state: "paused" })]);
  assert.deepEqual(await personal.run(id), { ok: true, taskId: "t2" });
  assert.ok(!tasks.calls.some(([f]) => f === "offer"));
  assert.equal(personal.active().id, id);
});

test("MEM-4 what the user opens during a run counts more than the way back", async (t) => {
  const { personal, set, book } = start(t);
  const { id } = await book();
  const other = await book({ name: "Travel" });
  await personal.run(id);
  await personal.open(other.id);
  set([task({ playbookId: id, state: "done" })]);
  assert.equal(personal.active().id, other.id);
});

test("MEM-4 the words for opening and running a playbook are understood", async (t) => {
  const { personal, book } = start(t);
  const { id } = await book({ name: "Friday invoices" });
  const short = await book({ name: "Friday" });
  const list = personal.playbooks();
  const cases = {
    "Open Friday invoices.": { what: "open", id },
    "Isaac, please open the playbook “Friday Invoices”": { what: "open", id },
    "open my session Friday": { what: "open", id: short.id },
    "Run Friday invoices for March": { what: "run", id },
    "run Friday": { what: "run", id: short.id },
    "back to General": { what: "open", id: "general" },
    "run general": { what: "open", id: "general" },
    "leave this playbook": { what: "open", id: "general" },
  };
  for (const [text, meant] of Object.entries(cases))
    assert.deepEqual(said(text, list), meant, text);
  for (const text of [
    "open Friday invoices and send them",
    "open the browser",
    "running Friday",
    "what is Friday",
  ])
    assert.equal(said(text, list), null, text);
});

test("MEM-7 nothing is deleted before the user has seen exactly what goes", async (t) => {
  const { personal, book, tell, folder } = start(t);
  await tell("remember that the accountant is Priya");
  await tell("remember that tea is at four");
  const { id } = await book({ instructions: "Goal: Bills" });
  await personal.open(id);
  await tell("remember that bills arrive by mail");

  // One fact
  const [priya] = personal.playbooks()[0].facts;
  const fact = await personal.forget("general", priya.id);
  assert.deepEqual(fact.loss.lines, ["The accountant is Priya"]);
  assert.equal(personal.playbooks()[0].facts.length, 2, "only asked");
  assert.deepEqual(
    await personal.forget("general", priya.id, fact.loss.lossId),
    { ok: true },
  );
  assert.deepEqual(texts(personal.playbooks()[0]), ["Tea is at four"]);
  assert.doesNotMatch(everythingIn(folder), /Priya/);

  // The memory of one playbook
  const memory = await personal.forget(id);
  assert.deepEqual(memory.loss.lines, ["Bills arrive by mail"]);
  assert.match(memory.loss.keeps[0], /instructions and General memory/);
  await personal.forget(id, undefined, memory.loss.lossId);
  assert.deepEqual(texts(personal.active()), []);
  assert.equal(personal.active().instructions, "Goal: Bills");
  assert.deepEqual(texts(personal.playbooks()[0]), ["Tea is at four"]);

  // General memory
  const general = await personal.forget("general");
  assert.deepEqual(general.loss.lines, ["Tea is at four"]);
  await personal.forget("general", null, general.loss.lossId);
  assert.deepEqual(texts(personal.playbooks()[0]), []);
  assert.equal(personal.playbooks().length, 2);

  // A playbook, which was open
  const gone = await personal.remove(id);
  assert.deepEqual(gone.loss.lines, ["Its instructions"]);
  await personal.remove(id, gone.loss.lossId);
  assert.equal(personal.active().id, "general");
  assert.doesNotMatch(everythingIn(folder), /Bills|bills/);
  assert.ok((await personal.remove("general")).error);
});

test("MEM-7 erasing everything lists it first and leaves nothing on the disk", async (t) => {
  const { personal, book, tell, set, folder, again } = start(t);
  await personal.set("theme", "ember");
  await tell("remember that the accountant is Priya");
  const [first] = personal.playbooks();
  await personal.save({ ...first, instructions: "Be brief." });
  const { id } = await book({ instructions: "Goal: Bills" });
  await personal.open(id);
  await tell("remember that bills arrive by mail");
  for (const state of ["running", "done"])
    set([task({ playbookId: id, state })]);
  await new Promise(setImmediate);
  const { loss } = await personal.forget("everything");
  assert.deepEqual(loss.lines, [
    "The playbook “Invoices” with its instructions, 1 fact and 1 run",
    "Your instructions for everything",
    "Fact: The accountant is Priya",
  ]);
  assert.ok(loss.notes.some((n) => /already received/.test(n)));
  await personal.forget("everything", undefined, loss.lossId);
  assert.doesNotMatch(everythingIn(folder), /Priya|Bills|bills|brief/);
  for (const one of [personal, again().personal]) {
    assert.equal(one.playbooks().length, 1);
    assert.deepEqual(one.active().facts, []);
    assert.equal(one.active().instructions, "");
    assert.equal(one.get("theme"), "ember");
  }
});

test("MEM-7 more than the user has read is never deleted", async (t) => {
  const { personal, tell } = start(t);
  await tell("remember that tea is at four");
  const { loss } = await personal.forget("general");
  await tell("remember that lunch is at one");
  const second = await personal.forget("general", null, loss.lossId);
  assert.deepEqual(second.loss.lines, ["Tea is at four", "Lunch is at one"]);
  assert.equal(personal.active().facts.length, 2);
  // A number for one thing doesn't fit another.
  assert.ok((await personal.forget("everything", null, loss.lossId)).loss);
  assert.ok((await personal.forget("p-00000000")).error);
  assert.ok((await personal.forget("general", "nothing")).error);
});

test("MEM-7 a playbook that a task still uses can't be deleted", async (t) => {
  const { personal, book, set } = start(t);
  const { id } = await book({ apps: ["Mail"] });
  set([task({ playbookId: id, state: "paused" })]);
  assert.match((await personal.remove(id)).error, /Stop the task/);
  assert.match((await personal.forget("everything")).error, /Stop the task/);
  set([task({ playbookId: id, state: "stopped" })]);
  assert.ok((await personal.remove(id)).loss);
});

test("MEM-8 long instructions go to Deep only", async (t) => {
  const { personal, book } = start(t);
  const short = "Goal: Short job";
  const long = [
    "Goal: Long job",
    "Steps:",
    ...Array.from({ length: 60 }, (_, i) => `${i + 1}. Look at invoice ${i}`),
    "Rules: Never reply to a supplier.",
    "Important: never send mail without asking.",
    "Never write to:",
    "- the bank",
    "- Skip what is in Filed.",
    "Done when: No invoice is left.",
  ].join("\n");
  const made = await book({ instructions: short });
  const ask = async (role) =>
    (await personal.context(role, made.id, { request: "Go" })).stable;
  for (const role of ["fast", "deep"])
    assert.match(await ask(role), /Short job/);
  await personal.save({ ...made, instructions: long });
  const deep = await ask("deep");
  assert.ok(deep.includes(long));
  const fast = await ask("fast");
  assert.doesNotMatch(fast, /Look at invoice|Done when/);
  assert.match(
    fast,
    /Never reply to a supplier\.\nImportant: never send mail without asking\.\nNever write to:\n- the bank\n- Skip what is in Filed/,
  );
  assert.match(fast, /Hand over/);
  // The same for what counts everywhere, and for rules that are long themselves.
  const [general] = personal.playbooks();
  const rules = "Rules:\n" + "- Be careful with this one\n".repeat(200);
  await personal.save({ ...general, instructions: rules });
  assert.ok((await ask("fast")).length < 2500);
  assert.ok((await ask("deep")).includes(rules.trim()));
});

test("MEM-9 the history holds date, length, result and cost, but no words", async (t) => {
  const { personal, book, set, pass, now, saved, folder } = start(t);
  const { id } = await book();
  const at = now();
  const one = { playbookId: id, request: "Pay the plumber" };
  set([task({ ...one, state: "queued" })]);
  set([task({ ...one, state: "running" })]);
  pass(90_000);
  set([task({ ...one, state: "done" })]);
  set([task({ ...one, state: "done" }), task({ id: "t2", state: "stopped" })]);
  await new Promise(setImmediate);
  assert.deepEqual(saved.library.runs(id), [
    { at, seconds: 90, result: "done", usd: 0.02, unknown: 0, planCalls: 0 },
  ]);
  assert.deepEqual(saved.library.runs("general"), [], "it never began");
  assert.doesNotMatch(everythingIn(folder), /plumber/);

  await personal.set("keepRequests", true);
  const corrected = { ...one, id: "t3", corrections: ["and the gardener"] };
  for (const state of ["running", "failed"])
    set([task({ ...corrected, state })]);
  await new Promise(setImmediate);
  const words = () => saved.library.runs(id).map((r) => r.request);
  assert.deepEqual(words(), [undefined, "Pay the plumber\nand the gardener"]);
  await personal.set("keepRequests", false);
  assert.deepEqual(words(), [undefined, undefined]);
  assert.doesNotMatch(everythingIn(folder), /plumber/);
});

test("MEM-9 the history knows which recording it was, for “last run”", async (t) => {
  const { tasks, set, saved, again } = start(t);
  tasks.next("trail", { answer: { replay: { recording: "r-0000000a" } } });
  for (const state of ["running", "done"]) set([task({ state })]);
  await new Promise(setImmediate);
  for (const { library } of [saved, again().saved])
    assert.equal(library.runs("general")[0].recording, "r-0000000a");
});

test("MEM-9 words are kept 30 days at most, and an unknown price is never $0", async (t) => {
  const { personal, set, pass, saved, again } = start(t, {
    cost: () => {
      throw Error("offline");
    },
  });
  await personal.set("keepRequests", true);
  for (const id of ["a", "b"]) {
    for (const state of ["running", "done"]) set([task({ id, state })]);
    await new Promise(setImmediate);
    pass(16 * 86_400_000);
  }
  const [old, young] = saved.library.runs("general");
  assert.equal(old.request, undefined);
  assert.equal(young.request, "Run the playbook");
  assert.equal(young.unknown, 1);
  // Also if nothing runs any more, and on the disk at the next start.
  pass(16 * 86_400_000);
  assert.equal(saved.library.runs("general")[1].request, undefined);
  assert.equal(again().saved.library.runs("general")[1].request, undefined);
});

const step = (label, status = "done") => ({
  id: label,
  label,
  needs: [],
  status,
  irreversible: false,
});

test("ASK-8 a finished list is offered as a playbook, and saved only by Save", async (t) => {
  const { personal, set, folder } = start(t);
  const offers = [];
  personal.on("change", (key, value) => key === "draft" && offers.push(value));
  const list = task({
    request: "File the invoices. Use the Finance folder.",
    corrections: ["not the ones from Acme"],
    steps: [step("Open Mail"), step("Save each\nPDF"), step("Wait", "skipped")],
  });
  set([list]);
  assert.deepEqual(offers, []);
  set([{ ...list, state: "done" }]);
  set([{ ...list, state: "done" }]);
  assert.equal(offers.length, 1, "once");
  const [draft] = offers;
  assert.equal(draft.name, "File the invoices");
  assert.equal(
    draft.instructions,
    "Goal: File the invoices. Use the Finance folder.\nSteps:\n1. Open Mail\n2. Save each PDF\nRules:\n- not the ones from Acme",
  );
  assert.equal(personal.playbooks().length, 1);
  assert.doesNotMatch(everythingIn(folder), /Finance/);
  assert.equal((await personal.save(draft)).ok, true);
  assert.equal(personal.playbooks()[1].name, "File the invoices");
});

test("ASK-8 every offered name can be saved", () => {
  const steps = [step("One"), step("Two")];
  for (const request of ["x".repeat(100), "word ".repeat(40), "?", " a\nb"]) {
    const { name } = draftFrom(task({ request, state: "done", steps }));
    assert.ok(name.length > 0 && name.length <= 60, name);
  }
});

test("ASK-8 only the user's own finished lists are offered", (t) => {
  const { personal, set } = start(t);
  let offers = 0;
  personal.on("change", (key) => key === "draft" && offers++);
  const steps = [step("One"), step("Two")];
  set([
    task({ id: "1", state: "failed", steps }),
    task({ id: "2", state: "stopped", steps }),
    task({ id: "3", state: "done", steps: steps.slice(1) }),
    task({ id: "4", state: "done", steps, from: "tool", caller: "x" }),
    task({ id: "5", state: "done", steps, playbookId: "p-12345678" }),
  ]);
  assert.equal(offers, 0);
});

test("only the words of the user open the way to a fact", async (t) => {
  const { personal } = start(t);
  await assert.rejects(personal.propose({ text: "remember that x is y" }));
  assert.equal(await personal.propose(final("Remember to call Mum")), null);
});
