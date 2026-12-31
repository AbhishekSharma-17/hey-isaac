const { test } = require("node:test");
const assert = require("node:assert/strict");
const { box, pressed, recorded } = require("./stage");
const { button: did, typed } = require("./events");
const { together } = require("./together");
const { button, until } = require("../tasks/setup");

const month = {
  id: "2",
  label: "Write “{i1}” into “Month”",
  app: "Books",
  window: "Invoices",
  target: { role: "text box", name: "Month" },
  action: "fill",
  inputId: "i1",
};
const [opening, create] = recorded([pressed("Create")]).steps;
/** “Invoice”: writes the month into a box and presses Create. */
const invoice = (more) => ({
  id: "r-0000000a",
  playbookId: "general",
  name: "Invoice",
  purpose: "Makes the monthly bill",
  inputs: [{ id: "i1", label: "Month" }],
  steps: [opening, month, { ...create, id: "3" }],
  ...more,
});
const plain = (more) =>
  invoice({ inputs: [], steps: [opening, create], ...more });
const screen = [box(1, "Month"), button(2, "Create")];
const isOver = (s) => () => /done|failed/.test(s.task()?.state);
const waits = (s) => () => s.task()?.reason === "answer";
const notice = (s) => s.w.states.at(-1).text;

test("REC-9 “run Invoice for March” fills the gap from the words, without any AI", async (t) => {
  const s = together(t, { controls: screen });
  await s.personal.saveRecording(invoice());
  await s.type("Please run Invoice for March.");
  await until(isOver(s));
  assert.deepEqual(s.pressed, ["Month: March", "Create"]);
  assert.equal(s.w.did[0].origin, "user");
  assert.deepEqual(s.asked, []);
  assert.ok(!s.brains.calls.some(([name]) => name === "decide"));
  await until(() => s.notes.includes("“Invoice” is done."));
  assert.equal(s.offers.length, 0);
});

test("REC-9 what is missing is asked for in one sentence before the first step", async (t) => {
  const s = together(t, { controls: [...screen, box(3, "Customer")] });
  const customer = {
    ...month,
    id: "2b",
    target: { role: "text box", name: "Customer" },
    inputId: "i2",
  };
  const two = invoice({
    inputs: [
      { id: "i1", label: "Month" },
      { id: "i2", label: "Customer" },
    ],
    steps: [opening, month, customer, { ...create, id: "3" }],
  });
  await s.personal.saveRecording(two);
  await s.recordings.run(two.id);
  await until(waits(s));
  assert.equal(
    notice(s),
    "“Invoice”: what should I use for “Month” and “Customer”?",
  );
  assert.deepEqual(s.w.did, []);
  await s.type("Customer Bo Ltd.");
  await until(() => /for “Month”\?/.test(notice(s)));
  await s.type("March");
  await until(isOver(s));
  assert.deepEqual(s.pressed, ["Month: March", "Customer: Bo Ltd", "Create"]);

  await s.recordings.run(two.id);
  await until(waits(s));
  await s.type("April, Ann");
  await until(isOver(s));
  assert.deepEqual(s.pressed.slice(3), [
    "Month: April",
    "Customer: Ann",
    "Create",
  ]);
  assert.deepEqual(s.asked, []);
});

test("REC-9 two that fit mean a question, and a name that only sounds alike asks the decision model", async (t) => {
  let answer = { failed: "none" };
  const s = together(t, { controls: screen, decide: () => answer });
  await s.personal.saveRecording(invoice({ name: "Invoice private" }));
  await s.personal.saveRecording(
    plain({ id: "r-0000000b", name: "Invoice work" }),
  );
  await s.type("run invoice");
  await until(waits(s));
  assert.equal(notice(s), "Which one: “Invoice private” or “Invoice work”?");
  await s.type("Invoice work");
  await until(isOver(s));
  assert.deepEqual(s.pressed, ["Create"]);

  answer = {
    answers: [{ name: "recording", value: "r-0000000b", confidence: 0.95 }],
    usage: {
      connection: "a",
      model: "b",
      role: "decide",
      newIn: 1,
      cacheRead: 0,
      cacheWrite: 0,
      out: 1,
    },
  };
  assert.ok(await s.recordings.ready("run the bills at work"));
  answer = { ...answer, answers: [{ ...answer.answers[0], confidence: 0.6 }] };
  assert.equal(await s.recordings.ready("run the bills at work"), null);
  // Without “run” no name counts, and other requests stay requests.
  for (const text of ["Invoice work", "open Invoice work", "do the dishes"])
    assert.equal(await s.recordings.ready(text), null, text);
});

