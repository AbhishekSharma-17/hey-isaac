const assert = require("node:assert/strict");
const test = require("node:test");
const { createOutside } = require("../../../app/isaac/outside");
const { part } = require("../../../app/isaac/parts");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");

const signed = {
  app: "Demo Editor",
  path: "/Applications/Editor.app",
  signedBy: "TEAM1",
  pid: 50,
  parents: [{ pid: 1, path: "/sbin/launchd" }],
  runner: false,
};
const script = {
  app: "node",
  path: "/usr/bin/node",
  signedBy: "TEAM2",
  pid: 60,
  parents: [
    { pid: 40, path: "/bin/zsh" },
    { pid: 1, path: "/sbin/launchd" },
  ],
  runner: true,
};

function setup({
  answers = [],
  settings = { outside: true },
  owns,
  ...more
} = {}) {
  let all = [];
  const tasks = pretend("tasks", {
    list: () => all,
    submit: ({ text, caller }) => {
      const task = {
        ...{ id: "t" + (all.length + 1), epoch: 1, request: text, caller },
        ...{ corrections: [], state: "queued", lock: "none", needs: [] },
        ...{ results: [], from: "tool", steps: [] },
      };
      all = [...all, task];
      return task;
    },
    stop: (by, id) => change(id, { state: "stopped" }),
  });
  const change = (id, patch) => {
    all = all.map((t) => (t.id === id ? { ...t, ...patch } : t));
    tasks.tell("change", all);
  };
  const gate = pretend("gate", {
    ask: async () => {
      const [answer, lasts] = [(await answers.shift()) ?? "yes"].flat();
      return {
        askId: "a",
        answer,
        lasts,
        by: "click",
        startedAt: 0,
        endedAt: 1,
      };
    },
  });
  const mac = computer(more);
  const machine = {
    ...mac,
    supports: (name) => name === "program.owns" || mac.supports(name),
    program: { ...mac.program, owns: owns ?? (async () => ({ ours: false })) },
  };
  const started = new Set();
  const personal = pretend("personal", { get: (key) => settings[key] });
  const outside = part(
    "outside",
    createOutside({
      computer: machine,
      tasks,
      gate,
      personal,
      started,
      waitMs: 60,
    }),
  );
  const asked = () => gate.calls.filter(([f]) => f === "ask").map(([, q]) => q);
  return {
    asked,
    change,
    gate,
    machine,
    mac,
    outside,
    settings,
    started,
    tasks,
  };
}
const submitted = ({ tasks }) => tasks.calls.filter(([f]) => f === "submit");

test("OUT-8 is off until it is turned on, and refuses while the Mac is locked", async () => {
  const off = setup({ settings: {} });
  assert.deepEqual(await off.outside.do({ text: "x", caller: signed }), {
    state: "refused",
  });
  const locked = setup({ locked: true });
  assert.equal(
    (await locked.outside.do({ text: "x", caller: signed })).state,
    "refused",
  );
  const unknown = setup();
  unknown.mac.next("lockState", { answer: {} });
  assert.equal(
    (await unknown.outside.do({ text: "x", caller: signed })).state,
    "refused",
  );
  for (const s of [off, locked, unknown])
    assert.deepEqual([s.asked().length, submitted(s).length], [0, 0]);
});

test("OUT-8 the first request of each program asks: once, for today, or no", async () => {
  const s = setup({ answers: ["no", "yes", ["yes", "today"]] });
  const go = (caller = signed) => s.outside.do({ text: "Click Pay", caller });
  assert.equal((await go()).state, "refused");
  assert.equal((await go()).state, "queued");
  assert.equal((await go()).state, "queued");
  assert.equal((await go()).state, "queued");
  assert.equal(s.asked().length, 3, "today");
  const [question] = s.asked();
  assert.equal(question.kind, "caller");
  assert.equal(question.content, "Click Pay");
  assert.deepEqual(question.offers, ["today"]);
  assert.ok(question.receipt.some((r) => r.value === "TEAM1"));
  await go({ ...signed, signedBy: "TEAM9" });
  assert.equal(s.asked().length, 4, "another signature is another program");
});

test("OUT-8 a bare script runner or an unsigned program is only allowed once", async () => {
  for (const caller of [script, { ...signed, signedBy: null }]) {
    const s = setup({ answers: [["yes", "today"], "no"] });
    assert.equal((await s.outside.do({ text: "x", caller })).state, "queued");
    assert.equal((await s.outside.do({ text: "x", caller })).state, "refused");
    assert.deepEqual(
      s.asked().map((q) => q.offers),
      [[], []],
    );
  }
});

test("OUT-8 the day ends at midnight", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 0, 1, 23, 50) });
  const s = setup({ answers: [["yes", "today"]] });
  await s.outside.do({ text: "x", caller: signed });
  t.mock.timers.setTime(new Date(2026, 0, 2, 0, 5).getTime());
  await s.outside.do({ text: "x", caller: signed });
  assert.equal(s.asked().length, 2);
});

