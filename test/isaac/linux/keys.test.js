// Mouse, keys and shortcuts against a pretend screen: what a stop does to them,
// and how the user is told apart from Isaac.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTurns } = require("../../../app/isaac/linux");
const { createInput } = require("../../../app/isaac/linux/input");
const { parse } = require("../../../app/isaac/linux/keyboard");
const { createNoticing } = require("../../../app/isaac/linux/noticing");

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
const [CTRL, ALT, SHIFT, I, ESC] = [37, 64, 50, 31, 9];
const symbols = { 37: 0xffe3, 64: 0xffe9, 50: 0xffe1, 31: 0x69, 9: 0xff1b };
const chords = { "ctrl+alt+i": { key: I, mask: 12, mods: [CTRL, ALT] } };
chords.esc = { key: ESC, mask: 0, mods: [] };
const keyboard = {
  chord: async (chord) => chords[chord] ?? chords.esc,
  finish() {},
  keyFor: (c) => ({ key: c.charCodeAt(0), shift: c !== c.toLowerCase() }),
  load: async () => {},
  modifiers: async () => ({ held: 0, x: 5, y: 5 }),
  prepare: async () => {},
  shift: () => SHIFT,
  symbolsOf: (key) => [symbols[key] ?? key],
};
const editor = { id: 1, pid: 7, layer: 0, x: 0, y: 0, w: 100, h: 100 };

/** Everything that was sent to this screen as [kind, key or button]. */
function screenOf(sent) {
  return {
    root: 1,
    isOpen: () => true,
    extension: async () => ({ major: 130 }),
    done: async () => {},
    send: (message) => sent.push([message[4], message[5]]),
  };
}
async function hands(more = {}) {
  const sent = [];
  const world = { front: editor, keyboard: 7, at: editor, ...more };
  let input = null;
  const turns = createTurns({ letGo: () => input?.release() });
  input = await createInput(screenOf(sent), {
    keyboard,
    screen: {
      front: async () => world.front,
      keyboard: async () => world.keyboard,
      monitors: async () => [{ x: 0, y: 0, w: 1000, h: 800 }],
      at: async () => world.at,
    },
    apps: { mayTouch: async () => {}, about: async () => ({ name: "Mail" }) },
    cursorOf: async () => ({
      isPassword: world.password ?? false,
      e: null,
      ...world.cursor,
    }),
    follow: () => ({ isHere: async () => world.isHere ?? true, settled }),
    letThrough: (_, work) => work(),
    onOwn: (kind, detail) => world.onOwn?.(kind, detail),
  });
  const type = (text) =>
    turns.run("type", async (call) => {
      await input.type(call, text, 7);
      return { status: "done" };
    });
  const pointer = (step, about = {}) =>
    turns.run("pointer", (call) =>
      input.pointer(call, step, {
        find: async () => ({ p: { x: 20, y: 20 }, pid: 7 }),
        moveAway: async () => {},
        ...about,
      }),
    );
  return { input, pointer, sent, turns, type, world };
}
/** What is still held after all this. */
function held(sent) {
  const now = new Set();
  for (const [kind, detail] of sent) {
    if (kind === 2 || kind === 4) now.add(detail);
    if (kind === 3 || kind === 5) now.delete(detail);
  }
  return [...now];
}

test("CTL-1 PLT-2 a stop between two characters ends the typing", async () => {
  const one = await hands();
  one.world.onOwn = (kind, detail) => {
    if (kind === 3 && detail === "l".charCodeAt(0)) one.turns.halt();
  };
  const result = await one.type("Hello");
  assert.equal(result.status, "unsure");
  assert.equal(result.code, "stopped");
  const typed = one.sent.filter(([kind]) => kind === 2).map(([, key]) => key);
  const letters = typed.filter((key) => key !== SHIFT);
  assert.equal(String.fromCharCode(...letters), "Hel");
  assert.deepEqual(held(one.sent), []);
});

test("CTL-1 PLT-2 a step that was sent before a stop is refused", async () => {
  const one = await hands();
  const late = one.type("Hello");
  one.turns.halt();
  await assert.rejects(late, { code: "stopped" });
  assert.deepEqual(one.sent, []);
  assert.equal((await one.type("a")).status, "done");
});

test("CTL-1 PLT-2 a stopped drag goes back and lets go", async () => {
  const one = await hands();
  const drag = one.pointer({ kind: "drag", x2: 90, y2: 90 });
  while (!one.sent.some(([kind]) => kind === 4)) await settled();
  one.turns.halt();
  assert.deepEqual(held(one.sent), [], "at once, not after the next step");
  assert.deepEqual(one.sent.slice(-2)[0], [6, 0], "first back to its start");
  assert.equal((await drag).status, "unsure");
});

test("ACT-1 PLT-2 keys only go to the app they are meant for", async () => {
  for (const [world, code] of [
    [{ front: { ...editor, pid: 8 } }, "not_in_front"],
    [{ keyboard: 8 }, "not_in_front"],
    [{ front: null }, "not_in_front"],
    [{ password: true }, "password"],
    [{ cursor: { isPassword: null } }, "cursor_unknown"],
  ]) {
    const one = await hands(world);
    await assert.rejects(one.type("a"), { code });
    assert.deepEqual(one.sent, []);
  }
});

test("ACT-1 PLT-2 another app that comes to the front gets no letters", async () => {
  const one = await hands();
  one.world.onOwn = (kind, detail) => {
    if (kind === 3 && detail === 108) one.world.front = { ...editor, pid: 8 };
  };
  const result = await one.type("aaaaalaaaaaaaaaa");
  assert.equal(result.code, "not_in_front");
  const typed = one.sent.filter(([kind]) => kind === 2);
  assert.ok(typed.length <= 6, `${typed.length} letters`);
});

