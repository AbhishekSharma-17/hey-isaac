// The screen test: the real library against its own demo windows. The demo program tells what really reached it.
const { app, BrowserWindow, powerMonitor } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { load } = require("./lib/isaac/mac");

const arg = (n) =>
  process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lines = [];
const out = (s) => lines.push(s);

/** The demo windows, and everything they reported. */
class Demo {
  constructor() {
    this.seen = [];
    this.p = spawn(path.join(process.resourcesPath, "demo"), [], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let rest = "";
    this.p.stdout.on("data", (d) => {
      const parts = (rest + d).split("\n");
      rest = parts.pop();
      for (const l of parts) this.seen.push(JSON.parse(l));
    });
  }
  get pid() {
    return this.p.pid;
  }
  async wait(match, ms = 2500) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) {
      const hit = this.seen.find(match);
      if (hit) return hit;
    }
    throw new Error("the demo window did not report it");
  }
  say(command) {
    this.p.stdin.write(command + "\n");
  }
  async do(command) {
    this.seen = this.seen.filter((x) => x.state !== command);
    this.say(command);
    return this.wait((x) => x.state === command);
  }
  clear() {
    this.seen = [];
  }
}

const tests = [];
const test = (name, run) => tests.push({ name, run });
const times = {};
async function timed(what, work) {
  const t = performance.now();
  const r = await work();
  (times[what] ??= []).push(performance.now() - t);
  return r;
}

let mac, demo, view;
const see = async () => (view = await mac.read(demo.pid, { budgetMs: 1500 }));
const the = (name, role) => {
  const hits = view.controls.filter(
    (c) => (c.name === name || c.near === name) && (!role || c.role === role),
  );
  assert.equal(hits.length, 1, `${hits.length} controls called ${name}`);
  return hits[0];
};
const middle = (c) => ({
  x: Math.round(c.x + c.w / 2),
  y: Math.round(c.y + c.h / 2),
});
const code = (c) => ({ code: c });

// Reading
test("read: names, roles, states and places", async () => {
  await see();
  assert.equal(view.window.title, "Isaac demo window");
  assert.equal(the("Count up", "button").state, undefined);
  assert.equal(the("Greyed out", "button").state.disabled, true);
  assert.equal(the("Remember me", "checkbox").state.value, "off");
  assert.equal(
    view.controls.find((c) => c.role === "menu button").state?.value ??
      view.controls.find((c) => c.role === "menu button").name,
    "Red",
  );
  assert.equal(the("Your name", "text box").filled, false);
  const b = the("Count up");
  assert.ok(b.w > 80 && b.h > 15 && b.x > view.window.x && b.y > view.window.y);
});
test("read: nothing that stands in a box is in the list", async () => {
  view = await mac.read(demo.pid, { budgetMs: 1500, texts: true });
  assert.equal(the("Notes", "text box").filled, true);
  assert.equal(the("Password", "password box").role, "password box");
  const all = JSON.stringify(view);
  assert.ok(!all.includes("stays private") && !all.includes("test-1234"));
  assert.ok(view.texts.some((t) => t.text === "Your name"));
});
test("read: 5000 rows cost no more than the visible ones", async () => {
  const v = await mac.read(demo.pid);
  const rows = v.controls.filter(
    (c) => c.role === "row" && c.name.startsWith("Row"),
  );
  assert.ok(rows.length > 5 && rows.length < 60, `${rows.length} rows`);
  assert.equal(rows[0].name, "Row number 1", JSON.stringify(rows.slice(0, 2)));
  assert.ok(v.complete, `not complete: ${v.why}`);
});
test("read: a box in a row is a box, and its contents name nothing", async () => {
  view = await mac.read(demo.pid, { budgetMs: 1500, texts: true });
  assert.ok(!JSON.stringify(view).includes("cell secret"));
  assert.ok(
    view.controls.some((c) => c.role === "row" && c.name.startsWith("Key A")),
  );
  const cell = the("Key A", "text box");
  assert.equal(cell.filled, true);
  assert.equal((await mac.setText(cell.ref, "new cell")).status, "done");
  assert.equal((await mac.readText(cell.ref)).text, "new cell");
});
test("references: a button that now belongs to another row is stale", async () => {
  await see();
  const remove = the("Key A", "button");
  demo.clear();
  await mac.press(remove.ref);
  await demo.wait((x) => x.deleted);
  await demo.do("reuse");
  demo.clear();
  await assert.rejects(mac.press(remove.ref), code("stale"));
  await sleep(100);
  assert.ok(!demo.seen.some((x) => x.deleted));
});
test("read: how long, 20 times", async () => {
  for (let i = 0; i < 20; i++)
    await timed("read the demo window", () => mac.read(demo.pid));
  for (let i = 0; i < 20; i++)
    await timed("frame", () => mac.frame(the("Count up").ref));
});
test("readText: a box when asked, a password box never", async () => {
  await see();
  assert.deepEqual(await mac.readText(the("Notes", "text box").ref), {
    text: "The old text stays private.",
    whole: true,
  });
  await assert.rejects(mac.readText(the("Password").ref), code("password"));
});
test("page.address: none in a normal window", async () => {
  assert.equal(await mac.page.address(demo.pid), null);
});

// Acting without the mouse
test("press: once means once", async () => {
  await see();
  demo.clear();
  for (let i = 0; i < 10; i++)
    assert.equal(
      (await timed("press", () => mac.press(the("Count up").ref))).status,
      "done",
    );
  await sleep(100);
  assert.equal(demo.seen.filter((x) => x.counter && !x.state).length, 10);
  await assert.rejects(mac.press(the("Greyed out").ref), code("disabled"));
});
test("press: a row gets selected, a checkbox gets ticked", async () => {
  await see();
  await mac.press(the("Row number 3", "row").ref);
  await mac.press(the("Remember me").ref);
  await see();
  assert.equal(the("Row number 3", "row").state.selected, true);
  assert.equal(the("Remember me").state.value, "on");
  assert.equal((await demo.do("state")).box, true);
});
test("setText: writes, reads back, also empty and with odd letters", async () => {
  await see();
  const name = the("Your name", "text box").ref;
  for (const t of ["Priya Čapek 🙂 नमस्ते", "", 'a "quote"\\']) {
    const r = await timed("setText", () => mac.setText(name, t));
    assert.equal(r.status, "done");
    assert.equal((await demo.do("state")).name, t);
  }
  await assert.rejects(mac.setText(the("Password").ref, "x"), code("password"));
  assert.equal((await demo.do("state")).secretUntouched, true);
});
test("setText: a box that ignores it says so, and paste works there", async () => {
  await see();
  const box = the("Stubborn", "text box").ref;
  await assert.rejects(mac.setText(box, "hello"), code("not_available"));
  assert.equal((await demo.do("state")).stubborn, "");
  const clipboard = () => execFileSync("/usr/bin/pbpaste").toString("base64");
  const before = clipboard();
  const r = await timed("setText by paste", () =>
    mac.setText(box, "héllo by paste", { paste: true }),
  );
  assert.deepEqual([r.status, r.via], ["done", "input"]);
  assert.equal((await demo.do("state")).stubborn, "héllo by paste");
  assert.ok(clipboard() === before, "the clipboard changed"); // never print it
});
test("setText: a box that never tells its text is unsure, not an error", async () => {
  await see();
  assert.equal(
    (await mac.setText(the("Mute", "text box").ref, "x")).status,
    "unsure",
  );
  assert.equal((await demo.do("state")).mute, "x");
});
test("paste: a slow app gets Isaac's text, and then the old clipboard comes back", async () => {
  await see();
  const clipboard = () => execFileSync("/usr/bin/pbpaste").toString("base64");
  const before = clipboard();
  const read = () => mac.clipboard.read().catch((e) => ({ code: e.code }));
  const own = await read();
  await demo.do("slow paste");
  let busy = true;
  const pasting = mac
    .setText(the("Stubborn", "text box").ref, "slow one", { paste: true })
    .finally(() => (busy = false));
  // Reading does not wait for the paste, always shows the user's own text, and is not taken for the app.
  let looks = 0;
  for (; ; looks++, await sleep(50)) {
    const now = await read();
    if (!busy) break;
    // Only the names of what differs, never the contents.
    const other = ["code", "text", "whole", "files"].filter(
      (k) => String(now[k]) !== String(own[k]),
    );
    assert.deepEqual(other, []);
  }
  assert.ok(looks > 5, `only ${looks} looks`);
  const r = await pasting;
  assert.equal(r.status, "done", JSON.stringify(r));
  assert.equal((await demo.do("state")).stubborn, "slow one");
  assert.ok(clipboard() === before, "the clipboard changed"); // never print it
});
// macOS crashes a program in which two threads use the clipboard at once. This crashed within a few pastes before there was a lock.
test("paste: reading the clipboard all the time crashes nothing and always gives the user's text", async () => {
  await see();
  const { text } = await mac.clipboard.read();
  let busy = true;
  let looks = 0;
  const wrong = [];
  const look = async (ask, right) => {
    for (; busy; looks++, await sleep(3)) {
      const ok = await ask().then(right, (e) => (wrong.push(e.code), true));
      if (!ok) wrong.push("another text"); // never print it
    }
  };
  const looking = [
    look(
      () => mac.clipboard.read(),
      (r) => r.text === text,
    ),
    look(
      () => mac.clipboard.info(),
      (r) => r.count > 0,
    ),
  ];
  try {
    for (let n = 0; n < 25; n++) {
      const r = await mac.setText(
        the("Stubborn", "text box").ref,
        `text ${n}`,
        {
          paste: true,
        },
      );
      assert.equal(r.status, "done", JSON.stringify(r));
    }
  } finally {
    busy = false;
    await Promise.all(looking);
  }
  assert.equal((await demo.do("state")).stubborn, "text 24");
  assert.deepEqual(wrong, []);
  assert.ok(looks > 100, `only ${looks} looks`);
});
test("selectText", async () => {
  await see();
  await mac.selectText(the("Notes", "text box").ref, 4, 3);
  assert.deepEqual((await demo.do("state")).selected, [4, 3]);
  await assert.rejects(
    mac.selectText(the("Notes", "text box").ref, 4, 3000),
    code("bad_request"),
  );
});
test("menu: by name, one level deeper, greyed out, missing", async () => {
  demo.clear();
  await timed("menu", () => mac.menu(["count", "up once"], demo.pid));
  await mac.menu(["Count", "More", "Up Deep"], demo.pid);
  await sleep(100);
  assert.equal(demo.seen.filter((x) => x.counter && !x.state).length, 2);
  await assert.rejects(
    mac.menu(["Count", "Never"], demo.pid),
    code("disabled"),
  );
  demo.clear();
  await mac.menu(["Count", "Never…"], demo.pid); // the one with dots is another one
  await demo.wait((x) => x.counter && !x.state);
  await assert.rejects(
    mac.menu(["Count", "Gone"], demo.pid),
    (e) =>
      e.code === "not_found" &&
      e.titles.includes("Never…") &&
      !/Never|Gone/.test(e.message),
  );
  await assert.rejects(mac.menu(["Count"], demo.pid), code("bad_request"));
});
test("read: a question says so, and which button Enter presses", async () => {
  await demo.do("question");
  await sleep(500);
  try {
    const list = await mac.read(demo.pid);
    const enter = list.controls.filter((c) => c.default).map((c) => c.name);
    assert.deepEqual([list.window.modal, enter], [true, ["Remove"]]);
  } finally {
    await demo.do("no question");
    await sleep(500);
  }
});
test("read: panels for files want an answer, and what is behind their files", async () => {
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "isaac-panel-")),
  );
  fs.writeFileSync(path.join(folder, "Letter.txt"), "x");
  fs.writeFileSync(path.join(folder, "Start.command"), "x");
  fs.mkdirSync(path.join(folder, "Inner"));
  try {
    assert.equal((await mac.read(demo.pid)).window.modal, false);
    for (const kind of ["open", "save", "sheet"]) {
      await demo.do(`${kind} ${folder}`);
      let list;
      for (let i = 0; i < 25 && !list?.window.modal; i++) {
        await sleep(200);
        list = await mac.read(demo.pid, { budgetMs: 1500 });
      }
      assert.equal(list.window.modal, true, kind);
      const enter = list.controls.filter((c) => c.default);
      assert.deepEqual(
        enter.map((c) => [c.role, c.name]),
        [["button", kind === "open" ? "Open" : "Save"]],
      );
      if (kind === "open") {
        await sleep(700);
        list = await mac.read(demo.pid, { budgetMs: 1500 });
        for (const [name, what] of [
          ["Letter.txt", "document"],
          ["Start.command", "program"],
          ["Inner", "folder"],
        ]) {
          const c = list.controls.find((c) => c.name.startsWith(name));
          assert.ok(c, `${name} is not in the list`);
          assert.deepEqual(await mac.links.fileAt(c.ref), {
            path: path.join(folder, name),
            kind: what,
          });
        }
        assert.deepEqual(await mac.links.fileAt(enter[0].ref), {
          path: null,
          kind: null,
        });
      }
      await demo.do("no panel");
      await sleep(500);
    }
    assert.equal((await mac.read(demo.pid)).window.modal, false);
  } finally {
    await demo.do("no panel");
    fs.rmSync(folder, { recursive: true });
  }
});
test("scrollIntoView: brings a hidden row back", async () => {
  await see();
  const row = the("Row number 1", "row");
  await mac.pointer({
    kind: "scroll",
    ...middle(the("Row number 5", "row")),
    app: demo.pid,
    down: 60,
  });
  await sleep(400);
  assert.equal((await mac.frame(row.ref)).visible, false);
  try {
    assert.equal((await mac.scrollIntoView(row.ref)).status, "done");
    assert.equal((await mac.frame(row.ref)).visible, true);
  } catch (e) {
    assert.equal(e.code, "not_available"); // some apps can't, then it must say so
    out("      note: this table does not offer it");
  }
});
test("references: a renamed button is stale, not pressed", async () => {
  await see();
  const old = the("Count up").ref;
  await demo.do("rename");
  demo.clear();
  await assert.rejects(mac.press(old), code("stale"));
  await sleep(100);
  assert.equal(demo.seen.filter((x) => x.counter && !x.state).length, 0);
  demo.p.kill();
  demo = new Demo();
  await demo.wait((x) => x.ready, 5000);
  await sleep(500);
});

