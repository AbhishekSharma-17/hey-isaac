// EYE-5: one question for each app that says nothing about its contents.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  asked,
  before,
  button,
  desk,
  memory,
  password,
  shows,
} = require("./desk");

const game = {
  app: { pid: 4, name: "Chess", bundle: "test.chess" },
  controls: [button("close", "Close", 8, { w: 14, h: 14 })],
};

test("EYE-5 asks once per app and remembers a yes", async () => {
  const { eyes, gate, store, c } = desk(game);
  assert.equal(await eyes.permission("test.chess"), "ask");
  const both = await Promise.all([eyes.capture(), eyes.capture()]);
  assert.ok(both.every((v) => v.picture));
  assert.ok((await eyes.capture()).picture);
  assert.equal(asked(gate, "ask").length, 1);
  assert.equal(asked(gate, "ask")[0][1].kind, "share_pictures");
  assert.match(asked(gate, "ask")[0][1].content, /check Chess for passwords/);
  assert.equal(await eyes.permission("test.chess"), "yes");
  // The next start of Isaac, and then another app.
  const next = desk(game, { store });
  assert.ok((await next.eyes.capture()).picture);
  assert.equal(next.gate.calls.filter(([n]) => n === "ask").length, 0);
  c.change({ app: { pid: 5, name: "Go", bundle: "test.go" } });
  await eyes.capture();
  assert.equal(asked(gate, "ask").length, 2);
});

test("EYE-5 no picture leaves without a yes", async () => {
  for (const [answer, then] of [
    [{ answer: "no" }, "no"],
    [{ answer: "no", by: "nobody" }, "ask"],
  ]) {
    const { eyes, c } = desk(game, { answer });
    assert.equal((await eyes.capture()).held, "ask_app");
    assert.equal(asked(c, "capture").length, 0);
    assert.equal(await eyes.permission("test.chess"), then);
  }
  const broken = desk(game);
  broken.gate.next("ask", { fails: "closed" });
  assert.equal((await broken.eyes.capture()).held, "ask_app");
  assert.equal(await broken.eyes.permission("test.chess"), "ask");
});

test("EYE-5 takes a new look after the answer", async () => {
  const { eyes, gate, c } = desk(game);
  gate.next("ask", { late: 20 });
  const waiting = eyes.capture();
  await new Promise((done) => setTimeout(done, 12));
  c.change({ controls: [button("save", "Save"), password()] });
  const view = await waiting;
  assert.match(shows(view), /Save/);
  assert.doesNotMatch(shows(view), /made-up/);
});

test("EYE-5 a yes doesn't switch the checks off", async () => {
  const store = memory({ picturesOfApps: { "test.chess": "yes" } });
  const { eyes, c } = desk({ ...game, controls: [password()] }, { store });
  assert.doesNotMatch(shows(await eyes.capture()), /made-up/);
  c.next("read", { fails: "timeout" });
  assert.equal((await eyes.capture()).held, "unchecked");
});

test("EYE-5 asks once even if the answer can't be saved, and an app without an id isn't saved", async () => {
  const store = { get: () => undefined, set: async () => ({ error: "full" }) };
  const one = desk(game, { store });
  await one.eyes.capture();
  await one.eyes.capture();
  assert.equal(one.gate.calls.filter(([n]) => n === "ask").length, 1);
  const two = desk({ ...game, app: { pid: 6, name: "java", bundle: "" } });
  await two.eyes.capture();
  await two.eyes.capture();
  assert.equal(two.gate.calls.filter(([n]) => n === "ask").length, 1);
  assert.deepEqual(two.store.values, {});
});

test("EYE-5 also asks for an app that doesn't even report its window", async () => {
  const { eyes, c, gate } = desk(game);
  c.next("read", ...Array(12).fill({ fails: "not_found" }));
  assert.equal((await eyes.capture()).app.name, "Chess");
  assert.equal(asked(gate, "ask").length, 1);
  c.next("read", { fails: "not_found" });
  c.next("windows.list", { answer: [] });
  assert.match((await eyes.capture()).message, /no open window/);
});