test("ACT-1 PLT-2 not one letter follows after the cursor has left the box", async () => {
  const box = [":1.7", "/1"];
  for (const [now, code] of [
    [{ isPassword: true, e: null }, "password"],
    [{ isPassword: false, e: [":1.7", "/2"] }, "stale"],
  ]) {
    const one = await hands({ cursor: { isPassword: false, e: box } });
    one.world.onOwn = (kind, detail) => {
      if (kind === 3 && detail === "c".charCodeAt(0))
        Object.assign(one.world, { isHere: false, cursor: now });
    };
    assert.equal((await one.type("abcdefgh")).code, code);
    const typed = one.sent.filter(([kind]) => kind === 2).map(([, key]) => key);
    assert.equal(String.fromCharCode(...typed), "abc");
  }
});

test("ACT-1 PLT-2 a click never lands on something else", async () => {
  for (const at of [null, { ...editor, pid: 8 }, { ...editor, isOurs: true }]) {
    const one = await hands({ at });
    await assert.rejects(one.pointer({ kind: "click" }), { code: "covered" });
    assert.deepEqual(one.sent, []);
  }
  const one = await hands();
  assert.equal((await one.pointer({ kind: "click" })).status, "done");
  assert.deepEqual(
    one.sent.filter(([kind]) => kind === 4 || kind === 5),
    [
      [4, 1],
      [5, 1],
    ],
  );
});

test("PLT-2 shortcuts are understood as they are written", () => {
  assert.deepEqual(parse("Ctrl+Shift+T"), {
    mods: ["ctrl", "shift"],
    key: "t",
  });
  assert.deepEqual(parse("ctrl++"), { mods: ["ctrl"], key: "+" });
  assert.deepEqual(parse("+"), { mods: [], key: "+" });
  assert.deepEqual(parse("f5"), { mods: [], key: "f5" });
  for (const bad of ["hyper+a", "ctrl+", "ctrl+nothing"])
    assert.throws(() => parse(bad), { code: "bad_request" });
});

// ---- Noticing

/** The user and Isaac at one keyboard. */
async function watching() {
  const told = [];
  let halted = 0;
  let hear = null;
  const wire = () => ({
    ...screenOf([]),
    ask: async () => {},
    check: async () => {},
  });
  const raw = { ...wire(), on: (listener) => (hear = listener) };
  const noticing = await createNoticing(wire(), {
    raw,
    keyboard,
    screen: { keyboard: async () => 7, at: async () => editor },
    apps: { about: async (pid) => ({ pid, name: "Editor", bundle: "" }) },
    halt: () => halted++,
    emit: (event, about) => told.push([event, about]),
  });
  const send = (kind, detail) => {
    const event = Buffer.alloc(32);
    event[0] = 35;
    event[1] = 130;
    event.writeUInt16LE(kind, 8);
    event.writeUInt32LE(detail, 16);
    hear(event);
  };
  return {
    ...{ noticing, told, halted: () => halted },
    down: (...keys) => keys.forEach((key) => send(13, key)),
    up: (...keys) => keys.forEach((key) => send(14, key)),
    click: () => send(15, 1),
    names: async () => {
      await settled();
      return told.splice(0).map(([e, a]) => [e, a.phase ?? a.what ?? a.key]);
    },
  };
}
const opens = [
  ["hotkey", "down"],
  ["hotkey", "up"],
];

test("PLT-2 a shortcut works each time it is pressed", async () => {
  const one = await watching();
  await one.noticing.register("open", "ctrl+alt+i");
  for (let n = 0; n < 3; n++) {
    one.down(CTRL, ALT, I);
    one.up(I, ALT, CTRL);
    assert.deepEqual(await one.names(), opens);
  }
  one.down(CTRL, I); // not the same without Alt
  one.up(I, CTRL);
  one.down(CTRL, ALT, I, I, I); // it repeats while it is held
  assert.deepEqual(await one.names(), opens.slice(0, 1));
  await one.noticing.release("open");
  assert.deepEqual(await one.names(), []);
});

test("CTL-1 CTL-4 PLT-2 Esc stops at once, but not Isaac’s own Esc", async () => {
  const one = await watching();
  await one.noticing.register("stop", "esc", { halts: true });
  one.noticing.mine(2, ESC);
  one.noticing.mine(3, ESC);
  one.down(ESC);
  one.up(ESC);
  assert.equal(one.halted(), 0);
  assert.deepEqual(await one.names(), []);
  one.down(ESC);
  assert.equal(one.halted(), 1, "before anything else runs");
});

test("CTL-14 PLT-2 the user is noticed, and Isaac isn’t taken for the user", async () => {
  const one = await watching();
  one.click();
  assert.deepEqual(await one.names(), [], "nobody asked yet");
  await one.noticing.listen(true);
  one.noticing.mine(4, 1);
  one.click();
  assert.deepEqual(await one.names(), [], "that was Isaac");
  one.click();
  one.down(I);
  await settled();
  // Without the time, which can have any number in it.
  const about = JSON.stringify(one.told, (k, v) => (k === "at" ? null : v));
  assert.deepEqual((await one.names()).toSorted(), [
    ["user", "click"],
    ["user", "key"],
  ]);
  assert.doesNotMatch(about, /31|0x69/, "never which letter it was");
});

test("PLT-2 a letter alone can’t be a shortcut", async () => {
  const one = await watching();
  for (const bad of ["a", "return"])
    await assert.rejects(one.noticing.register("x", bad), {
      code: "bad_request",
    });
});