test("REC-9 words that a recording can’t use are asked about, not dropped", async (t) => {
  const s = together(t, { controls: screen });
  await s.personal.saveRecording(plain());
  await s.type("run Invoice for March");
  await until(waits(s));
  assert.match(notice(s), /can’t use “for March”/);
  await s.type("yes");
  await until(isOver(s));
  assert.deepEqual(s.pressed, ["Create"]);
});

test("REC-9 small words at the end are no value, and a limit is asked about", async (t) => {
  const s = together(t, { controls: screen });
  await s.personal.saveRecording(invoice());
  for (const [words, month] of [
    ["run Invoice for 1,250 please", "1,250"],
    ["run Invoice for May again, thanks", "May"],
  ]) {
    const from = s.pressed.length;
    await s.type(words);
    await until(() => s.pressed.length === from + 2);
    assert.deepEqual(s.pressed.slice(from), [`Month: ${month}`, "Create"]);
    await until(isOver(s));
  }
  const from = s.pressed.length;
  await s.type("run Invoice now");
  await until(waits(s));
  assert.match(notice(s), /what should I use for “Month”/);
  await s.type("March but don’t send it");
  await until(() => /can’t use/.test(notice(s)));
  assert.equal(s.pressed.length, from);
  await s.type("stop");
  await s.type("run Invoice for March but don’t send it");
  await until(waits(s));
  assert.match(notice(s), /can’t use/);
  assert.equal(s.pressed.length, from);
});

test("REC-9 the same name in two playbooks means a question that names the playbooks", async (t) => {
  const s = together(t, { controls: screen });
  const { id } = await s.book({ name: "Bills" });
  const { id: work } = await s.book({ name: "Work" });
  await s.personal.saveRecording(plain({ name: "Invoice.", playbookId: work }));
  await s.personal.saveRecording(invoice({ id: "r-0000000b", playbookId: id }));
  await s.type("run Invoice for March");
  await until(waits(s));
  assert.match(notice(s), /more than one playbook/);
  assert.match(notice(s), /“Bills” or “Work”/);
  await s.type("the one in Bills");
  await until(isOver(s));
  assert.deepEqual(s.pressed, ["Month: March", "Create"]);
});

test("REC-9 of two with one name the open playbook’s goes first, then the one for everywhere", async (t) => {
  const s = together(t, { controls: screen });
  const { id } = await s.book({ name: "Bills" });
  await s.personal.saveRecording(plain({ name: "Invoice." }));
  await s.personal.saveRecording(invoice({ id: "r-0000000b", playbookId: id }));
  const replayed = async () => {
    await s.type("run Invoice");
    await until(() => s.task());
    const task = s.task();
    return s.w.tasks.trail(task.id).replay?.recording ?? task;
  };
  const place = async () => {
    const start = await s.recordings.ready("run Invoice for March");
    return start.playbookId;
  };
  assert.equal(await place(), "general");
  await s.personal.open(id);
  assert.equal(await place(), id);
  // A moved one is found where it is now.
  await s.personal.removeRecording(
    plain().id,
    (await s.personal.removeRecording(plain().id)).loss.lossId,
  );
  await s.recordings.move("r-0000000b", "general");
  assert.equal(await place(), "general");
  assert.equal(await replayed(), "r-0000000b");
});