// Mouse and keys
test("pointer: click, double click, right click, shift, scroll, drag", async () => {
  await mac.apps.toFront(demo.pid);
  await see();
  const { x, y } = view.window;
  const pad = { x: x + 170, y: y + 440, app: demo.pid };
  demo.clear();
  await timed("click", () => mac.pointer({ kind: "click", ...pad }));
  await demo.wait((e) => e.pad === "up" && e.clicks === 1);
  await sleep(600);
  await mac.pointer({ kind: "double_click", ...pad });
  await demo.wait((e) => e.pad === "up" && e.clicks === 2);
  await mac.pointer({ kind: "right_click", ...pad });
  await demo.wait((e) => e.pad === "right");
  await sleep(600);
  await mac.pointer({ kind: "click", ...pad, keys: ["shift"] });
  await demo.wait((e) => e.pad === "down" && e.shift);
  await mac.pointer({ kind: "scroll", ...pad, down: 5 });
  assert.ok((await demo.wait((e) => e.pad === "scroll")).dy < 0);
  await sleep(600);
  demo.clear();
  await mac.pointer({ kind: "drag", ...pad, x2: pad.x + 80, y2: pad.y + 20 });
  const a = await demo.wait((e) => e.pad === "down");
  const b = await demo.wait((e) => e.pad === "up");
  assert.deepEqual([b.x - a.x, b.y - a.y], [80, 20]);
});
test("pointer: by reference, and never on something else on top", async () => {
  await see();
  const button = the("Count up").ref;
  demo.clear();
  await mac.pointer({ kind: "click", ref: button });
  await demo.wait((x) => x.counter && !x.state);
  await demo.do("cover");
  await sleep(200);
  demo.clear();
  await assert.rejects(
    mac.pointer({ kind: "click", ref: button }),
    code("covered"),
  );
  await demo.do("uncover");
  await assert.rejects(
    mac.pointer({ kind: "click", x: 90000, y: 5, app: demo.pid }),
    code("bad_request"),
  );
  await assert.rejects(
    mac.pointer({ kind: "click", ...middle(the("Count up")), app: 1 }),
    code("covered"),
  );
  assert.equal(demo.seen.filter((x) => x.counter && !x.state).length, 0);
});
test("read: says what is covered, when asked", async () => {
  await demo.do("cover");
  await sleep(200);
  await see();
  const [under, close] = [the("Count up").ref, the("Close window").ref];
  const about = async (refs) =>
    (await mac.read(demo.pid, { budgetMs: 1500, covered: refs })).controls
      .filter((c) => "covered" in c)
      .map((c) => [c.ref, c.covered])
      .sort();
  assert.equal(the("Count up").covered, undefined);
  try {
    view = await mac.read(demo.pid, { budgetMs: 1500, covered: true });
    assert.deepEqual(
      await about([under, close, "e999999-1"]),
      [
        [under, true],
        [close, false],
      ].sort(),
    );
  } finally {
    await demo.do("uncover");
  }
  const free = view.controls.filter((c) => !c.covered).map((c) => c.name);
  assert.equal(the("Count up").covered, true);
  assert.ok(free.includes("Close window"));
  view = await mac.read(demo.pid, { budgetMs: 1500, covered: true });
  assert.equal(the("Count up").covered, undefined);
  assert.deepEqual(await about([under]), [[under, false]]);
  await assert.rejects(about(Array(21).fill(under)), code("bad_request"));
});
test("read: which window it was, no web page, and whether a password box is active", async () => {
  await mac.apps.toFront(demo.pid);
  for (const [box, active] of [
    ["secret", true],
    ["name", false],
  ]) {
    await demo.do(`focus ${box}`);
    await sleep(100);
    assert.equal((await see()).passwordActive, active, box);
  }
  assert.deepEqual([view.web, view.webAreas], [null, []]);
  assert.equal(view.complete, true, view.why);
  const all = await mac.windows.list();
  const own = all.filter((w) => w.id === view.window.id);
  assert.equal(own.length, 1);
  assert.deepEqual([own[0].pid, own[0].layer], [demo.pid, 0]);
  // Two windows of the same size, place and title: nobody can tell which one it was.
  await demo.do("twin");
  await sleep(300);
  assert.equal((await see()).window.id, null);
  await demo.do("no twin");
});
test("a web page: covered things, and nothing twice", async () => {
  const p = spawn(process.execPath, ["--child=web"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  try {
    await new Promise((r, no) => {
      p.stdout.once("data", r);
      p.once("exit", () => no(new Error("the page did not open")));
    });
    let page;
    const named = (n) =>
      page.controls.filter((c) => c.name === n && c.role !== "row");
    for (let i = 0; i < 20 && !(page && named("Free").length); i++) {
      await sleep(200);
      page = await mac.read(p.pid, { budgetMs: 2000, covered: true });
    }
    assert.equal(page.complete, true);
    // The page, and a frame in it that has nothing to say. Eyes must not trust that one.
    assert.deepEqual([page.web, page.passwordActive], ["empty", null]);
    const [main, frame] = page.webAreas;
    assert.ok(main.url.startsWith("data:text/html") && !main.empty);
    assert.deepEqual([frame.url, frame.empty], ["about:blank", true]);
    // Its parent lies outside the window.
    assert.equal(named("Back in the window").length, 1);
    for (const n of ["Free", "Wrapped", "Total", "Under the bar", "Behind"])
      assert.equal(named(n).length, 1, JSON.stringify(named(n)));
    const covered = page.controls.filter((c) => c.covered).map((c) => c.name);
    // The window buttons are not part of the page. A second window lies on two of them.
    assert.deepEqual(covered.sort(), [
      "Behind",
      "Close window",
      "Minimise window",
      "Slide",
      "Under a list",
      "Under a menu",
      "Under the bar",
    ]);
    // Two at the same place stay two, and only the one on top gets the click.
    assert.equal(named("Slide").length, 2);
    // Asked about a few, it says the same.
    const few = ["Free", "Total", "Slide", "Behind", "Under the bar"];
    const refs = few.flatMap((n) => named(n).map((c) => c.ref));
    const said = (
      await timed("read: six controls, covered or not", () =>
        mac.read(p.pid, { budgetMs: 2000, covered: refs }),
      )
    ).controls.filter((c) => "covered" in c);
    assert.deepEqual(said.map((c) => [c.name, c.covered]).sort(), [
      ["Behind", true],
      ["Free", false],
      ["Slide", false],
      ["Slide", true],
      ["Total", false],
      ["Under the bar", true],
    ]);
    for (const c of page.controls.filter((c) => c.covered))
      await assert.rejects(
        mac.pointer({ kind: "click", ref: c.ref }),
        code("covered"),
      );
    // Red is an option of a list, Cell a place in a table that reacts to a click.
    for (const n of ["Free", "Total", "Red", "Cell", "Slide"]) {
      const hit = named(n).find((c) => !c.covered);
      assert.ok(hit, `${n} is not in the list`);
      await mac.pointer({ kind: "click", ref: hit.ref });
      await sleep(300);
      const { title } = (await mac.read(p.pid)).window;
      assert.equal(title, `pressed ${n}`);
    }
    // Slide took the empty frame away, so now everything was read.
    page = await mac.read(p.pid, { budgetMs: 2000 });
    assert.deepEqual(
      [page.web, page.webAreas.length, page.passwordActive, page.complete],
      ["read", 1, false, true],
    );
  } finally {
    p.kill();
    await sleep(300);
  }
});
test("pointer: never on Isaac's own window", async () => {
  await see();
  const p = middle(the("Count up"));
  const w = new BrowserWindow({
    x: p.x - 100,
    y: p.y - 60,
    width: 200,
    height: 120,
    frame: false,
    alwaysOnTop: true,
    focusable: false,
    show: false,
  });
  w.showInactive();
  await sleep(500);
  demo.clear();
  await assert.rejects(
    mac.pointer({ kind: "click", ...p, app: demo.pid }),
    code("covered"),
  );
  w.destroy();
  await sleep(200);
  assert.equal(demo.seen.length, 0);
});
test("pointer: the menu bar and the Dock are not the app behind them", async () => {
  const { width, height } = require("electron").screen.getPrimaryDisplay().size;
  const move = (x, y) => mac.pointer({ kind: "move", x, y, app: demo.pid });
  await assert.rejects(move(width / 2, 8), code("covered"));
  const [w] = await mac.windows.list(demo.pid);
  const { before } = await mac.windows.arrange({
    ref: w.ref,
    to: { x: width / 2 - 320, y: height - 200, w: 640, h: 480 },
  });
  await sleep(200);
  assert.equal((await move(width / 2, height - 150)).status, "done");
  await assert.rejects(move(width / 2, height - 40), {
    code: "covered",
    message: /Dock/,
  });
  await mac.windows.arrange({ ref: w.ref, to: before });
  await see();
});
test("apps.toFront: ten times back and forth", async () => {
  const other = new Demo();
  await other.wait((x) => x.ready, 5000);
  try {
    for (let i = 0; i < 10; i++) {
      const next = i % 2 ? demo : other;
      await timed("apps.toFront", () => mac.apps.toFront(next.pid));
      assert.equal((await next.do("state")).active, true);
    }
  } finally {
    other.p.kill();
    await sleep(300);
  }
});
test("keys: arrive, Cmd does not stick, only in the app in front", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus pad");
  demo.clear();
  await timed("keys", () => mac.keys("a", { app: demo.pid }));
  assert.equal((await demo.wait((e) => e.pad === "key")).characters, "a");
  await mac.keys("cmd+j", { app: demo.pid });
  await mac.keys("esc", { app: demo.pid });
  const esc = await demo.wait((e) => e.pad === "key" && e.code === 53);
  assert.equal(esc.cmd, false);
  demo.clear();
  await mac.type("Hé 🙂!", { app: demo.pid });
  await sleep(150);
  assert.equal(
    demo.seen
      .filter((e) => e.pad === "key")
      .map((e) => e.characters)
      .join(""),
    "Hé 🙂!",
  );
  const other = new Demo();
  await other.wait((x) => x.ready, 5000);
  await mac.apps.toFront(other.pid);
  await sleep(400);
  await assert.rejects(mac.keys("a", { app: demo.pid }), code("not_in_front"));
  other.p.kill();
  await sleep(300);
  await mac.apps.toFront(demo.pid);
});
test("keys: never into a password box", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus secret");
  await sleep(200);
  await assert.rejects(mac.keys("a", { app: demo.pid }), code("password"));
  await assert.rejects(mac.type("abc", { app: demo.pid }), code("password"));
  assert.equal((await demo.do("focus pad")).secretUntouched, true);
});

