// ACT-2: the Dock beside the app in front. Its icons open things and can be dragged out.
const test = require("node:test");
const assert = require("node:assert/strict");
const { finder, setup } = require("./gate-setup");

const icon = { ref: "calc", role: "item", name: "Calculator" };
const place = { x: 500, y: 925, w: 70, h: 70 };
function docked(control = icon, more) {
  const s = setup({
    app: finder,
    answer: "no",
    controls: [{ ...control, ...place }],
    others: {
      eyes: {
        find: ({ x2, y2 }) => ({
          place: { ...place, frameId: 1 },
          by: "element",
          ref: control.ref,
          name: control.name,
          pid: 9,
          ...(x2 != null && { to: { x: x2, y: y2, w: 0, h: 0, frameId: 1 } }),
        }),
      },
    },
    ...more,
  });
  const { read } = s.mac;
  s.mac.read = async (pid, options) =>
    pid === 9
      ? {
          ...(await read(undefined, options)),
          app: { pid: 9, name: "Dock", bundle: "com.apple.dock" },
          window: { x: 400, y: 920, w: 800, h: 80, title: "", modal: false },
          controls: [{ ...control, ...place }],
        }
      : read(pid, options);
  return s;
}
const pointers = (s) =>
  s.mac.calls.filter(([name]) => name === "pointer").map(([, step]) => step);

test("ACT-2 an icon is dragged out of the Dock without a question, wherever it ends", async () => {
  const s = docked();
  await s.perform({
    action: "drag",
    ref: 1,
    x2: 300,
    y2: 200,
    effect: "delete",
  });
  assert.deepEqual(s.asked, []);
  const [step] = pointers(s);
  assert.deepEqual(
    [step.kind, step.app, step.x, step.y, step.x2, step.y2],
    ["drag", 9, 535, 960, 300, 200],
  );
});

test("ACT-2 a click on an icon opens it, whatever the app is called", async () => {
  const s = docked({ ...icon, name: "Buy now" });
  const { status, message } = await s.perform({ action: "click", ref: 1 });
  assert.equal(status, "done");
  assert.doesNotMatch(message ?? "", /Nothing/);
  assert.deepEqual(s.asked, []);
});

test("SAF-1 emptying the bin from the Dock’s menu still asks", async () => {
  const item = (name) => ({ ref: "m", role: "menu item", name });
  for (const [name, kind] of [
    ["Empty Bin", "delete"],
    ["Empty Trash", "delete"],
    ["Remove from Dock", undefined],
    ["Keep in Dock", undefined],
    ["Open", undefined],
  ]) {
    const s = docked(item(name));
    await s.perform({ action: "click", ref: 1 });
    assert.equal(s.asked[0]?.kind, kind, name);
  }
});

// The Finder shows its own question first, and the button there is the one that deletes.
for (const [asks, kinds] of [
  [true, []],
  [false, ["delete"]],
  [undefined, ["delete"]], // nobody could tell
])
  test(`SAF-1 the way to the Finder’s question about the Bin is ${asks ? "free" : "asked about, as it won’t ask"} (${asks})`, async () => {
    const ways = [
      [
        { role: "menu item", name: "Empty Bin" },
        { action: "press", ref: 1 },
      ],
      [undefined, { action: "press_keys", text: "primary+shift+backspace" }],
      [
        undefined,
        { action: "choose_menu", input: { path: ["Finder", "Empty Bin…"] } },
      ],
    ];
    for (const [control, step] of ways) {
      const s = control
        ? docked({ ref: "m", ...control })
        : setup({ app: finder, answer: "no" });
      s.mac.files = { ...s.mac.files, binAsks: async () => asks };
      await s.perform({ ...step, effect: "delete" });
      assert.deepEqual(
        s.asked.map((q) => q.kind),
        kinds,
        step.action,
      );
    }
  });

test("SAF-1 the last press on “Empty Bin”, and the key that skips the Finder’s question, are asked about", async () => {
  const dialog = setup({
    app: finder,
    answer: "no",
    window: { title: "", modal: true },
    controls: [{ ref: "b", role: "button", name: "Empty Bin", ...place }],
  });
  const quick = setup({ app: finder, answer: "no" });
  for (const s of [dialog, quick])
    s.mac.files = { ...s.mac.files, binAsks: async () => true };
  await dialog.perform({ action: "press", ref: 1 });
  await quick.perform({
    action: "press_keys",
    text: "primary+alt+shift+backspace",
  });
  for (const s of [dialog, quick])
    assert.deepEqual(
      s.asked.map((q) => q.kind),
      ["delete"],
    );
});

test("ACT-2 any other drag still stays inside its window", async () => {
  const s = setup({
    app: finder,
    answer: "no",
    controls: [{ ...icon, ...place, y: 300 }],
  });
  const result = await s.perform({ action: "drag", ref: 1, x2: 990, y2: 499 });
  assert.equal(result.status, "refused");
  assert.deepEqual(pointers(s), []);
});