test("REC-6 one that is open to be changed moves too, and Save leaves it there", async (t) => {
  const s = together(t, { controls: screen });
  const { id } = await s.book({ name: "Bills" });
  await s.personal.saveRecording(invoice());
  await s.recordings.edit(invoice().id);
  assert.deepEqual(await s.recordings.move(invoice().id, id), { ok: true });
  const { name, purpose, steps } = s.recordings.state().draft;
  assert.ok((await s.recordings.save({ name, purpose, steps })).ok);
  assert.deepEqual(
    s.personal.recordings().map((r) => r.playbookId),
    [id],
  );
});

test("REC-3 a key for a gap is refused before the first step, and no AI ever sees it", async (t) => {
  const key = "sk-" + "ant-0123456789abcdefghij";
  const s = together(t, { controls: screen });
  await s.personal.saveRecording(invoice());
  const isClean = () => {
    const seen = JSON.stringify([s.asked, s.brains.calls, s.w.notes]);
    assert.ok(!seen.includes(key));
    assert.ok(!JSON.stringify(s.w.tasks.list()).includes(key));
    assert.deepEqual(s.pressed, []);
  };
  await s.type(`run Invoice for ${key}`);
  assert.match(s.notes.at(-1), /look like a key/);
  assert.equal(s.w.tasks.list().length, 0);
  isClean();
  // The same as an answer.
  await s.recordings.run(invoice().id);
  await until(waits(s));
  await s.type(key);
  await until(isOver(s));
  assert.equal(s.task().state, "failed");
  isClean();
  // And from another program.
  await s.w.tasks.submit({
    text: `run Invoice for ${key}`,
    caller: "a script",
  });
  await until(isOver(s));
  assert.equal(s.task().state, "failed");
  isClean();
});

test("REC-9 a playbook with a longer name goes first", async (t) => {
  const s = together(t);
  await s.personal.saveRecording(plain());
  await s.book({ name: "Invoice archive" });
  assert.equal(await s.recordings.ready("run Invoice archive"), null);
  assert.ok(await s.recordings.ready("run Invoice"));
});

test("REC-7 a run from another program stays that program’s", async (t) => {
  const s = together(t, { controls: screen });
  await s.personal.saveRecording(invoice());
  await s.w.tasks.submit({ text: "run Invoice for May", caller: "a script" });
  await until(isOver(s));
  assert.equal(s.task().from, "tool");
  assert.deepEqual(s.pressed, ["Month: May", "Create"]);
  assert.ok(s.w.did.every((d) => d.origin === "tool"));
});

const renamed = {
  controls: [box(1, "Month"), button(2, "Make it")],
  think: ({ view, last }) =>
    /^press/.test(last)
      ? { text: "Done" }
      : {
          steps: [
            { action: "press", ref: view.controls[1].ref, effect: "none" },
          ],
        },
};

test("REC-6 after a renamed button Isaac shows old and new, and only a click updates the recording", async (t) => {
  for (const choice of ["ignore", "save"]) {
    const s = together(t, renamed);
    await s.personal.saveRecording(invoice());
    await s.type("run Invoice for March");
    await until(() => s.offers.length);
    assert.equal(s.asked.length, 2, "to do it, and to say that it is done");
    const [offer] = s.offers;
    assert.match(offer.text, /Update “Invoice”\?/);
    assert.match(offer.text, /Step 3: Press “Create” → Press “Make it”/);
    assert.deepEqual(s.personal.recordings(), [invoice()]);
    await offer.choose(choice);
    const [now] = s.personal.recordings();
    const name = choice === "save" ? "Make it" : "Create";
    assert.equal(now.steps[2].target.name, name);
    assert.deepEqual(now.steps[1], month, "the rest stays");
    if (choice === "ignore") continue;
    await s.type("run Invoice for April");
    await until(() => s.pressed.length === 4);
    assert.equal(s.asked.length, 2, "from now on without AI");
  }
});