test("keys: not into Spotlight, although the app below still counts as in front", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus pad");
  const front = async () => (await mac.apps.front())?.pid === demo.pid;
  await mac.keys("cmd+space", { app: demo.pid });
  await sleep(900);
  let got = await mac.keys("a", { app: demo.pid }).catch((e) => e.code);
  assert.equal(await front(), true);
  if (got.status) out("      note: Cmd+Space opens nothing on this Mac");
  else assert.equal(got, "not_in_front");
  escAsTheUser();
  await sleep(600);
  demo.clear();
  got = await timed("keys again", () => mac.keys("b", { app: demo.pid }));
  assert.equal(got.status, "done");
  await demo.wait((e) => e.pad === "key" && e.characters === "b");
});
test("type: stops before a password box that Tab leads to", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus name");
  const r = await mac.type("anna\tsecret", { app: demo.pid });
  assert.deepEqual([r.status, r.code], ["unsure", "password"]);
  const s = await demo.do("state");
  assert.equal(s.name, "anna");
  assert.equal(s.secretUntouched, true);
  await demo.do("focus pad");
});

// Stopping
test("releaseAll: at any moment, no button and no key stays down", async () => {
  await mac.apps.toFront(demo.pid);
  await see();
  const pad = { x: view.window.x + 60, y: view.window.y + 440, app: demo.pid };
  for (let i = 0; i < 24; i++) {
    const step =
      i % 3 === 0
        ? mac.keys("cmd+shift+j", { app: demo.pid, times: 20 })
        : mac.pointer({
            kind: i % 3 === 1 ? "drag" : "double_click",
            ...pad,
            x2: pad.x + 90,
            y2: pad.y,
            keys: ["shift"],
          });
    await sleep(5 + ((i * 37) % 130));
    await mac.releaseAll();
    await step.catch(() => {});
    await sleep(40);
    const s = await demo.do("state");
    assert.deepEqual([s.buttons, s.modifiers], [0, 0], `round ${i}`);
  }
});
test("releaseAll: stops typing at once, and nothing stays pressed", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus pad");
  demo.clear();
  const typing = mac.type("x".repeat(400), { app: demo.pid });
  for (let i = 0; demo.seen.length < 6 && i < 200; i++) await sleep(10); // a busy Mac types slowly
  await timed("releaseAll", () => mac.releaseAll());
  const r = await typing;
  assert.deepEqual([r.status, r.code], ["unsure", "stopped"]);
  await sleep(100);
  const n = demo.seen.length;
  await sleep(400);
  assert.ok(n > 5 && n < 200, `${n} keys`);
  assert.equal(demo.seen.length, n);
});
test("releaseAll: a stopped drag goes back to where it began", async () => {
  await see();
  const pad = { x: view.window.x + 60, y: view.window.y + 440 };
  demo.clear();
  const drag = mac.pointer({
    kind: "drag",
    ...pad,
    app: demo.pid,
    x2: pad.x + 200,
    y2: pad.y,
  });
  await demo.wait((e) => e.pad === "down");
  await sleep(200);
  await mac.releaseAll();
  assert.equal((await drag).code, "stopped");
  const a = await demo.wait((e) => e.pad === "down");
  const b = await demo.wait((e) => e.pad === "up");
  assert.ok(Math.abs(a.x - b.x) <= 1, `${a.x} to ${b.x}`);
});
test("pauseWindow: a click stops, and the keyboard stays where it was", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus pad");
  await see();
  const got = [];
  const off = mac.on("pauseWindow", (e) =>
    got.push({ ...e, late: Date.now() - e.at }),
  );
  const w = await mac.pauseWindow.show({ x: 60, y: 120 });
  await sleep(300);
  assert.equal((await mac.pauseWindow.show()).x, 60); // stays where it is
  demo.clear();
  const typing = mac.type("y".repeat(400), { app: demo.pid });
  await sleep(300);
  clickAsTheUser({ x: w.x + 40, y: w.y + 26 });
  assert.equal((await typing).code, "stopped");
  assert.equal(got[0].button, "main");
  assert.ok(got[0].late < 100, `${got[0].late} ms`);
  assert.equal((await demo.do("state")).active, true);
  demo.clear();
  await mac.keys("z", { app: demo.pid });
  assert.equal((await demo.wait((e) => e.pad === "key")).characters, "z");
  off();
});
test("pauseWindow: steps aside when Isaac has to click under it", async () => {
  await mac.apps.toFront(demo.pid);
  await see();
  const p = { x: view.window.x + 170, y: view.window.y + 440 };
  await mac.pauseWindow.show({ x: p.x - 50, y: p.y - 26 });
  await sleep(200);
  demo.clear();
  await mac.pointer({ kind: "click", ...p, app: demo.pid });
  await demo.wait((e) => e.pad === "down");
});
test("hotkeys: Esc stops, also at a password box, and Isaac's own Esc does not", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus pad");
  const got = [];
  const off = mac.on("hotkey", (e) => got.push(e));
  await mac.hotkeys.register("stop", "esc", { halts: true });
  demo.clear();
  await mac.keys("esc", { app: demo.pid });
  await demo.wait((e) => e.pad === "key" && e.code === 53);
  assert.equal(got.length, 0);
  const typing = mac.type("w".repeat(400), { app: demo.pid });
  await sleep(300);
  escAsTheUser();
  assert.equal((await typing).code, "stopped");
  await sleep(100);
  assert.deepEqual(
    got.map((e) => e.phase),
    ["down", "up"],
  );
  await demo.do("focus secret");
  await sleep(200);
  escAsTheUser();
  await sleep(200);
  assert.equal(got.length, 4);
  assert.equal(await mac.hotkeys.release("stop"), true);
  escAsTheUser();
  await sleep(200);
  assert.equal(got.length, 4);
  await assert.rejects(mac.hotkeys.register("x", "a"), code("bad_request"));
  off();
});

