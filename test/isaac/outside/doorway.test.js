// The door is open exactly while the user wants it. The system's door is made
// up here, but it closes like the real one: no word gets through afterwards.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { openDoor } = require("../../../app/isaac/mac/door");
const { createDoorway } = require("../../../app/isaac/outside/doorway");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");

const caller = {
  app: "Demo Editor",
  path: "/Applications/Editor.app",
  signedBy: "TEAM1",
  pid: 50,
  parents: [{ pid: 1, path: "/sbin/launchd" }],
  runner: false,
};
const yes = {
  askId: "a",
  answer: "yes",
  by: "click",
  startedAt: 0,
  endedAt: 1,
};
const tick = () => new Promise(setImmediate);

function setup({ on = false, answer, opening = async () => {}, real } = {}) {
  let isOn = on;
  const doors = []; // every door that was opened: { onCall, isClosed }
  const open = async ({ onCall, onOwn }) => {
    await opening(doors.length);
    assert.ok(
      doors.every((d) => d.isClosed),
      "two doors at once",
    );
    const door = { onCall, onOwn, isClosed: false };
    doors.push(door);
    return () => (door.isClosed = true);
  };
  let all = [];
  const tasks = pretend("tasks", {
    list: () => all,
    submit({ text, caller }) {
      const task = {
        ...{ id: "t" + (all.length + 1), epoch: 1, request: text, caller },
        ...{ corrections: [], state: "done", lock: "none", needs: [] },
        ...{ results: [], from: "tool", steps: [] },
      };
      all = [...all, task];
      return task;
    },
  });
  const gate = pretend("gate", {
    ask: answer ?? (() => yes),
  });
  const personal = pretend("personal", { get: () => isOn });
  const doorway = createDoorway({
    computer: computer(),
    open: real ?? open,
    personal,
    tasks,
    gate,
    started: new Set(),
  });
  const turn = (next) => {
    isOn = next;
    personal.tell("change", "outside", next);
  };
  /** A call of hey-isaac at this door: { code, out }. */
  const call = (door, ...args) => {
    let out = "";
    let hear = () => {};
    const code = new Promise((resolve) =>
      door.onCall({
        caller,
        args,
        onText: (f) => (hear = f),
        onEnd: () => {},
        write: (text) => (out += text),
        end: resolve,
      }),
    );
    return { code, out: () => out, say: (text) => hear(text) };
  };
  const asked = () => gate.calls.filter(([f]) => f === "ask").length;
  const submitted = () => tasks.calls.filter(([f]) => f === "submit").length;
  return { asked, call, doors, doorway, gate, submitted, turn };
}

test("OUT-8 the door is open only while the switch is on", async () => {
  const w = setup();
  assert.equal(await w.doorway.state(), "off");
  assert.equal(w.doors.length, 0);
  w.turn(true);
  assert.equal(await w.doorway.state(), "open");
  assert.equal(await w.call(w.doors[0], "do this").code, 0);
  assert.equal(w.submitted(), 1);
  w.turn(false);
  assert.ok(w.doors[0].isClosed, "at once, not later");
  assert.equal(await w.doorway.state(), "off");
  assert.equal(
    await setup({ on: true }).doorway.state(),
    "open",
    "also at the next start of Isaac",
  );
});

test("OUT-8 a call that came before the switch went off gets nothing any more", async () => {
  const w = setup({ on: true });
  await w.doorway.state();
  const mcp = w.call(w.doors[0], "mcp");
  w.turn(false);
  assert.equal(await w.call(w.doors[0], "do this").code, 3);
  mcp.say(
    JSON.stringify({
      ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
      params: { name: "isaac_do", arguments: { task: "x" } },
    }) + "\n",
  );
  await tick();
  // On again is a new door. The old call doesn't come back to life with it.
  w.turn(true);
  await w.doorway.state();
  assert.equal(await w.call(w.doors[0], "do this").code, 3);
  assert.equal(w.asked(), 0);
  assert.equal(w.submitted(), 0);
});

test("OUT-8 a yes that comes after the switch went off starts nothing", async () => {
  const click = Promise.withResolvers();
  const w = setup({ on: true, answer: () => click.promise });
  await w.doorway.state();
  const waiting = w.call(w.doors[0], "do this");
  while (!w.asked()) await tick();
  w.turn(false);
  w.turn(true);
  click.resolve(yes);
  assert.equal(await waiting.code, 3);
  assert.equal(w.submitted(), 0);
});