test("OUT-9 refuses anything that Isaac started, and any chain it can't follow", async () => {
  const chain = (...pids) => ({
    ...signed,
    parents: pids.map((pid) => ({ pid, path: "/x" })),
  });
  const isaac = setup();
  isaac.started.add(33);
  const callers = [
    chain(33, 1),
    { ...chain(1), pid: 33 },
    chain(process.pid, 1),
    chain(40),
    chain(),
  ];
  for (const caller of callers)
    assert.equal(
      (await isaac.outside.do({ text: "x", caller })).state,
      "refused",
    );
  const orphan = setup({ owns: async (pid) => ({ ours: pid === 50 }) });
  assert.equal(
    (await orphan.outside.do({ text: "x", caller: signed })).state,
    "refused",
  );
  const silent = setup({ owns: async () => ({}) });
  assert.equal(
    (await silent.outside.do({ text: "x", caller: signed })).state,
    "refused",
  );
  const without = setup();
  without.machine.supports = (name) => name !== "program.owns";
  assert.equal(
    (await without.outside.do({ text: "x", caller: signed })).state,
    "refused",
  );
  assert.equal(
    isaac.asked().length + orphan.asked().length + without.asked().length,
    0,
  );
});

test("OUT-6 OUT-7 requests join the queue as words of a tool", async () => {
  const s = setup();
  await s.outside.do({ text: "Write to Priya", caller: signed });
  assert.deepEqual(submitted(s), [
    ["submit", { text: "Write to Priya", caller: "Demo Editor" }],
  ]);
  assert.ok(
    !s.tasks.calls.some(([f]) => ["offer", "edit", "resume"].includes(f)),
  );
});

test("OUT-7 a tool sees and stops only what it started", async () => {
  const s = setup();
  const { taskId } = await s.outside.do({ text: "x", caller: signed });
  const other = { ...signed, path: "/Applications/Other.app" };
  assert.deepEqual(await s.outside.stop({ taskId, caller: other }), {
    state: "refused",
  });
  assert.deepEqual(await s.outside.status({ taskId, caller: other }), {
    state: "refused",
  });
  assert.equal(
    (await s.outside.stop({ taskId: "t9", caller: signed })).state,
    "refused",
  );
  assert.ok(!s.tasks.calls.some(([f]) => f === "stop"));
  assert.equal(
    (await s.outside.stop({ taskId, caller: { ...signed, pid: 51 } })).state,
    "stopped",
  );
  assert.deepEqual(
    s.tasks.calls.find(([f]) => f === "stop"),
    ["stop", "tool", taskId],
  );
});

test("OUT-5 only says that it waits for the person", async () => {
  const s = setup();
  const { taskId } = await s.outside.do({ text: "x", caller: signed });
  s.change(taskId, { state: "waiting", reason: "approval" });
  assert.deepEqual(await s.outside.status({ taskId, caller: signed }), {
    taskId,
    state: "waiting_for_person",
  });
  s.change(taskId, { state: "waiting", reason: "result" });
  assert.equal(
    (await s.outside.status({ taskId, caller: signed })).state,
    "waiting",
  );
  // One question at a time for each program.
  s.gate.next("ask", { never: true });
  s.outside.do({ text: "y", caller: signed });
  await new Promise(setImmediate);
  assert.equal(
    (await s.outside.do({ text: "z", caller: signed })).state,
    "refused",
  );
});

test("OUT-10 gives back fixed facts by itself, and words only after a click", async () => {
  const found = [{ kind: "text", id: "1", label: "Total 42 euro" }];
  const s = setup({ answers: ["yes", "no", "yes", "yes"] });
  const run = async (patch) => {
    const { taskId } = await s.outside.do({ text: "x", caller: signed });
    const waiting = s.outside.status({ taskId, wait: true, caller: signed });
    await new Promise(setImmediate);
    s.change(taskId, patch);
    return waiting;
  };
  const no = await run({ state: "done", results: found });
  assert.deepEqual(Object.keys(no), ["taskId", "state"]);
  const yes = await run({ state: "done", results: found });
  assert.equal(yes.result, "Total 42 euro");
  const question = s.asked().at(-1);
  assert.equal(question.kind, "hand_over");
  assert.equal(question.content, "Total 42 euro", "exactly what goes out");
  const step = (id, status) => ({
    ...{
      id,
      label: "Open Priya’s mail",
      needs: [],
      status,
      irreversible: false,
    },
  });
  const before = s.asked().length;
  const failed = await run({
    state: "failed",
    steps: [step("a", "done"), step("b", "failed")],
  });
  assert.deepEqual(
    [failed.state, failed.failedStep, failed.result],
    ["failed", 2, undefined],
  );
  assert.equal(
    s.asked().length,
    before + 1,
    "only the question about the caller",
  );
});