// Windows, tabs, and noticing the user
test("read: while a dialog closes, the window behind it", async () => {
  const wrong = [];
  for (let i = 0; i < 4; i++) {
    await demo.do("question");
    await sleep(600);
    demo.say("no question");
    for (const end = Date.now() + 900; Date.now() < end;)
      await mac
        .read(demo.pid, { budgetMs: 300 })
        .catch((error) => wrong.push(`${error.code} ${error.message}`));
  }
  assert.deepEqual(wrong, []);
});
test("windows: listed, arranged, put back, minimized", async () => {
  await see();
  const all = await mac.windows.list();
  assert.ok(
    all.some((w) => w.pid === demo.pid && w.title === "Isaac demo window"),
  );
  assert.ok(!all.some((w) => w.pid === process.pid));
  // Small ones and those above the normal windows are there too, each with its layer.
  await demo.do("cover");
  await sleep(300);
  const over = (await mac.windows.list()).filter((w) => w.pid === demo.pid);
  assert.deepEqual(
    over.map((w) => [w.layer, w.h > 40]),
    [
      [3, true],
      [3, false],
      [0, true],
    ],
  );
  await demo.do("uncover");
  // What macOS lays over the whole screen is see-through and hides nothing. While a
  // notification shows, only the part with its card counts.
  for (const w of all.filter((w) => /^Notification Cent/.test(w.app)))
    out(`note  a notification covers ${[w.x, w.y, w.w, w.h]}`);
  const { x, y } = view.window;
  for (const w of all)
    if (w.layer > 0 && w.x <= x && w.y <= 0 && w.w > 1500 && w.h > 900)
      assert.equal(w.clear, true, w.app);
  const [w] = await mac.windows.list(demo.pid);
  const left = await timed("windows.arrange", () =>
    mac.windows.arrange({ ref: w.ref, how: "left" }),
  );
  assert.equal(left.status, "done");
  assert.ok(left.now.x < 5 && left.now.w > 600, JSON.stringify(left.now));
  const back = await mac.windows.arrange({ app: demo.pid, to: left.before });
  assert.deepEqual(back.now, left.before);
  await mac.windows.arrange({ ref: w.ref, how: "minimize" });
  assert.equal((await mac.windows.list(demo.pid))[0].minimized, true);
  await mac.windows.arrange({ ref: w.ref, how: "restore" });
  assert.equal((await mac.windows.list(demo.pid))[0].minimized, undefined);
  // The same window under another title.
  await demo.do("other title");
  const [now] = await mac.windows.list(demo.pid);
  assert.deepEqual([now.title, now.ref], ["Another title", w.ref]);
  await mac.windows.arrange({ ref: w.ref, to: left.before });
  await demo.do("first title");
  await demo.do("fixed");
  await assert.rejects(
    mac.windows.arrange({ ref: w.ref, how: "minimize" }),
    code("not_available"),
  );
  await assert.rejects(
    mac.windows.arrange({ ref: w.ref, how: "up" }),
    code("bad_request"),
  );
  await assert.rejects(
    mac.windows.arrange({ ref: w.ref, to: { x: 90000, y: 0, w: 9, h: 9 } }),
    code("bad_request"),
  );
});
test("tabs: listed and switched", async () => {
  const [a, b] = await mac.tabs.list(demo.pid);
  assert.deepEqual(
    [a.title, a.selected, b.title, b.selected],
    ["First tab", true, "Second tab", false],
  );
  await mac.tabs.switch(b.ref);
  await sleep(150);
  assert.deepEqual(
    (await mac.tabs.list(demo.pid)).map((t) => t.selected),
    [false, true],
  );
});
test("listenKeys: notices the user, not Isaac, and never which key", async () => {
  await mac.apps.toFront(demo.pid);
  await demo.do("focus pad");
  await see();
  const pad = { x: view.window.x + 170, y: view.window.y + 440 };
  const got = [];
  const off = mac.on("user", (e) => got.push(e));
  await mac.listenKeys(true);
  await sleep(200);
  got.length = 0;
  await mac.pointer({ kind: "click", ...pad, app: demo.pid });
  await mac.keys("a", { app: demo.pid });
  await sleep(200);
  assert.deepEqual(
    got.map((e) => e.what),
    [],
  );
  clickAsTheUser(pad);
  escAsTheUser();
  await sleep(600);
  assert.ok(
    got.some((e) => e.what === "click") && got.some((e) => e.what === "key"),
  );
  assert.ok(
    got.every((e) => Object.keys(e).sort().join() === "app,at,event,what"),
  );
  const { pid, name } = got.find((e) => e.what === "click").app;
  assert.deepEqual([pid, name], [demo.pid, "demo"]);
  assert.equal(got.find((e) => e.what === "key").app.pid, demo.pid);

  // Keys that can be a shortcut on their own. No letter is ever told.
  const keys = [];
  const offKeys = mac.on("key", (e) => keys.push(e));
  const pressed = async (...codes) => {
    keys.length = 0;
    user("--keys", ...codes);
    await sleep(600);
    return keys.map((e) => [e.key, e.down, e.alone]);
  };
  for (const [name, k] of [
    ["cmd", 55],
    ["ctrl", 59],
    ["shift", 56],
    ["leftOption", 58],
    ["rightOption", 61],
  ])
    assert.deepEqual(await pressed(k), [
      [name, true, undefined],
      [name, false, true],
    ]);
  assert.deepEqual(await pressed(58, 0), [
    ["leftOption", true, undefined],
    ["leftOption", false, false],
  ]);
  assert.deepEqual(await pressed(56, 58), [
    ["shift", true, undefined],
    ["leftOption", true, undefined],
    ["leftOption", false, false],
    ["shift", false, false],
  ]);
  offKeys();
  // The user types in Isaac's own bar, while another app stays in front.
  await mac.apps.toFront(demo.pid);
  const bar = new BrowserWindow({
    ...{ x: 500, y: 100, width: 200, height: 80 },
    ...{ type: "panel", frame: false, alwaysOnTop: true },
  });
  bar.focus();
  await sleep(400);
  got.length = 0;
  escAsTheUser();
  await sleep(500);
  assert.equal(got.find((e) => e.what === "key").app.pid, process.pid);
  bar.destroy();
  await mac.listenKeys(false);
  got.length = 0;
  clickAsTheUser(pad);
  await sleep(300);
  assert.equal(got.length, 0);
  off();
});
test("lockState: not locked now", async () => {
  assert.equal((await mac.lockState()).locked, false);
});