test("OUT-8 switching off, or quitting, closes the question that is open", async () => {
  for (const end of ["turn", "close"]) {
    const w = setup({ on: true, answer: () => new Promise(() => {}) });
    await w.doorway.state();
    w.call(w.doors[0], "do this");
    while (!w.asked()) await tick();
    const [, , { signal }] = w.gate.calls.find(([f]) => f === "ask");
    assert.equal(signal.aborted, false);
    if (end === "turn") w.turn(false);
    else w.doorway.close();
    assert.equal(signal.aborted, true);
  }
});

test("OUT-8 “for today” ends with the switch", async () => {
  const w = setup({
    on: true,
    answer: () => ({ ...yes, lasts: "today" }),
  });
  await w.doorway.state();
  await w.call(w.doors[0], "one").code;
  await w.call(w.doors[0], "two").code;
  assert.equal(w.asked(), 1);
  w.turn(false);
  w.turn(true);
  await w.doorway.state();
  await w.call(w.doors[1], "three").code;
  assert.equal(w.asked(), 2);
});

test("OUT-9 the door tells Settings about what Isaac started itself, while it wants to know", async () => {
  const w = setup({ on: true });
  await w.doorway.state();
  const heard = [];
  const off = w.doorway.onOwn((args) => heard.push(args));
  w.doors[0].onOwn(["mcp"]);
  off();
  w.doors[0].onOwn(["mcp"]);
  assert.deepEqual(heard, [["mcp"]]);
  assert.equal(w.asked() + w.submitted(), 0);
});

test("OUT-8 off or quit while the door is still opening closes it as soon as it is there", async () => {
  for (const end of ["turn", "close"]) {
    const slow = Promise.withResolvers();
    const w = setup({ on: true, opening: () => slow.promise });
    await tick();
    if (end === "turn") w.turn(false);
    else w.doorway.close();
    slow.resolve();
    assert.equal(await w.doorway.state(), "off");
    assert.ok(w.doors.every((d) => d.isClosed));
  }
  // Off and on in that time: one door after the other, and the last one is open.
  const slow = Promise.withResolvers();
  const w = setup({ on: true, opening: (n) => n === 0 && slow.promise });
  await tick();
  w.turn(false);
  w.turn(true);
  slow.resolve();
  assert.equal(await w.doorway.state(), "open");
  assert.deepEqual(
    w.doors.map((d) => d.isClosed),
    [true, false],
  );
});

test("OUT-8 quitting closes the door, and nothing opens it again", async () => {
  const w = setup({ on: true });
  await w.doorway.state();
  w.doorway.close();
  assert.ok(w.doors[0].isClosed);
  w.turn(false);
  w.turn(true);
  await w.doorway.state();
  assert.equal(w.doors.length, 1);
});

test("OUT-8 a door that can't open says so, and the switch tries again", async (t) => {
  t.mock.method(console, "error", () => {});
  let isBroken = true;
  const w = setup({
    on: true,
    opening: async () => {
      if (isBroken) throw Error("no room");
    },
  });
  assert.equal(await w.doorway.state(), "broken");
  isBroken = false;
  w.turn(false);
  assert.equal(await w.doorway.state(), "off");
  w.turn(true);
  assert.equal(await w.doorway.state(), "open");
});

test("OUT-8 the Mac's own door: a running call is cut off, and nobody gets in after it", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-door-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const w = setup({
    on: true,
    answer: () => new Promise(() => {}),
    real: ({ onCall }) =>
      openDoor({ folder, messenger: "/x", ask: async () => caller, onCall }),
  });
  assert.equal(await w.doorway.state(), "open");
  const place = path.join(folder, "door", "hey");
  const reach = () =>
    new Promise((resolve, reject) => {
      const socket = net.connect(place, () => resolve(socket));
      socket.on("error", reject);
    });
  const socket = await reach();
  socket.write('["do this"]\n');
  while (!w.asked()) await tick();
  const cut = new Promise((resolve) => socket.on("close", resolve));
  w.turn(false);
  assert.ok(!fs.existsSync(place));
  await assert.rejects(reach(), { code: "ENOENT" });
  await cut;
  assert.equal(w.submitted(), 0);
});