test("REC-6 a changed text box keeps its gap, and a recording that changed meanwhile stays", async (t) => {
  const s = together(t, {
    controls: [box(1, "Period"), button(2, "Create")],
    think: ({ last }) =>
      /^fill/.test(last)
        ? { text: "Done" }
        : {
            steps: [{ action: "fill", ref: 1, text: "March", effect: "none" }],
          },
  });
  await s.personal.saveRecording(invoice());
  await s.type("run Invoice for March");
  await until(() => s.offers.length);
  await s.offers[0].choose("save");
  const [now] = s.personal.recordings();
  assert.equal(now.steps[1].target.name, "Period");
  assert.equal(now.steps[1].inputId, "i1");
  assert.doesNotMatch(JSON.stringify(now), /March/);
  await s.offers[0].choose("save");
  assert.match(s.notes.at(-1), /changed meanwhile/);
});

test("REC-6 an unexpected window that was only in the way changes nothing in the recording", async (t) => {
  const s = together(t, {
    controls: [button(1, "Later")],
    think: () => ({ steps: [{ action: "press", ref: 1, effect: "none" }] }),
    does: {
      Create: (x) => (x.controls = [button(1, "Created")]),
      Later: (x) =>
        Object.assign(x, {
          window: "Invoices",
          controls: [button(1, "Create")],
        }),
    },
  });
  s.screen.window = "Update";
  const checked = { ...create, expect: { there: "Created" } };
  await s.personal.saveRecording(plain({ steps: [opening, checked] }));
  await s.type("run Invoice");
  await until(() => s.notes.includes("“Invoice” is done."));
  assert.deepEqual(s.pressed, ["Later", "Create"]);
  assert.equal(s.offers.length, 0);
});

const work = (name = "Create") => ({
  controls: [box(1, "Month"), button(2, name)],
  think: ({ done }) =>
    [
      { steps: [{ action: "fill", ref: 1, text: "March", effect: "none" }] },
      { steps: [{ action: "press", ref: 2, effect: "none" }] },
      { text: "Done" },
    ][done.length],
});

test("REC-8 the steps of a task that Isaac finished can be saved and repeated in the same way", async (t) => {
  const s = together(t, { ...work(), watches: false }); // also on Linux
  await s.type("make the bill for March");
  await until(isOver(s));
  const { id } = s.task();
  assert.equal(s.recordings.keeps(id), true);
  assert.equal(s.recordings.state().draft, null, "nothing by itself");
  await s.recordings.keep(id);
  assert.equal(s.pages(), 1);
  const { draft } = s.recordings.state();
  assert.deepEqual(
    draft.steps.map((step) => step.label),
    ["Open Books", "Write “March” into “Month”", "Press “Create”"],
  );
  assert.deepEqual(s.personal.recordings(), []);
  const steps = draft.steps.map((step) => ({
    ...step,
    ...(step.text && { asks: true, asksFor: "Month" }),
  }));
  const saved = await s.recordings.save({ name: "Bill", purpose: "", steps });
  assert.equal(saved.ok, true);
  assert.equal(s.recordings.state().draft, null);
  const before = s.asked.length;
  await s.type("run Bill for April");
  await until(() => s.pressed.length === 4 && isOver(s)());
  assert.deepEqual(s.pressed.slice(2), ["Month: April", "Create"]);
  assert.equal(s.asked.length, before);
  assert.equal(s.recordings.keeps(s.task().id), false, "it is one already");
});

test("REC-8 not for a task with a doubt, one that went on after a stop, or one of another program", async (t) => {
  const doubtful = together(t, {
    ...work(),
    perform: () => ({ status: "unsure", message: "?" }),
  });
  await doubtful.type("make the bill");
  await until(() => /done|failed|paused/.test(doubtful.task()?.state));
  assert.equal(doubtful.recordings.keeps(doubtful.task().id), false);

  const tool = together(t, work());
  await tool.w.tasks.submit({ text: "make the bill", caller: "a script" });
  await until(isOver(tool));
  assert.equal(tool.task().state, "done");
  assert.equal(tool.recordings.keeps(tool.task().id), false);
  await assert.rejects(() => tool.recordings.keep(tool.task().id));
});