test("EYE-5 a store that never answers holds nothing up, and two answers are both kept", async () => {
  const silent = { get: () => undefined, set: () => new Promise(() => {}) };
  const one = desk(game, { store: silent, limitMs: 500 });
  assert.ok((await one.eyes.capture()).picture);
  // A slow store: the second answer must not overwrite the first.
  const values = {};
  const slow = {
    get: (key) => values[key],
    set: async (key, value) => {
      await new Promise((done) => setTimeout(done, 20));
      values[key] = value;
      return { ok: true };
    },
  };
  const two = desk(game, { store: slow, limitMs: 60_000 });
  // The first answer comes once both questions are open, however slow it is here.
  const open = Promise.withResolvers();
  const both = Promise.withResolvers();
  let count = 0;
  const question = () => {
    if (count++) return both.resolve();
    open.resolve();
    return both.promise;
  };
  before(two.gate, "ask", question, 2);
  const first = two.eyes.capture();
  await open.promise;
  two.c.change({ app: { pid: 5, name: "Go", bundle: "test.go" } });
  await Promise.all([first, two.eyes.capture()]);
  assert.deepEqual(values.picturesOfApps, {
    "test.chess": "yes",
    "test.go": "yes",
  });
});

test("EYE-5 one thing as large as the window says nothing about the contents", async () => {
  const all = { x: 0, y: 0, w: 1000, h: 700 };
  const { eyes, gate, c } = desk(
    { ...game, controls: [{ ref: "g", role: "item", name: "Board", ...all }] },
    { answer: { answer: "no" } },
  );
  assert.equal((await eyes.capture()).held, "ask_app");
  assert.equal(asked(gate, "ask").length, 1);
  // A long scrolled text does.
  c.change({
    app: { pid: 8, name: "Editor", bundle: "test.editor" },
    controls: [
      { ref: "t", role: "text box", name: "", ...all, y: -900, h: 4000 },
    ],
  });
  assert.ok((await eyes.capture()).picture);
  assert.equal(asked(gate, "ask").length, 1);
});

test("EYE-5 a no covers everything that would go out: pictures, texts and titles", async () => {
  // Isaac could check this app, so it would never have asked.
  const notes = { app: { pid: 8, name: "Notes", bundle: "test.notes" } };
  const { eyes, c, store } = desk({
    ...notes,
    controls: [button("save", "Save")],
    words: [{ text: "Total 799", x: 40, y: 60, w: 80, h: 10 }],
  });
  assert.ok((await eyes.capture()).picture);
  assert.ok((await eyes.text()).text);
  await store.set("picturesOfApps", { "test.notes": "no" });
  // What was seen before the no doesn't go out after it.
  assert.equal(eyes.latest(), null);
  const pictures = asked(c, "capture").length;
  for (const given of [
    await eyes.text(1),
    await eyes.capture(),
    await eyes.text(),
    await eyes.titles("tabs", 8, ["Budget"]),
    await eyes.titles("menu", 8, ["Budget"]),
  ]) {
    assert.equal(given.held, "ask_app");
    assert.match(given.message, /chose not to share what Notes shows/);
    assert.doesNotMatch(JSON.stringify(given), /Budget|799/);
  }
  assert.equal(asked(c, "capture").length, pictures);
});

test("EYE-5 the time for an answer begins when the question is shown", async () => {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const asks = () => {
    const all = desk(game, { answerMs: 60 });
    const given = Promise.withResolvers();
    all.gate.next("ask", { answer: given.promise });
    const show = () =>
      all.gate.tell("ask", {
        ...all.gate.calls.find(([name]) => name === "ask")[1],
        askId: "a1",
        answers: "click",
        shownAt: 1,
        expiresAt: 2,
      });
    const yes = () =>
      given.resolve({
        askId: "a1",
        answer: "yes",
        by: "click",
        startedAt: 1,
        endedAt: 2,
      });
    return { ...all, show, yes, view: all.eyes.capture() };
  };
  const one = asks();
  await wait(150); // another question is on the screen
  one.show();
  one.yes();
  assert.ok((await one.view).picture);
  const silent = asks();
  await wait(20);
  silent.show();
  assert.equal((await silent.view).held, "ask_app");
});