test("stop: says so when a service got away, and leaves it alone", async () => {
  const start = async (args) => {
    const run = await mac.program.start({ program: "/usr/bin/perl", args });
    const pid = new Promise((r) => run.on((_, text) => r(Number(text))));
    return { run, pid };
  };
  const calm = await start(["-e", '$|=1; print "$$\\n"; sleep 60']);
  await calm.pid;
  // Independent in two steps, like a classic service.
  const service = await start([
    "-e",
    'use POSIX; $|=1; if(fork){exit} POSIX::setsid(); if(fork){exit} print "$$\\n"; close STDOUT; close STDERR; sleep 60',
  ]);
  const pid = await service.pid;
  await service.run.done;
  await sleep(400);
  const got = await mac.program.stop(service.run);
  const there = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  // Sometimes it is seen in time, and then it is really ended.
  if (there()) {
    out("      note: the service got away");
    assert.deepEqual(got, {
      status: "unsure",
      stopped: 0,
      running: 1,
      others: ["perl"],
    });
    process.kill(pid);
    await sleep(100);
  } else assert.equal(got.status, "done");
  // The other one still runs and is no stranger. Afterwards nothing is left.
  assert.deepEqual(await mac.program.stop(service.run), {
    status: "done",
    stopped: 0,
    running: 0,
  });
  assert.deepEqual(await mac.program.stop(calm.run), {
    status: "done",
    stopped: 1,
    running: 0,
  });
});
test("quitting: nothing pressed, the clipboard back, no program left", async () => {
  const clipboard = () => execFileSync("/usr/bin/pbpaste").toString("base64");
  if (!clipboard())
    out("      note: the clipboard has no text, so it proves nothing about it");
  for (const how of ["quit", "exit", "SIGTERM"]) {
    for (const what of ["drag", "paste"]) {
      await mac.apps.toFront(demo.pid);
      await demo.do("focus pad");
      const before = clipboard();
      if (what === "paste") await demo.do("slow paste");
      const mark = `98${process.pid}.${Date.now() % 100000}`;
      const p = spawn(
        process.execPath,
        [
          `--child=${what}`,
          `--how=${how}`,
          `--demo=${demo.pid}`,
          `--mark=${mark}`,
          `--out=${arg("out")}.none`,
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      const said = await new Promise((r) =>
        p.stdout.on("data", (d) => /busy|failed/.test(d) && r(String(d))),
      );
      assert.match(said, /busy/);
      if (how === "SIGTERM") p.kill();
      await new Promise((r) =>
        (p.exitCode ?? p.signalCode) === null ? p.on("exit", r) : r(),
      );
      await sleep(what === "paste" ? 1500 : 300);
      const s = await demo.do("state");
      assert.deepEqual(
        [s.buttons, s.modifiers],
        [0, 0],
        `${how} during ${what}`,
      );
      assert.ok(
        clipboard() === before,
        `the clipboard changed: ${how} during ${what}`,
      ); // never print it
      assert.throws(
        () => execFileSync("/usr/bin/pgrep", ["-f", `^/bin/sleep ${mark}`]),
        { status: 1 },
        `${how} during ${what}`,
      );
    }
  }
});
/** A web page in a program of its own. Its table head and wrapped button come twice from the browser. */
async function web() {
  const on = (name) => `onclick="document.title='pressed ${name}'"`;
  const html = `<title>Page</title><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui}button{height:30px}
    div,table{position:absolute;left:20px}[role=listbox] *{position:static}</style>
    <div style="top:10px"><button>Under the bar</button></div>
    <div style="top:0;left:0;width:100%;height:50px;background:#cde">A bar on top</div>
    <table style="top:70px;left:330px"><thead><tr><th><button ${on("Total")}>Total</button></th></tr></thead><tbody>${"<tr><td>12</td></tr>".repeat(40)}</tbody></table>
    <table cellspacing="0" style="top:70px;left:200px"><tr><td ${on("Cell")}>Cell</td></tr></table>
    <div role="listbox" aria-label="Colour" style="top:110px;left:200px"><div role="option" ${on("Red")}>Red</div><div role="option">Blue</div></div>
    <div style="top:200px;left:200px"><button onclick="document.title='pressed Slide';document.querySelector('iframe').remove()">Slide</button></div>
    <div style="top:200px;left:200px;z-index:-1"><button>Slide</button></div>
    <div style="top:150px" onclick="0"><button style="display:block">Wrapped</button></div>
    <div style="top:200px"><button ${on("Free")}>Free</button></div>
    <div style="top:260px"><button>Behind</button></div>
    <div role="group" aria-label="Far away" style="top:5000px;width:200px;height:40px"><button style="position:absolute;top:-4670px">Back in the window</button></div>
    <div style="top:405px"><button>Under a list</button></div>
    <div role="combobox" aria-expanded="true" aria-label="Fruit" style="top:375px;width:120px;height:24px"><input style="width:100px"><ul role="listbox" style="position:absolute;top:24px;left:0;margin:0;width:120px;height:60px;background:#cfc"><li role="option">Apple</li></ul></div>
    <div style="top:405px;left:200px"><button>Under a menu</button></div>
    <div role="menubar" aria-label="Menus" style="top:375px;left:200px;width:120px;height:24px"><div role="menuitem" aria-expanded="true">File</div><div role="menu" aria-label="File" style="position:absolute;top:24px;left:0;width:120px;height:60px;background:#ccf"><div role="menuitem">New</div></div></div>
    <iframe src="about:blank" style="position:absolute;top:320px;left:200px;width:100px;height:40px"></iframe>
    <div role="dialog" aria-label="Question" style="top:250px;width:300px;height:60px;background:#fc9">A dialog</div>`;
  const w = new BrowserWindow({ x: 300, y: 200, width: 500, height: 520 });
  await w.loadURL(`data:text/html,${encodeURIComponent(html)}`);
  const { x, y } = w.getBounds();
  const small = { x, y, width: 50, height: 30, minWidth: 1, minHeight: 1 };
  const shy = { frame: false, focusable: false, show: false };
  new BrowserWindow({ parent: w, ...small, ...shy }).showInactive();
  process.stdout.write("ready\n");
}
/** Two pages of a slow website, one of them with a login. Their buttons tell which one it is. */
async function site() {
  const { createServer } = require("node:http");
  const page = (name, more) =>
    `<title>${name}</title><button>On ${name}</button>${more}`;
  const pages = {
    "/one": page("one", "<ul>" + "<li>Line</li>".repeat(300) + "</ul>"),
    "/two": page("two", "<ul>" + "<li>Line</li>".repeat(300) + "</ul>"),
    // Another website inside of it, as a shop has its payment.
    "/pay": page(
      "pay",
      '<input type="password"><button>Confirm transfer</button><input aria-label="Security code"><iframe src="" width="300" height="80"></iframe><script>document.querySelector("iframe").src = `http://localhost:${location.port}/one`</script>',
    ),
    "/login": page(
      "login",
      '<input id="user_name"><input id="loginPassword"><input type="password">',
    ),
  };
  const server = createServer((request, response) => {
    // The head comes first and the rest later, as on a real one.
    const body = pages[request.url] ?? "";
    response.writeHead(200, { "content-type": "text/html" });
    response.write(body.slice(0, 20));
    setTimeout(() => response.end(body.slice(20)), 150);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${server.address().port}`;
  const w = new BrowserWindow({ x: 300, y: 200, width: 500, height: 400 });
  process.stdin.on("data", async (line) => {
    const where = String(line).trim();
    const [how, to] = where.split(" ");
    // As web apps do it: a new address without a new page, alone or with something new in it.
    if (to)
      await w.webContents.executeJavaScript(
        `history.pushState({}, "", "${to}"); if ("${how}" === "change") document.querySelector("li").textContent = "New"; 0`,
      );
    else await w.loadURL(at + where);
    process.stdout.write(`at ${where}\n`);
  });
  process.stdin.on("end", () => app.exit(0));
  process.stdout.write("ready\n");
}
/** Isaac's real question, with the keyboard as for people who use VoiceOver. It says what was answered. */
async function asking() {
  const { createQuestionWindow } = require("./lib/isaac/hands/question-window");
  const { themeCss } = require("./lib/isaac/show/design/themes");
  const open = createQuestionWindow({
    everywhere: () => {},
    dress: ({ webContents }) =>
      webContents.on("did-finish-load", () =>
        webContents.insertCSS(themeCss("graphite")),
      ),
    byKeyboard: () => true,
    tr: (text, more = {}) => text.replace(/\{(\w+)\}/g, (_, k) => more[k]),
  });
  const ask = {
    kind: "delete",
    app: "demo",
    target: "Key A",
    content: "",
    receipt: [],
    answers: "click_or_voice",
    sayWord: "delete",
  };
  open(ask, {
    onShown: () => process.stdout.write("ready\n"),
    onFailed: (error) => process.stdout.write(`failed ${error.message}\n`),
    onAnswer: ({ answer }) => process.stdout.write(`answer ${answer}\n`),
  });
}
/** Another Isaac that is busy with something when it ends. */
async function child() {
  const lib = load();
  const app_ = Number(arg("demo"));
  await lib.program.start({ program: "/bin/sleep", args: [arg("mark")] });
  const v = await lib.read(app_, { budgetMs: 1500 });
  if (arg("child") === "drag") {
    const from = { x: v.window.x + 60, y: v.window.y + 440 };
    lib.pointer({
      kind: "drag",
      ...from,
      app: app_,
      x2: from.x + 200,
      y2: from.y,
      keys: ["shift"],
    });
    await sleep(250);
  } else {
    lib.setText(
      v.controls.find((c) => c.near === "Stubborn").ref,
      "from a child",
      { paste: true },
    );
    await sleep(1100); // the demo hangs for 1.2 s from the moment it gets Cmd+V
  }
  process.stdout.write("busy\n");
  if (arg("how") === "quit") app.quit();
  if (arg("how") === "exit") app.exit(0);
}

// Pictures
const { nativeImage } = require("electron");
function pixel(shot, x, y) {
  const i = nativeImage.createFromBuffer(shot.picture);
  const { width, height } = i.getSize();
  const px = Math.round(((x - shot.area.x) / shot.area.w) * width);
  const py = Math.round(((y - shot.area.y) / shot.area.h) * height);
  const at = (py * width + px) * 4;
  return [...i.toBitmap().subarray(at, at + 3)].reverse();
}
test("capture: covers what is asked, leaves out Isaac's own windows", async () => {
  await mac.pauseWindow.hide();
  await mac.apps.toFront(demo.pid);
  await see();
  const p = middle(the("Password"));
  const w = new BrowserWindow({
    x: view.window.x + 350,
    y: view.window.y + 100,
    width: 200,
    height: 120,
    frame: false,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    backgroundColor: "#ff00cc",
  });
  w.showInactive();
  await sleep(600);
  const area = (({ x, y, w, h }) => ({ x, y, w, h }))(view.window);
  const mask = [(({ x, y, w, h }) => ({ x, y, w, h }))(the("Password"))];
  const shot = await timed("capture a window", () =>
    mac.capture({ area, mask }),
  );
  await timed("capture the screen", () => mac.capture());
  const both = await mac.capture({ area, withoutIsaac: false });
  const spot = [view.window.x + 450, view.window.y + 160];
  w.destroy();
  assert.ok(pixel(shot, p.x, p.y).every((v) => v < 30));
  assert.ok(pixel(both, p.x, p.y).some((v) => v > 30));
  assert.ok(pixel(both, ...spot)[0] > 200 && pixel(both, ...spot)[1] < 80);
  assert.ok(!(pixel(shot, ...spot)[0] > 200 && pixel(shot, ...spot)[1] < 80));
});
test("capture and read: a password manager's window is never seen", async () => {
  // A little bigger than the other one, so it can hide it completely.
  await see();
  await mac.windows.arrange({
    app: demo.pid,
    to: {
      x: view.window.x,
      y: view.window.y - 30,
      w: view.window.w + 30,
      h: view.window.h + 40,
    },
  });
  await see();
  const area = (({ x, y, w, h }) => ({ x, y, w, h }))(view.window);
  const others = (await mac.capture({ area })).hidden; // such as a macOS question that is still open
  // The demo program under another name, which is one of those Isaac never touches.
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "isaac-"));
  const file = path.join(dir, "1Password");
  fs.copyFileSync(path.join(process.resourcesPath, "demo"), file);
  const p = spawn(file, [], { stdio: ["pipe", "pipe", "ignore"] });
  try {
    await new Promise((r) => p.stdout.once("data", r));
    p.stdin.write("float\n");
    await sleep(700);
    const shot = await mac.capture({ area });
    assert.equal(shot.hidden, others + 1);
    assert.ok(
      pixel(shot, area.x + area.w / 2, area.y + area.h / 2).every(
        (v) => v < 30,
      ),
    );
    await assert.rejects(mac.read(p.pid), code("refused"));
    await assert.rejects(
      mac.pointer({
        kind: "move",
        x: area.x + 200,
        y: area.y + 200,
        app: p.pid,
      }),
      code("refused"),
    );
    p.stdin.write("sink\n"); // now it is behind
    const t = performance.now();
    while ((await mac.capture({ area })).hidden > others) {
      if (performance.now() - t > 3000)
        throw new Error("still black, although nothing of it can be seen");
      await sleep(100);
    }
    (times["window behind another one"] ??= []).push(performance.now() - t);
  } finally {
    p.kill();
    fs.rmSync(dir, { recursive: true });
    await sleep(300);
  }
});
test("findWords: the place it finds is the place to click", async () => {
  // The first time after an update of macOS this takes a minute.
  for (let i = 0; !(await mac.prepareWords()) && i < 60; i++) await sleep(1000);
  await see();
  const area = (({ x, y, w, h }) => ({ x, y, w, h }))(view.window);
  const hits = await timed("findWords in a window", () =>
    mac.findWords("count up", area),
  );
  assert.equal(hits.length, 1);
  const a = middle(hits[0]);
  const b = middle(the("Count up"));
  assert.ok(Math.abs(a.x - b.x) < 6 && Math.abs(a.y - b.y) < 6);
  demo.clear();
  await mac.pointer({ kind: "click", ...a, app: demo.pid });
  await demo.wait((x) => x.counter && !x.state);
});

test("an app that hangs after a paste frees the mouse and the keyboard in time", async () => {
  const other = new Demo();
  await other.wait((x) => x.ready, 5000);
  await sleep(500);
  const v = await mac.read(other.pid, { budgetMs: 1500 });
  const box = v.controls.find(
    (c) => c.near === "Stubborn" && c.role === "text box",
  ).ref;
  await other.do("hang after paste");
  const t = performance.now();
  await mac.setText(box, "hello", { paste: true });
  await mac
    .pointer({ kind: "move", x: 5, y: 500, app: demo.pid })
    .catch(() => {});
  assert.ok(performance.now() - t < 5400, `${performance.now() - t} ms`);
  other.p.kill();
  await sleep(300);
});

// Last, because it leaves the first demo window hanging for a while
test("an app that hangs holds up only itself", async () => {
  await see();
  const button = the("Count up").ref;
  const other = new Demo();
  await other.wait((x) => x.ready, 5000);
  await sleep(300);
  demo.say("hang");
  await demo.wait((x) => x.hanging);
  const t = performance.now();
  const stuck = mac.read(demo.pid).then(
    () => "answered",
    (e) => e.code,
  );
  const pressed = mac.press(button).then(
    (r) => r.status,
    (e) => e.code,
  );
  const v = await timed("read while another app hangs", () =>
    mac.read(other.pid),
  );
  assert.ok(v.controls.length > 5);
  assert.equal(await stuck, "timeout");
  assert.ok(["timeout", "unsure"].includes(await pressed));
  assert.ok(performance.now() - t < 5000);
  other.p.kill();
});

/** Real events without Isaac's mark, as if they came from the user. Sent by a small program of its own. */
function user(...args) {
  const p = spawn(path.join(process.resourcesPath, "demo"), args, {
    stdio: "ignore",
  });
  return new Promise((done) => p.on("exit", done));
}

async function withSite(work, child = "site") {
  const p = spawn(process.execPath, ["--child=" + child], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const said = (what) =>
    new Promise((done) => {
      const hear = (d) => {
        if (!String(d).includes(what)) return;
        p.stdout.off("data", hear);
        done();
      };
      p.stdout.on("data", hear);
    });
  try {
    await said("ready");
    await work(
      p.pid,
      (where) => {
        const there = said("at " + where);
        p.stdin.write(where + "\n");
        return there;
      },
      p,
    );
  } finally {
    p.kill();
  }
}
test("site: a password box that only its id gives away", async () => {
  await withSite(async (pid, go) => {
    await go("/login");
    await sleep(800);
    const v = await mac.read(pid, { budgetMs: 2000 });
    const roles = v.controls.map((c) => c.role).filter((r) => / box$/.test(r));
    assert.deepEqual(roles, ["text box", "password box", "password box"]);
    assert.ok(!JSON.stringify(v).includes("loginPassword"));
  });
});
test("site: the watching says on which website, and keeps what follows a login", async () => {
  await withSite(async (pid, go) => {
    await go("/pay");
    await mac.apps.toFront(pid);
    await sleep(1200);
    const v = await mac.read(pid, { budgetMs: 2000 });
    const at = (name, role = "button") => {
      const c = v.controls.find((c) => c.name === name && c.role === role);
      assert.ok(c, `${role} ${name}`);
      return c;
    };
    const got = [];
    await mac.watch.start((s) => got.push(s));
    await sleep(500);
    try {
      await hand(v.controls.find((c) => c.role === "password box"));
      for (const k of [H, I]) await user("--keys", k);
      await hand(at("Confirm transfer"));
      await hand(at("Security code", "text box"));
      for (const k of [H, I]) await user("--keys", k);
      await hand(at("On one"));
      await sleep(1700);
    } finally {
      await mac.watch.stop();
    }
    const steps = got.filter((s) => s.action !== "open_app");
    const site = steps[0]?.site;
    assert.match(site ?? "", /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.deepEqual(
      steps.map((s) => [s.action, s.target?.name, s.text, s.site]),
      [
        ["sign_in", undefined, undefined, site],
        ["press", "Confirm transfer", undefined, site],
        ["fill", "Security code", undefined, site],
        ["press", "On one", undefined, site],
      ],
    );
  });
});
test("site: the address is the one of the page that was read", async () => {
  await withSite(async (pid, go) => {
    await go("/one");
    await sleep(800);
    await mac.read(pid, { budgetMs: 2000 });
    const last = (u) => u?.split("/").pop();
    const count = {};
    const wrong = [];
    for (let i = 0; i < 12; i++) {
      let there = false;
      const going = go(i % 2 ? "/one" : "/two")
        .then(() => sleep(250))
        .then(() => (there = true));
      while (!there) {
        // In this order, as Eyes does it.
        const v = await mac.read(pid, { budgetMs: 400 }).catch(() => null);
        const at = await mac.page.address(pid).catch(() => null);
        if (!v) continue;
        const on = v.controls.find((c) => /^On (one|two)$/.test(c.name))?.name;
        const area =
          v.webAreas?.map((a) => last(a.url)).join() ?? "nobody knows";
        const seen = `${on ? "a button" : "no button"}, web ${v.web}, ${v.complete ? "complete" : "not complete"}, ${on ? (on === "On " + area ? "its own area" : "ANOTHER AREA") : `area “${area && "some"}”`}, address ${!at ? "none" : last(at.url) === area ? "same" : "later"}`;
        count[seen] = (count[seen] ?? 0) + 1;
        if (on && on !== "On " + area) wrong.push(seen);
      }
      await going;
    }
    out(`note  ${JSON.stringify(count)}`);
    assert.deepEqual(wrong, []);
    for (const how of ["push", "change"]) {
      await go(`${how} /${how}ed`);
      const from = performance.now();
      const seen = async () =>
        (await mac.page.address(pid))?.url.endsWith(`/${how}ed`);
      while (!(await seen()) && performance.now() - from < 1500)
        await sleep(10);
      const ms = Math.round(performance.now() - from);
      out(
        `note  a new address by ${how}: ${ms < 1500 ? ms + " ms" : "never told"}`,
      );
      if (how === "change") assert.ok(ms < 1500);
    }
  });
});

test("question: the press of a screen reader never allows, a mouse does", async () => {
  await withSite(async (pid, _go, p) => {
    const answers = [];
    p.stdout.on("data", (d) =>
      answers.push(...(String(d).match(/answer \w+/g) ?? [])),
    );
    let v;
    const button = (name) => v.controls.find((c) => c.name === name);
    for (let i = 0; i < 20 && !(v && button("Allow once")); i++) {
      await sleep(200);
      v = await mac.read(pid, { budgetMs: 2000 });
    }
    await sleep(600);
    v = await mac.read(pid, { budgetMs: 2000 });
    assert.equal(button("Allow once").state?.disabled, undefined);
    // This is what VoiceOver does with Control, Option and Space.
    for (let i = 0; i < 3; i++) await mac.press(button("Allow once").ref);
    await sleep(500);
    assert.deepEqual(answers, []);
    await mac.press(button("Don’t allow").ref);
    await sleep(500);
    assert.deepEqual(answers, ["answer no"]);
    await hand(button("Allow once"));
    await sleep(500);
    assert.deepEqual(answers, ["answer no", "answer yes"]);
  }, "asking");
});

// Watching for a recording. Only steps in the demo windows are looked at. Others are counted, never shown.
async function watched(work, { finish = false } = {}) {
  await mac.apps.toFront(demo.pid);
  await sleep(300);
  const got = [];
  let elsewhere = 0;
  await mac.watch.start((s) => (s.app === "demo" ? got.push(s) : elsewhere++));
  try {
    await sleep(500);
    await work(got);
    if (!finish) await sleep(1700);
    await mac.watch.stop({ finish });
  } finally {
    await mac.watch.stop();
  }
  assert.equal(elsewhere, 0, "steps in other apps");
  return got
    .filter((s) => s.action !== "open_app")
    .map(({ at, app, window, ...s }) => {
      assert.ok(Math.abs(Date.now() - at) < 30000);
      assert.equal(window, "Isaac demo window");
      return s;
    });
}
const hand = (c, ...more) => {
  const { x, y } = middle(c);
  return user("--hand", x, y, ...more);
};
const H = 4;
const I = 34;
test("watch: a button", async () => {
  await see();
  const got = await watched(() => hand(the("Count up")));
  assert.equal(got.length, 1, JSON.stringify(got));
  // The new counter is only words, which a repeat doesn't see.
  assert.deepEqual(got, [
    { target: { role: "button", name: "Count up" }, action: "press" },
  ]);
});
test("watch: a click into a box and the typing are one step", async () => {
  await see();
  await mac.setText(the("Your name", "text box").ref, ""); // an earlier test wrote there
  const got = await watched(
    async () => {
      await hand(the("Your name", "text box"));
      for (const k of [H, I]) await user("--keys", k);
      await sleep(200);
    },
    { finish: true },
  );
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.equal(got[0].action, "fill");
  assert.equal(got[0].text, "hi");
  assert.equal(got[0].target.near, "Your name");
});
test("watch: a password box leaves only the step sign_in", async () => {
  await see();
  const got = await watched(async () => {
    await hand(the("Password", "password box"));
    for (const k of [H, I, 36]) await user("--keys", k);
    await demo.do("focus name");
  });
  assert.deepEqual(got, [{ action: "sign_in" }]);
  await demo.do("focus secret");
  const byKeys = await watched(async () => {
    for (const k of [H, I]) await user("--keys", k);
    await sleep(1200);
  });
  assert.deepEqual(byKeys, [{ action: "sign_in" }]);
});
test("watch: a click into a box without typing is a click", async () => {
  await see();
  const got = await watched(async () => {
    await hand(the("Your name", "text box"));
    await hand(the("Remember me"));
  });
  assert.deepEqual(
    got.map((s) => [s.action, s.target.role]),
    [
      ["press", "text box"],
      ["press", "checkbox"],
    ],
  );
});
test("watch: an item of the menu bar, with the way to it", async () => {
  const got = await watched(() =>
    user("--menu", demo.pid, "Count", "Up Once…"),
  );
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.equal(got[0].action, "choose_menu");
  assert.deepEqual(got[0].path, ["Count", "Up Once…"]);
});
test("watch: Return in a box with several lines, also when it comes at once", async () => {
  const RETURN = 36;
  const after = async (how, ...keys) => {
    await demo.do(how);
    const got = await watched(
      async () => {
        await user("--keys", ...keys);
        await sleep(400);
      },
      { finish: true },
    );
    return got.map((s) => [s.action, s.text]);
  };
  // Nobody may have seen the words in time. Then the step has none.
  const [first, second, ...more] = await after("chat", H, I, RETURN);
  assert.equal(first?.[0], "fill");
  assert.ok([undefined, "hi"].includes(first[1]), first[1]);
  assert.deepEqual([second, more], [["press_keys", "return"], []]);
  // The next message begins before anybody could look.
  for (const [action, text] of await after("chat", H, I, RETURN, H))
    assert.ok(action !== "fill" || [undefined, "hi"].includes(text), text);
  const lines = await after("no chat", H, RETURN, I);
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.ok([undefined, "h\ni"].includes(lines[0][1]), lines[0][1]);
});
test("watch: a command belongs to the app it was for, however late it is looked at", async () => {
  await withSite(async (pid, go) => {
    await go("/pay");
    await mac.apps.toFront(pid);
    await sleep(1200);
    const v = await mac.read(pid, { budgetMs: 2000 });
    const button = v.controls.find((c) => c.name === "On one");
    await mac.apps.toFront(demo.pid);
    await demo.do("focus pad");
    const got = [];
    await mac.watch.start((s) => got.push(s));
    await sleep(500);
    demo.clear();
    demo.say("hang"); // asking it takes long now, and the rest waits
    await demo.wait((x) => x.hanging);
    await user("--keys", H);
    await user("--keys", 55, 1);
    await user("--click", ...Object.values(middle(button)).slice(0, 2));
    await demo.wait((x) => x.hanging === false, 9000);
    await sleep(2500);
    await mac.watch.stop();
    const keys = got.filter((s) => s.text === "cmd+s");
    out(`note  steps: ${got.map((s) => [s.app, s.action].join(" "))}`);
    assert.deepEqual(
      keys.map((s) => s.app),
      ["demo"],
    );
  });
});
test("watch: a notification is no step in what lies under it", async () => {
  spawn("/usr/bin/osascript", [
    "-e",
    'display notification "Only a test" with title "Isaac Test"',
  ]);
  let card;
  for (let i = 0; i < 30 && !card; i++) {
    await sleep(100);
    card = (await mac.windows.list()).find((w) =>
      /^Notification Cent/.test(w.app),
    );
  }
  if (!card) return out("note  no notification showed, so not tested");
  await sleep(600);
  const at = { x: card.x + card.w / 2, y: card.y + card.h / 2 };
  const steps = []; // whose windows are there is nobody's business
  await mac.watch.start((s) => steps.push(s.action));
  await sleep(300);
  await user("--right", at.x, at.y); // a left click would open an app
  await sleep(1700);
  await mac.watch.stop();
  assert.deepEqual(steps, []);
});
test("watch: keys that do something, and never single letters", async () => {
  await demo.do("focus pad");
  const got = await watched(async () => {
    await user("--keys", 55, 1);
    await sleep(300);
    for (const k of [H, I]) await user("--keys", k);
  });
  assert.deepEqual(
    got.map(({ action, text }) => [action, text]),
    [
      ["press_keys", "cmd+s"],
      ["press_keys", undefined],
    ],
  );
});
test("watch: two equal buttons are told apart by their row", async () => {
  await see();
  const one = view.controls.filter(
    (c) => c.role === "button" && c.name === "Delete",
  );
  assert.equal(one.length, 2);
  const got = await watched(() => hand(one[1]));
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.equal(got[0].target.name, "Delete");
  assert.equal(got[0].target.near, one[1].near);
  assert.ok(one[1].near && one[0].near !== one[1].near);
});
test("watch: a quick click is right or has no name, a double click is one step", async () => {
  await see();
  const quick = await watched(() => clickAsTheUser(middle(the("Count up"))));
  assert.equal(quick.length, 1, JSON.stringify(quick));
  assert.ok(!quick[0].target || quick[0].target.name === "Count up");
  out(`note  a quick click ${quick[0].target ? "had" : "had no"} name`);
  const pad = { x: view.window.x + 170, y: view.window.y + 440 };
  const twice = await watched(() => user("--hand", pad.x, pad.y, 2));
  assert.deepEqual(
    twice.map((s) => s.action),
    ["double_click"],
  );
});
test("watch: Isaac's own hands and windows are never told", async () => {
  await see();
  const own = new BrowserWindow({
    ...{ x: 700, y: 100, width: 200, height: 120, show: false },
  });
  own.showInactive();
  await sleep(300);
  const got = await watched(async () => {
    await mac.press(the("Count up").ref);
    await mac.pointer({
      ...{ kind: "click", app: demo.pid },
      ...middle(the("Remember me")),
    });
    await mac.setText(the("Your name", "text box").ref, "by Isaac");
    await user("--hand", 800, 170);
  });
  own.destroy();
  assert.deepEqual(got, []);
});
test("watch: the right mouse button, a drag and a held key", async () => {
  await see();
  const { x, y } = middle(the("Count up"));
  const right = await watched(() => user("--right", x, y));
  assert.deepEqual(
    right.map((s) => [s.action, s.target?.name]),
    [["right_click", "Count up"]],
    JSON.stringify(right),
  );
  await demo.do("focus pad");
  const pad = { x: view.window.x + 60, y: view.window.y + 440 };
  const drag = await watched(() =>
    user("--drag", pad.x, pad.y, pad.x + 150, pad.y),
  );
  assert.deepEqual(
    drag.map((s) => s.action),
    ["drag"],
  );
  const held = await watched(() => user("--held", 125));
  assert.deepEqual(
    held.map((s) => [s.action, s.text]),
    [["press_keys", "down"]],
  );
});
test("watch: a name that changes under the resting mouse", async () => {
  await see();
  const up = the("Count up");
  await user("--hand", up.x + up.w / 2, up.y + up.h / 2 + 200); // away from it
  const got = await watched(async () => {
    const at = middle(up);
    await user("--move", at.x, at.y);
    await sleep(600);
    await demo.do("rename");
    await user("--click", at.x, at.y);
  });
  await demo.do("name again");
  assert.deepEqual(
    got.map((s) => [s.action, s.target?.name]),
    [["press", "Delete all"]],
  );
});
test("watch: many fast clicks", async () => {
  await see();
  const at = middle(the("Count up"));
  const fast = await watched(() => user("--clicks", at.x, at.y, 4));
  const presses = fast.filter((s) => s.target?.name === "Count up");
  const n = presses.reduce((n, s) => n + (s.action === "press" ? 1 : 2), 0);
  assert.equal(n, 4, JSON.stringify(fast.map((s) => s.action)));
});
test("watch: a start that is stopped before it began", async () => {
  await see();
  const raw = [];
  const off = mac.on("watched", (s) => raw.push(s));
  await mac.watch.start(() => {});
  demo.clear();
  demo.say("hang");
  await demo.wait((x) => x.hanging);
  for (let i = 0; i < 4; i++) await user("--keys", H); // holds up the queue
  await mac.watch.stop();
  const second = mac.watch.start(() => {});
  await sleep(100);
  await mac.watch.stop();
  await second;
  await demo.wait((x) => x.hanging === false, 9000);
  await sleep(500);
  await hand(the("Count up"));
  await sleep(1800);
  off();
  assert.deepEqual(raw, []);
});
test("watch: a command after letters that went nowhere", async () => {
  await demo.do("focus pad");
  const got = await watched(async () => {
    for (const k of [H, I]) await user("--keys", k);
    await user("--keys", 55, 51);
  });
  assert.deepEqual(
    got.map((s) => [s.action, s.text]),
    [
      ["press_keys", undefined],
      ["press_keys", "cmd+delete"],
    ],
  );
});
test("watch: an app that hangs never keeps it from stopping", async () => {
  await see();
  const raw = [];
  const off = mac.on("watched", (s) => raw.push(s));
  for (const finish of [false, true]) {
    await mac.watch.start(() => {});
    await sleep(300);
    demo.clear(); // it hung in an earlier test too
    demo.say("hang");
    await demo.wait((x) => x.hanging);
    for (let i = 0; i < 12; i++) await user("--keys", H);
    const from = performance.now();
    await mac.watch.stop({ finish }).catch(() => {});
    const ms = Math.round(performance.now() - from);
    out(`note  stop while an app hangs, finish ${finish}: ${ms} ms`);
    assert.ok(ms < (finish ? 3500 : 300), `${ms} ms`);
    raw.length = 0;
    // It can begin again at once, and it hears.
    let ended = "no";
    await mac.watch.start(
      () => {},
      (why) => (ended = why),
    );
    await demo.wait((x) => x.hanging === false, 9000);
    await sleep(1500);
    demo.clear();
    await hand(the("Count up"));
    await sleep(2200);
    assert.equal(ended, "no");
    await mac.watch.stop();
    const told = raw
      .filter((s) => s.app.pid === demo.pid)
      .map((s) => [s.action, s.target?.name, s.text]);
    assert.ok(
      told.some((s) => s[1] === "Count up"),
      JSON.stringify(told),
    );
    assert.ok(!raw.some((s) => s.action === "press_keys"), "an old key");
    demo.clear();
  }
  off();
});
test("watch: after stop nothing is told", async () => {
  await see();
  const got = [];
  const off = mac.on("watched", (s) => got.push(s)); // from the library itself
  await mac.watch.start((s) => got.push(s));
  await mac.watch.stop();
  await hand(the("Count up"));
  await sleep(1500);
  off();
  assert.deepEqual(got, []);
});
// A real Chrome with an empty profile, on pages from this computer. Only with "chrome" in the words.
const digits = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25];
const inChrome = (name, work) =>
  arg("only")?.toLowerCase().includes("chrome") &&
  test("chrome: " + name, async () => {
    const page = (title, body) =>
      `<!doctype html><title>${title}</title><style>body{font:16px sans-serif;margin:40px}label,button,a{display:block;margin:12px 0}</style>${body}`;
    const pages = {
      "/": page("Start", '<a href="/1">Login</a>'),
      "/1": page(
        "Shop login",
        '<form action="/2"><label>Email <input name="user" autofocus></label><label>Password <input name="pw" type="password"></label><button type="button" aria-label="Show password">Show</button><label><input type="checkbox" name="stay"> Keep me signed in</label><button>Sign in</button></form><a href="/">Forgot password?</a>',
      ),
      "/2": page(
        "Shop",
        "<button onclick=\"this.textContent='Ordered'\">Order now</button>",
      ),
      "/3": page(
        "Two steps",
        "<form onsubmit=\"event.preventDefault();this.innerHTML='<label>Password <input type=password autofocus></label><button>Sign in</button>';this.querySelector(`input`).focus();this.onsubmit=(e)=>{e.preventDefault();location=`/2`}\"><label>Email <input autofocus></label><button>Next</button></form>",
      ),
    };
    const server = require("node:http").createServer((q, r) => {
      r.setHeader("Content-Type", "text/html");
      r.end(pages[q.url.split("?")[0]] ?? "");
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-chrome-"));
    // Its question about saving the password would lie over the next page.
    fs.mkdirSync(path.join(profile, "Default"));
    fs.writeFileSync(
      path.join(profile, "Default", "Preferences"),
      JSON.stringify({ credentials_enable_service: false }),
    );
    const p = spawn(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      [
        "--user-data-dir=" + profile,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--use-mock-keychain",
        `http://127.0.0.1:${port}/`,
      ],
      { stdio: "ignore" },
    );
    const { pid } = p;
    try {
      let seen;
      const look = async (title, control) => {
        for (
          const end = Date.now() + 12_000;
          Date.now() < end;
          await sleep(200)
        ) {
          seen = await mac.read(pid, { budgetMs: 1500 }).catch(() => null);
          const isThere = (c) => !control || c.name === control;
          if (
            seen?.window?.title?.includes(title) &&
            seen.controls.some(isThere)
          )
            return seen;
        }
        throw Error(
          `${title} ${control ?? ""} never came: ${JSON.stringify(seen?.controls?.map((c) => c.name))} ${seen?.window?.title}`,
        );
      };
      const find = (name, role) =>
        seen.controls.find(
          (c) => c.name === name && (!role || c.role === role),
        );
      const type = async (...keys) => {
        for (const k of keys) await user("--keys", ...[k].flat());
      };
      const address = (where) => [
        [55, 37],
        ...`127.0.0.1:${port}/${where}`
          .split("")
          .map((c) =>
            c === "." ? 47 : c === "/" ? 44 : c === ":" ? [56, 41] : digits[c],
          ),
      ];
      await look("Start");
      await mac.apps.toFront(pid);
      await sleep(800);
      /** What the recorder tells about it. */
      const record = async (act) => {
        const got = [];
        await mac.watch.start((s) => got.push(s));
        try {
          await sleep(500);
          await act();
          await sleep(1700);
        } finally {
          await mac.watch.stop();
        }
        const steps = got.filter((s) => s.action !== "open_app");
        out("      " + JSON.stringify(steps.map(({ at, app, ...s }) => s)));
        return steps;
      };
      await work({ look, find, type, address, record, hand, seen: () => seen });
    } finally {
      p.kill();
      server.close();
      await new Promise((done) =>
        p.exitCode === null ? p.on("exit", done) : done(),
      );
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  });
const Return = 36;
const Tab = 48;
inChrome(
  "an address and a quick Return, Cmd+Return",
  async ({ look, type, address, record }) => {
    await record(async () => {
      await type(...address("1"), Return);
      await look("Shop login");
    });
    await record(async () => {
      await type(...address("2"), [55, Return]);
      await sleep(1500);
    });
  },
);
inChrome("a login by mouse, by Tab and in two steps", async (c) => {
  const { look, find, type, address, record, hand, seen } = c;
  const open = async (where, title) => {
    await type(...address(where), Return);
    await look(title, "Email");
    await sleep(500);
    await look(title, "Email");
  };
  await open("1", "Shop login");
  const box = seen().controls.filter((x) => / box$/.test(x.role));
  out("      " + JSON.stringify(box.map((x) => [x.role, x.name, x.near])));
  await record(async () => {
    await hand(find("Email"));
    await type(H, I);
    await hand(find("Password", "password box"));
    await type(H, I);
    await hand(find("Sign in"));
    await look("Shop", "Order now");
  });
  await open("1", "Shop login");
  await record(async () => {
    await hand(find("Email"));
    await type(H, I, Tab, H, I, Return);
    await look("Shop", "Order now");
    await hand(find("Order now"));
  });
  await open("3", "Two steps");
  await record(async () => {
    await hand(find("Email"));
    await type(H, I, Return);
    await look("Two steps", "Password");
    await type(H, I);
    await sleep(1200); // nobody types a password faster
    await type(Return);
    await look("Shop", "Order now");
  });
});

const clickAsTheUser = ({ x, y }) => user("--click", x, y);
const escAsTheUser = () => user("--esc");

app.on("window-all-closed", () => {}); // closing a test window must not end the test
let guard;
function end(failed) {
  out(failed ? `${failed} FAILED` : "ALL PASSED");
  guard?.kill();
  demo?.p.kill();
  fs.writeFileSync(arg("out"), lines.join("\n") + "\n");
  app.exit(0);
}
app.whenReady().then(async () => {
  if (arg("child"))
    return ({ web, site, asking }[arg("child")] ?? child)().catch((e) =>
      process.stdout.write(`failed ${e.code} ${e.message}\n`),
    );
  let failed = 0,
    ran = 0;
  try {
    mac = load();
    const rights = await mac.permissions();
    if (!rights.control || !rights.screen)
      throw new Error(
        `Isaac Test lacks a permission: ${JSON.stringify(rights)}`,
      );
    // Nobody may be typing while this moves the mouse.
    for (let i = 0; powerMonitor.getSystemIdleTime() < 5 && i < 120; i++)
      await sleep(1000);
    if (powerMonitor.getSystemIdleTime() < 5)
      throw new Error("the Mac is in use");
    // And nobody may come back meanwhile: these keys would land in their windows.
    guard = spawn(path.join(process.resourcesPath, "demo"), ["--somebody"]);
    await new Promise((ready, no) =>
      guard.stdout.on("data", async (said) => {
        if (String(said).includes("ready")) return ready();
        if (!String(said).includes("somebody"))
          return no(new Error("nobody can tell whether the Mac is in use"));
        await mac.releaseAll().catch(() => {});
        out("STOPPED: somebody is using the Mac");
        end(1);
      }),
    );
    demo = new Demo();
    await demo.wait((x) => x.ready, 5000);
    await sleep(700);
    for (const { name, run } of tests) {
      if (!name.includes(arg("only"))) continue;
      ran++;
      const t = performance.now();
      try {
        await run();
        out(`ok    ${name} (${Math.round(performance.now() - t)} ms)`);
      } catch (e) {
        failed++;
        out(
          `WRONG ${name}: ${e.code ?? ""} ${e.message.split("\n").slice(0, 8).join(" | ")} ${e.stack.match(/main\.js:\d+/)?.[0] ?? ""}`,
        );
        await mac.releaseAll();
        await mac.hotkeys.release("stop");
      }
    }
    if (!ran) throw new Error("no test has this name");
    for (const [k, v] of Object.entries(times)) {
      v.sort((a, b) => a - b);
      out(
        `time  ${k}: middle ${v[v.length >> 1].toFixed(1)} ms, slowest ${v.at(-1).toFixed(1)} ms, ${v.length} times`,
      );
    }
  } catch (e) {
    failed++;
    out(`WRONG before the tests: ${e.message}`);
  }
  end(failed);
});