test("REC-4 the Deep model words the draft once the user asks for it, and can’t change what is pressed", async (t) => {
  const s = together(t, {
    write: () =>
      'Here: {"name":"Monthly bill","purpose":"Bills a customer.","steps":[{"id":"2","label":"Type the month “March” into “Month”","action":"press"},{"id":"3","label":"Press “Delete”"},{"id":"9","label":"Send it"}],"asks":[{"id":"2","label":"Month"}]}',
  });
  await s.recordings.start("general");
  s.does(typed("Month", "March"), did("Create"));
  await s.recordings.finish();
  assert.deepEqual(await s.recordings.writer(), {
    service: "OpenAI",
    model: "gpt-deep",
  });
  assert.ok(!s.brains.calls.some(([name]) => name === "write"));
  await s.recordings.suggest();
  const [, question] = s.brains.calls.find(([name]) => name === "write");
  assert.match(question.text, /Create/);
  assert.equal(question.picture, undefined);
  const { draft } = s.recordings.state();
  assert.equal(draft.name, "Monthly bill");
  assert.deepEqual(
    draft.steps.map((step) => step.label),
    ["Open Books", "Type the month “March” into “Month”", "Press “Create”"],
  );
  assert.equal(draft.steps[1].asks, true);
  assert.equal(draft.steps[1].action, "fill");
  assert.deepEqual(s.personal.recordings(), [], "only Save saves");
});

test("REC-4 the list goes only to the service the page names", async (t) => {
  let writer = { service: "OpenAI", model: "gpt-deep" };
  const s = together(t, { write: () => "{}", writer: () => writer });
  await s.recordings.start("general");
  s.does(did("Create"));
  await s.recordings.finish();
  await s.recordings.writer();
  writer = { service: "Anthropic", model: "claude" };
  const wrote = () => s.brains.calls.filter(([f]) => f === "write").length;
  await assert.rejects(() => s.recordings.suggest(), /to Anthropic \(claude\)/);
  assert.equal(wrote(), 0);
  await s.recordings.suggest();
  assert.equal(wrote(), 1);
});

test("REC-4 without an AI, or with an answer nobody can read, the plain list can still be saved", async (t) => {
  const s = together(t, { write: () => "Sorry." });
  await s.recordings.start("general");
  s.does(did("Create"));
  await s.recordings.finish();
  await assert.rejects(() => s.recordings.suggest(), /couldn’t be read/);
  const { draft } = s.recordings.state();
  const edits = { name: "", purpose: "", steps: draft.steps };
  assert.match((await s.recordings.save(edits)).error, /name/);
  assert.ok(s.recordings.state().draft, "it isn’t lost");
  assert.equal((await s.recordings.save({ ...edits, name: "Bill" })).ok, true);
  const [saved] = s.personal.recordings();
  assert.equal(saved.name, "Bill");

  await s.recordings.edit(saved.id);
  await assert.rejects(() => s.recordings.start("general"), /isn’t saved yet/);
  const again = s.recordings.state().draft;
  const left = { ...again, steps: again.steps.slice(1) };
  assert.equal((await s.recordings.save({ ...left, name: "Bills" })).ok, true);
  assert.deepEqual(
    s.personal.recordings().map((r) => [r.name, r.steps.length]),
    [["Bills", 1]],
  );
});

test("REC-6 what only closed a window isn’t the step itself: the AI goes on until it is done", async (t) => {
  const s = together(t, {
    controls: [button(1, "Later")],
    think: ({ view }) =>
      s.pressed.at(-1) === "Create"
        ? { text: "Done" }
        : {
            steps: [
              { action: "press", ref: view.controls[0].ref, effect: "none" },
            ],
          },
    does: {
      Later: (x) =>
        Object.assign(x, {
          window: "Invoices",
          controls: [button(1, "Create"), button(2, "Send")],
        }),
    },
  });
  s.screen.window = "Update";
  const [, send] = recorded([pressed("Send")]).steps;
  const steps = [opening, create, { ...send, id: "3" }];
  await s.personal.saveRecording(plain({ steps }));
  await s.type("run Invoice");
  await until(isOver(s));
  assert.equal(s.task().state, "done");
  assert.deepEqual(s.pressed, ["Later", "Create", "Send"]);
  assert.equal(s.offers.length, 0, "nothing in the recording has changed");
});

