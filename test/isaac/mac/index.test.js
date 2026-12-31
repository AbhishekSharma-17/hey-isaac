// The JavaScript side with a pretend library. Runs everywhere.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMac } = require("../../../app/isaac/mac");

function pretend(answer) {
  const sent = [];
  let back;
  const native = {
    start: (f) => (back = f),
    send: (json) => {
      const m = JSON.parse(json);
      sent.push(m);
      const a = answer?.(m);
      if (a) setImmediate(() => back(JSON.stringify({ id: m.id, ...a })));
    },
  };
  return {
    mac: createMac(native, { grace: answer ? 0 : -2990 }),
    sent,
    say: (m) => back(JSON.stringify(m)),
  };
}

test("a call sends its name, its inputs and a time limit", async () => {
  const { mac, sent } = pretend(() => ({ result: { status: "done" } }));
  assert.deepEqual(await mac.press("e1-ab"), { status: "done" });
  assert.deepEqual(sent, [
    { id: 1, name: "press", args: { ref: "e1-ab" }, limitMs: 3000, turn: 0 },
  ]);
});

test("logins: each call names the store, and only the answer comes back", async () => {
  const sent = [];
  let back;
  const answers = {
    page: { refused: "no_box" },
    unlock: { answer: { cannot: "chip_gone" } },
    matches: { matches: [{ id: "a" }] },
    fill: { result: "next_page" },
    mayLeave: { may: false },
  };
  const native = {
    start: (f) => (back = f),
    send: (json) => {
      const m = JSON.parse(json);
      sent.push(m);
      const result = answers[m.name.split(".")[1]] ?? {};
      setImmediate(() => back(JSON.stringify({ id: m.id, result })));
    },
  };
  const { logins, supports } = createMac(native, { loginsFolder: "/x/logins" });
  assert.equal(supports("logins.fill"), true);
  assert.deepEqual(await logins.page(), { refused: "no_box" });
  assert.deepEqual(await logins.unlock("p"), { cannot: "chip_gone" });
  assert.deepEqual(await logins.matches("p"), [{ id: "a" }]);
  const fill = { pageId: "p", id: "a", press: true };
  assert.deepEqual(await logins.fill(fill), { result: "next_page" });
  await logins.window("add", { site: "https://a.example" });
  const picture = Buffer.from("jpeg");
  const reading = { app: null, at: 5, texts: ["x"], picture };
  assert.equal(await logins.mayLeave(reading), false);
  await logins.lock();
  assert.ok(sent.every((m) => m.args.folder === "/x/logins"));
  assert.deepEqual(sent[3].args, { ...fill, folder: "/x/logins" });
  const { which, site } = sent[4].args;
  assert.deepEqual([which, site], ["add", "https://a.example"]);
  assert.equal(sent[5].args.picture, picture.toString("base64"));
  // Without a place for the store there are no logins at all.
  assert.equal(createMac(native).supports("logins.fill"), false);
});

test("answers find their own call, in any order", async () => {
  const { mac, say } = pretend();
  const a = mac.frame("a");
  const b = mac.frame("b");
  say({ id: 2, result: { x: 2 } });
  say({ id: 1, result: { x: 1 } });
  assert.deepEqual(await Promise.all([a, b]), [{ x: 1 }, { x: 2 }]);
});

test("an error keeps its code", async () => {
  const { mac } = pretend(() => ({
    error: { code: "stale", message: "gone" },
  }));
  await assert.rejects(mac.press("e1-ab"), { code: "stale", message: "gone" });
});

test("without an answer a read fails and an action is unsure", async () => {
  const { mac } = pretend();
  await assert.rejects(mac.frame("e1-ab"), { code: "timeout" });
  assert.equal((await mac.press("e1-ab")).status, "unsure");
});

test("an answer after the time limit is ignored", async () => {
  const { mac, say } = pretend();
  assert.equal((await mac.press("e1-ab")).status, "unsure");
  say({ id: 1, result: { status: "done" } });
});

test("events reach their listeners until they are taken off", () => {
  const { mac, say } = pretend();
  const got = [];
  const off = mac.on("hotkey", (e) => got.push(e.id));
  say({ event: "hotkey", id: "stop", phase: "down" });
  off();
  say({ event: "hotkey", id: "stop", phase: "up" });
  assert.deepEqual(got, ["stop"]);
});

test("times in events are like Date.now()", () => {
  const { mac, say } = pretend();
  const got = [];
  mac.on("user", (e) => got.push(e.at));
  say({ event: "user", what: "click", at: 1766700000.5 });
  assert.deepEqual(got, [1766700000500]);
});

test("each step says which stop it knows of", async () => {
  const { mac, sent, say } = pretend((m) => ({
    result: m.name === "releaseAll" ? { turn: 5 } : { status: "done" },
  }));
  await mac.press("a");
  say({ event: "hotkey", id: "stop", phase: "down", turn: 3 });
  await mac.press("b");
  await mac.releaseAll();
  await mac.press("c");
  assert.deepEqual(
    sent.map((m) => m.turn),
    [0, 3, 3, 5],
  );
});

test("a picture arrives as bytes", async () => {
  const jpeg = Buffer.from([1, 2, 3]).toString("base64");
  const { mac } = pretend(() => ({ result: { jpeg, width: 1, hidden: 0 } }));
  const { picture, ...rest } = await mac.capture();
  assert.deepEqual([...picture], [1, 2, 3]);
  assert.deepEqual(rest, { width: 1, hidden: 0 });
});

test("supports() knows what is there", () => {
  const { mac } = pretend();
  assert.equal(mac.supports("page.address"), true);
  assert.equal(mac.supports("read"), true);
  assert.equal(mac.supports("watch.start"), true);
  assert.equal(mac.supports("shortcuts.run"), false);
  assert.equal(mac.supports("constructor"), false);
});

test("a text box that its page calls a password is a password box", async () => {
  const box = { ref: "e1-a", role: "text box", name: "", filled: true };
  const controls = [
    { ...box, id: "login_password" },
    { ...box, id: "nickname" },
    { ...box, role: "button" },
  ];
  const { mac } = pretend(() => ({ result: { controls, complete: true } }));
  const seen = await mac.read(7);
  assert.deepEqual(
    seen.controls.map((c) => c.role),
    ["password box", "text box", "button"],
  );
  // The id is the page's own word and goes no further.
  assert.ok(seen.controls.every((c) => !("id" in c)));
  assert.equal(seen.complete, true);
});
