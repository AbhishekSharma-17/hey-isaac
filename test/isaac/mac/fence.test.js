const test = require("node:test");
const assert = require("node:assert/strict");
const { fence } = require("../../../scripts/mac-app/fence");

const setup = (front) => {
  const calls = [];
  const breaches = [];
  const note =
    (name, answer) =>
    async (...args) => (calls.push([name, ...args]), answer);
  const mac = {
    supports: () => true,
    read: note("read", { controls: [] }),
    menu: note("menu"),
    capture: note("capture"),
    apps: {
      front: async () => (front ? { pid: front } : null),
      list: async () => [{ pid: front, front: true }],
      toFront: note("toFront"),
      open: note("open"),
    },
    windows: {
      list: note("list", [
        { pid: 7, title: "Demo" },
        { pid: 9, title: "Private" },
      ]),
    },
    clipboard: { read: note("clipboard") },
    program: { start: note("start") },
    files: {
      find: note("find", [{ path: "/own/a.txt" }, { path: "/ownother/b.txt" }]),
      open: note("open"),
    },
  };
  const opened = [];
  const files = { files: "/own", onOpen: (file) => opened.push(file) };
  return {
    mac: fence(mac, [7], (n) => breaches.push(n), files),
    calls,
    breaches,
    opened,
  };
};

test("Settings starts no program, and hears that there is none", async () => {
  const { mac, breaches } = setup();
  const run = await mac.program.start({
    program: "/usr/bin/shortcuts",
    args: ["list"],
  });
  assert.deepEqual([await run.done, breaches], [{ code: 1 }, []]);
  await assert.rejects(mac.program.start({ program: "/bin/echo" }));
  assert.equal(breaches.length, 1);
});

test("a test run reads and presses only while its own window is in front", async () => {
  const { mac, calls, breaches } = setup(7);
  await mac.read(7);
  await mac.menu(["File"], 7);
  await mac.capture({});
  await mac.read(undefined, { max: 5 });
  assert.deepEqual(calls.pop(), ["read", 7, { max: 5 }]);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["read", "menu", "capture"],
  );
  assert.deepEqual(breaches, []);
  assert.equal(mac.supports("read"), true);
});

test("everything of the user is refused, and the run hears of it", async () => {
  const other = setup(9);
  for (const go of [
    () => other.mac.read(7),
    () => other.mac.capture({}),
    () => other.mac.read(9),
  ])
    await assert.rejects(go, /outside the test/);
  const own = setup(7);
  for (const go of [
    () => own.mac.read(9),
    () => own.mac.apps.toFront(9),
    () => own.mac.apps.open("Notes"),
    () => own.mac.windows.list(9),
    () => own.mac.clipboard.read(),
    () => own.mac.files.open("/x"),
  ])
    await assert.rejects(go, /outside the test/);
  assert.equal(other.breaches.length, 3);
  assert.equal(own.breaches.length, 6);
  assert.deepEqual(own.calls, []);
  assert.equal((await own.mac.apps.open("demo")).pid, 7);
  assert.deepEqual(own.calls.splice(0), [["toFront", 7]]);
  assert.deepEqual(
    (await own.mac.windows.list()).map((w) => w.title),
    ["Demo", ""],
  );
});

test("while Isaac has the keyboard, only the test's window can be read, by its name", async () => {
  const { mac, calls, breaches } = setup(null);
  await assert.rejects(() => mac.read(), { code: "refused" });
  await mac.read(7);
  assert.deepEqual(breaches, []);
  await assert.rejects(() => mac.read(9), /outside the test/);
  assert.deepEqual(calls, [["read", 7]]);
});

test("only the test's own files are found, and none is really opened", async () => {
  const { mac, calls, breaches, opened } = setup(7);
  assert.deepEqual(await mac.files.find("a"), [{ path: "/own/a.txt" }]);
  await mac.files.open("/own/a.txt");
  await assert.rejects(mac.files.open("/ownother/b.txt"));
  assert.deepEqual(opened, ["/own/a.txt"]);
  assert.deepEqual(breaches, ["files.open"]);
  assert.ok(!calls.some(([name]) => name === "open"));
});