/** “Transfer” asks for these, writes each into its box and presses Create. */
const asking = (...labels) => ({
  ...recorded([
    ...labels.map((name) => ({ ...typed(name), text: undefined })),
    pressed("Create"),
  ]),
  name: "Transfer",
});
const boxes = (...labels) => ({
  controls: [...labels.map((l, i) => box(i + 1, l)), button(9, "Create")],
});

test("REC-3 REC-9 what the user types for a doubtful text is taken, so that no recording is stuck", async (t) => {
  for (const [label, text] of [
    ["Door code", "482911"],
    ["Security question", "Rover"],
    ["Note", "the pin is 4821"],
  ]) {
    const s = together(t, boxes(label));
    const one = recorded([typed(label, text), pressed("Create")]);
    assert.equal(one.inputs.length, 1, "it is asked for");
    await s.personal.saveRecording(one);
    await s.type("run Invoice");
    await until(waits(s));
    await s.type(text);
    await until(isOver(s));
    assert.deepEqual(s.pressed, [`${label}: ${text}`, "Create"]);
  }
});

test("REC-3 a key anywhere in the words for a recording is refused before a question, and stays nowhere", async (t) => {
  const key = "sk-" + "ant-0123456789abcdefghij";
  const s = together(t, boxes("Customer", "Room"));
  await s.personal.saveRecording(asking("Customer", "Room"));
  const isClean = () => {
    const seen = [s.asked, s.brains.calls, s.w.notes, s.w.tasks.list()];
    assert.ok(!JSON.stringify(seen).includes(key));
    assert.deepEqual(s.pressed, []);
  };
  for (const words of [`${key} and Bo`, `Bo but not ${key}`, `Room ${key}`]) {
    await s.type(`run Transfer for ${words}`);
    assert.match(s.notes.at(-1), /look like a key/);
    assert.equal(s.w.tasks.list().length, 0);
    isClean();
  }
  // Also in an answer that Isaac can’t take apart.
  await s.type("run Transfer");
  await until(waits(s));
  await s.type(`Bo, Ann and ${key}`);
  await until(isOver(s));
  assert.equal(s.task().state, "failed");
  isClean();
  // And while it isn’t clear which recording is meant.
  const { id } = await s.book({ name: "Bills" });
  const twin = { ...asking("Customer"), id: "r-0000000b", playbookId: id };
  await s.personal.saveRecording({ ...twin, name: "Transfer." });
  const before = s.w.tasks.list().length;
  await s.type(`run Transfer for ${key}`);
  assert.equal(s.w.tasks.list().length, before);
  isClean();
});

test("REC-9 “Smith and Sons” for two texts may be one name, so Isaac asks", async (t) => {
  const s = together(t, boxes("From", "To"));
  await s.personal.saveRecording(asking("From", "To"));
  const run = async (...answers) => {
    const from = s.pressed.length;
    await s.type("run Transfer");
    await until(waits(s));
    for (const answer of answers) {
      const last = notice(s);
      await s.type(answer);
      await until(() => isOver(s)() || notice(s) !== last);
    }
    await until(isOver(s));
    return s.pressed.slice(from, -1);
  };
  const two = ["From: Smith", "To: Sons"];
  assert.deepEqual(await run("Smith and Sons", "yes"), two);
  const question = "“Smith” for “From” and “Sons” for “To”";
  assert.ok(s.w.states.some(({ text }) => text?.includes(question)));
  const one = ["From: Smith and Sons", "To: Bo"];
  assert.deepEqual(await run("Smith and Sons", "Smith and Sons, Bo"), one);
  // Nothing to doubt: a comma, the names of the boxes, or a number.
  assert.deepEqual(await run("Smith and Sons, Bo"), one);
  assert.deepEqual(await run("from Smith and to Sons"), two);
  assert.deepEqual(await run("Smith and 250"), ["From: Smith", "To: 250"]);
});