test("OUT-10 no passwords, phone numbers or pictures, also when allowed for today", async () => {
  const s = setup({ answers: ["yes", ["yes", "today"]] });
  const label = [
    "Call +49 170 1234567 or (030) 123-4567, Tel:01701234567 Tel.5551234567",
    "password: " + "hunter2hunter2",
    "data:image/png;base64,iVBORw0KGgo=",
    "on 2026-12-26, total 1299",
  ].join("\n");
  const results = [{ kind: "text", id: "1", label }];
  const { taskId } = await s.outside.do({ text: "x", caller: signed });
  s.change(taskId, { state: "done", results });
  const { result } = await s.outside.status({
    taskId,
    wait: true,
    caller: signed,
  });
  assert.doesNotMatch(result, /1234567|123-4567|hunter2|iVBOR/);
  assert.match(result, /2026-12-26, total 1299/);
  const next = await s.outside.do({ text: "x", caller: signed });
  s.change(next.taskId, { state: "done", results });
  const before = s.asked().length;
  assert.ok(
    (
      await s.outside.status({
        taskId: next.taskId,
        wait: true,
        caller: signed,
      })
    ).result,
  );
  assert.equal(s.asked().length, before);
});

test("hidden letters, empty and endless requests are refused", async () => {
  const s = setup();
  for (const text of ["", "  ", "a\u202eb", "x".repeat(9000), null, undefined])
    assert.equal(
      (await s.outside.do({ text, caller: signed })).state,
      "refused",
    );
  assert.equal(s.asked().length, 0);
});

/** A question that is open until click(answer). */
const open = () => {
  const { promise, resolve } = Promise.withResolvers();
  return { promise, click: resolve };
};
const tick = () => new Promise(setImmediate);

test("OUT-8 one program's question is open at a time, and the others hear why", async () => {
  const click = open();
  const s = setup({ answers: [["yes", "today"], click.promise] });
  const known = { ...signed, signedBy: "TEAM7" };
  await s.outside.do({ text: "first", caller: known });
  // A script runner is a new program each time.
  const first = s.outside.do({ text: "x", caller: script });
  while (s.asked().length < 2) await tick();
  for (let pid = 100; pid < 200; pid++)
    assert.deepEqual(
      await s.outside.do({ text: "x", caller: { ...script, pid } }),
      { state: "refused", reason: "another question is open" },
    );
  assert.equal(s.asked().length, 2);
  // Who needs no question isn't held up.
  assert.equal(
    (await s.outside.do({ text: "y", caller: known })).state,
    "queued",
  );
  click.click("yes");
  assert.equal((await first).state, "queued");
  const next = await s.outside.do({ text: "x", caller: script });
  assert.equal(next.state, "queued");
});

test("OUT-8 a program that is gone takes its question with it, and a late yes starts nothing", async () => {
  const click = open();
  const s = setup({ answers: [click.promise] });
  const left = new AbortController();
  const { signal } = left;
  const asked = s.outside.do({ text: "x", caller: signed, signal });
  while (!s.asked().length) await tick();
  const [, , options] = s.gate.calls.find(([f]) => f === "ask");
  assert.equal(options.signal.aborted, false);
  left.abort();
  assert.equal(options.signal.aborted, true);
  click.click("yes");
  assert.equal((await asked).state, "refused");
  assert.equal(submitted(s).length, 0);
});

test("OUT-8 closing ends the open question and the tasks of other programs", async () => {
  const click = open();
  const s = setup({ answers: ["yes", "yes", click.promise] });
  await s.outside.do({ text: "over", caller: signed });
  await s.outside.do({ text: "goes on", caller: signed });
  s.change("t1", { state: "done" });
  const asked = s.outside.do({ text: "x", caller: signed });
  while (s.asked().length < 3) await tick();
  s.outside.close();
  const [, , options] = s.gate.calls.filter(([f]) => f === "ask").at(-1);
  assert.equal(options.signal.aborted, true);
  click.click("yes");
  assert.equal((await asked).state, "refused");
  assert.equal(submitted(s).length, 2);
  const stops = s.tasks.calls.filter(([f]) => f === "stop");
  assert.deepEqual(stops, [["stop", "tool", "t2"]]);
});

test("OUT-8 a switch that goes off during the last look starts nothing", async () => {
  let looks = 0;
  const s = setup({
    owns: async () => {
      if (++looks === 2) s.settings.outside = false;
      return { ours: false };
    },
  });
  const { state } = await s.outside.do({ text: "x", caller: signed });
  assert.equal(looks, 2);
  assert.equal(state, "refused");
  assert.equal(submitted(s).length, 0);
});

test("OUT-10 words that are allowed for today stay here once the Mac is locked", async () => {
  const s = setup({ answers: ["yes", ["yes", "today"], "yes"] });
  const results = [{ kind: "text", id: "1", label: "Total 42 euro" }];
  const run = async (before = () => {}) => {
    const { taskId } = await s.outside.do({ text: "x", caller: signed });
    const waiting = s.outside.status({ taskId, wait: true, caller: signed });
    await tick();
    before();
    s.change(taskId, { state: "done", results });
    return waiting;
  };
  assert.equal((await run()).result, "Total 42 euro");
  const locked = await run(() =>
    s.mac.next("lockState", { answer: { locked: true } }),
  );
  assert.deepEqual(locked, { state: "refused" });
});
