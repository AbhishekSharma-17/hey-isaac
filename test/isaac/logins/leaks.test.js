// PWD-8: for two minutes after a fill nothing of that browser goes out unless the
// library has let it pass. app/walks-logins.js searches the whole app the same way.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mayShow } = require("../../../app/isaac/sign-in");
const { holds, secrets } = require("../pretend/logins");
const { page, setup, user } = require("./setup");

const inside = "https://www.amazon.in/orders";
const heading = { ref: "h", role: "button", name: "Your orders" };
/** Signed in, and the page after it looks like this. */
async function signedIn(shows = page(inside, heading), options) {
  const s = setup(options);
  assert.equal((await s.signIn()).data.result, "filled");
  s.mac.change(shows);
  return s;
}
const isClean = (value) => !holds(JSON.stringify(value), secrets.password);
const shown = { ...user, login: undefined, text: secrets.password };

test("PWD-8 a harmless page goes out at once, picture and text", async () => {
  const s = await signedIn();
  const view = await s.eyes.capture();
  assert.equal(view.held, undefined);
  assert.equal(view.controls[0].name, "Your orders");
  assert.equal((await s.eyes.text()).held, undefined);
  assert.ok(s.count("mayLeave") >= 2);
});

test("PWD-8 the password in a picture, a text, a name, a title or the address stays here", async () => {
  const { password } = secrets;
  for (const [where, shows] of Object.entries({
    "a box that shows it": page(inside, shown),
    "a name": page(inside, { ...heading, name: `Welcome ${password}` }),
    "the address": page(`${inside}?p=${encodeURIComponent(password)}`, heading),
    "the title": {
      ...page(inside, heading),
      window: { x: 0, y: 0, w: 1000, h: 700, title: password, modal: false },
    },
    "a value": page(inside, { ...heading, state: { value: password } }),
  })) {
    const s = await signedIn(shows);
    const view = await s.eyes.capture();
    assert.equal(view.held, "password", where);
    assert.equal(view.message, mayShow);
    assert.ok(isClean(view), where);
    const text = await s.eyes.text();
    assert.ok(isClean(text), where);
  }
});

test("PWD-8 the gate reads for itself too: a text, titles and an address don’t get out in results or questions", async () => {
  const s = await signedIn();
  const view = await s.eyes.capture();
  assert.equal(view.controls.length, 1);
  const named = { ...heading, name: `Hello ${secrets.password}` };
  s.mac.change(page(inside, named));
  for (const step of [
    { action: "read_window" },
    { action: "press", ref: 1, effect: "send" },
    { action: "fill", ref: 1, text: "x" },
  ]) {
    const before = s.asked.length;
    const result = await s.perform(step, { frameId: view.frameId });
    assert.equal(result.status === "done", false, step.action);
    assert.ok(isClean([result, s.asked]), step.action);
    assert.equal(s.asked.length, before);
  }
  assert.deepEqual(s.pauses()[0], ["login", "t1", mayShow]);

  s.mac.change({ ...page(inside), page: null });
  const url = `${inside}?p=${encodeURIComponent(secrets.password)}`;
  const { status, data } = await s.perform({
    action: "open",
    input: { address: url },
  });
  assert.deepEqual([status, data], ["done", undefined]);
});

test("PWD-8 it fails closed: no answer, an error or anything but true", async () => {
  const usual = console.error;
  console.error = () => {};
  try {
    for (const mood of [
      { never: true },
      { fails: "failed" },
      { answer: "yes" },
      { answer: undefined },
    ]) {
      const s = await signedIn(undefined, { limits: { mayLeave: 20 } });
      s.vault.next("logins.mayLeave", mood);
      assert.equal((await s.eyes.capture()).held, "password");
    }
  } finally {
    console.error = usual;
  }
});

test("PWD-8 after a lock nobody can search any more, so that browser stays dark until the 2 minutes are over", async () => {
  const s = await signedIn();
  await s.logins.lock();
  assert.equal((await s.eyes.capture()).held, "password");
  s.skip(119_000);
  assert.equal((await s.eyes.capture()).held, "password");
  s.mac.change({ app: { pid: 7, name: "Notes", bundle: "test.notes" } });
  assert.equal((await s.eyes.capture()).held, undefined); // another app
  s.mac.change({
    app: { pid: 300, name: "Chrome", bundle: "com.google.Chrome" },
  });
  s.skip(2000);
  assert.equal((await s.eyes.capture()).held, undefined);
});

test("PWD-8 a text of which nobody knows the app counts as one of that browser", async () => {
  const s = await signedIn();
  const given = { app: null, at: Date.now() };
  const leaves = (text) => s.logins.mayLeave({ ...given, texts: [text] });
  assert.equal(await leaves(`x ${secrets.password}`), false);
  assert.equal(await leaves("Hello"), true);
});

test("PWD-8 without a fill the library is never asked", async () => {
  const s = setup();
  await s.eyes.capture();
  assert.equal(s.count("mayLeave"), 0);
});

test("PWD-8 what was read while it was being filled in doesn’t go out either", async () => {
  let look;
  const s = setup({
    shows: {
      ...page("https://www.amazon.in/ap/signin", {
        ref: "p",
        role: "password box",
        name: "Password",
      }),
      onLetter: () => {
        look ??= s.logins.mayLeave({
          app: 300,
          at: Date.now(),
          texts: [secrets.password],
        });
      },
    },
  });
  await s.signIn();
  assert.equal(await look, false);
});

test("PWD-7 no answer, question, sentence or error holds the username, the password or the other site", async () => {
  const seen = [];
  const usual = console.error;
  console.error = (...args) => seen.push(args.map((a) => a?.stack ?? a));
  try {
    for (const options of [
      {},
      { answer: "no" },
      { from: "tool" },
      { logins: { finger: "too_many" } },
      { logins: { broken: "file_refused" } },
      { logins: { place: null } },
      { shows: page("https://elsewhere.example/", user) },
    ]) {
      const s = setup(options);
      seen.push(await s.signIn(), s.asked, s.told, s.tasks.calls);
      seen.push(
        await s.logins.state(),
        await s.logins.fill(
          { taskId: "x", epoch: 1 },
          { other: (run) => run() },
        ),
      );
      seen.push(await s.eyes.capture());
    }
    const s = setup();
    for (const [name, value] of Object.entries(secrets))
      for (const f of ["page", "state", "matches", "unlock", "fill", "lock"]) {
        s.vault.next("logins." + f, { fails: `${name} ${value}` });
        seen.push(await s.signIn());
        seen.push(
          await s.logins.state(true).catch((e) => [e.message, e.stack]),
        );
        seen.push(await s.logins.lock().catch((e) => [e.message, e.stack]));
      }
  } finally {
    console.error = usual;
  }
  const all = JSON.stringify(seen);
  for (const value of Object.values(secrets))
    assert.ok(!holds(all, value), value);
  assert.match(all, /Amazon, work/);
});
