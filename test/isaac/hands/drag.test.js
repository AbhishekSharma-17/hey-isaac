// ACT-2: dragging something into the window of another app.
const test = require("node:test");
const assert = require("node:assert/strict");
const { finder, setup } = require("./gate-setup");

const file = { ref: "f", role: "item", name: "notes.txt" };
const apps = {
  TextEdit: "com.apple.TextEdit",
  WhatsApp: "net.whatsapp.WhatsApp",
  Terminal: "com.apple.Terminal",
  Figma: "com.figma.Desktop",
  Finder: "com.apple.finder",
};
const right = { x: 700, y: 100, w: 500, h: 600 };

/** The Finder on the left, and the app `name` on the right. */
function beside(name, { controls = [], over = [], window, row, ...more } = {}) {
  const s = setup({
    app: finder,
    answer: "no",
    window: { x: 0, y: 100, w: 600, h: 600, title: "Files", modal: false },
    controls: [row ?? { ...file, x: 100, y: 200, w: 60, h: 60 }],
    over: [...over, { ...right, pid: 9, app: name }],
    ...more,
  });
  const { read } = s.mac;
  s.mac.read = async (pid, options) =>
    pid === 9
      ? {
          ...(await read(undefined, options)),
          app: { pid: 9, name, bundle: apps[name] },
          window: { ...right, title: "", modal: false, ...window },
          controls,
        }
      : read(pid, options);
  const drag = (to_app) =>
    s.perform({
      action: "drag",
      ref: 1,
      input: { to_app },
      effect: "none",
    });
  const pointers = () =>
    s.mac.calls.filter(([call]) => call === "pointer").map(([, step]) => step);
  return { ...s, drag, pointers };
}

test("ACT-2 a file is dragged into an editor without a question", async () => {
  const s = beside("TextEdit");
  const result = await s.drag("textedit");
  assert.equal(result.status, "done", result.message);
  assert.deepEqual(s.asked, []);
  const [{ kind, x2, y2, to }] = s.pointers();
  assert.deepEqual([kind, x2, y2, to], ["drag", 950, 400, 9]);
});

test("ACT-2 the answer tells whether the other window changed", async () => {
  const s = beside("TextEdit");
  assert.match((await s.drag("TextEdit")).message, /Nothing on the screen/);
  const { read } = s.mac;
  s.mac.read = async (pid, options) => {
    const now = await read(pid, options);
    return pid === 9 && s.pointers().length > 1
      ? { ...now, texts: [{ text: "notes", x: 750, y: 200, w: 50, h: 9 }] }
      : now;
  };
  assert.equal(
    (await s.drag("TextEdit")).message,
    "The window of TextEdit changed.",
  );
});

test("ACT-2 a row is dragged by its ref, because its middle can be empty", async () => {
  const s = beside("TextEdit", {
    row: { ...file, role: "row", x: 0, y: 200, w: 600, h: 20 },
  });
  await s.drag("TextEdit");
  const [{ ref, x, y }] = s.pointers();
  assert.deepEqual([ref, x, y], ["f", undefined, undefined]);
});

test("ACT-2 it is let go where nothing lies on top, or not at all", async () => {
  const half = { x: 700, y: 100, w: 500, h: 400, pid: 7, app: "Notes" };
  const s = beside("TextEdit", { over: [half] });
  await s.drag("TextEdit");
  assert.ok(s.pointers()[0].y2 > 530);
  const whole = beside("TextEdit", { over: [{ ...half, h: 590 }] });
  const { status, message } = await whole.drag("TextEdit");
  assert.equal(status, "failed");
  assert.match(message, /covered.*arrange_windows/);
  assert.deepEqual(whole.pointers(), []);
});

test("SAF-1 what a drop does is asked by the app it lands in", async () => {
  for (const [name, kind] of [
    ["WhatsApp", "share"],
    ["Figma", "share"],
    ["Terminal", "run"],
  ]) {
    const s = beside(name);
    assert.equal((await s.drag(name)).status, "refused", name);
    assert.equal(s.asked[0]?.kind, kind, name);
    assert.match(s.asked[0].content, new RegExp(`“notes.txt” into ${name}`));
    assert.deepEqual(s.pointers(), []);
  }
});

test("PWD-7 nothing is dropped on a password box of another app", async () => {
  const s = beside("TextEdit", {
    controls: [{ ref: "p", role: "password box", name: "", ...right }],
  });
  assert.equal((await s.drag("TextEdit")).status, "refused");
  assert.deepEqual(s.pointers(), []);
});

test("ACT-2 no drag into an app that isn’t there, can’t be read or is off limits", async () => {
  const gone = await beside("TextEdit").drag("Pages");
  assert.match(gone.message, /Pages has no window/);
  // The window that was read is another one than the one that can be seen.
  const other = beside("TextEdit", { window: { x: 0, y: 0, w: 90, h: 90 } });
  assert.equal((await other.drag("TextEdit")).status, "failed");
  const hidden = beside("TextEdit", {
    others: { eyes: { permission: () => "no" } },
  });
  assert.equal((await hidden.drag("TextEdit")).status, "refused");
  const limited = beside("TextEdit", { onlyApps: ["Finder"] });
  assert.match((await limited.drag("TextEdit")).message, /may not use/);
  for (const s of [other, hidden, limited]) assert.deepEqual(s.pointers(), []);
});

test("ACT-2 between two windows of one app: the refusal says how, and the move is asked", async () => {
  const s = beside("Finder");
  const { status, message } = await s.perform({
    action: "drag",
    ref: 1,
    x2: 900,
    y2: 400,
    effect: "none",
  });
  assert.equal(status, "refused");
  assert.match(message, /two windows of one app, copy and paste/);
  assert.deepEqual(s.pointers(), []);
  const keys = (text) =>
    s.perform({ action: "press_keys", text, effect: "none" });
  await keys("cmd+c");
  assert.deepEqual(s.asked, []);
  assert.equal((await keys("cmd+alt+v")).status, "refused");
  assert.equal(s.asked[0].kind, "move");
  assert.equal(s.asked[0].content, "Move the copied files to “Files”.");
});
