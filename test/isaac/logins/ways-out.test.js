// PWD-8: other ways on which the password of a page that shows it could get out.
// The clipboard, menus, a terminal, files and names. Commands and recordings have
// theirs in commands/run.test.js and recordings/recorder.test.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mayShow } = require("../../../app/isaac/sign-in");
const { holds, secrets } = require("../pretend/logins");
const { page, setup } = require("./setup");

const { password } = secrets;
const inside = "https://www.amazon.in/orders";
const notes = { pid: 100, name: "Notes", bundle: "com.apple.Notes" };
const copied = {
  clipboard: { text: password, secret: false, copiedFrom: "com.google.Chrome" },
};
const box = (more) => ({
  ref: "b",
  role: "text box",
  name: "Body",
  x: 20,
  y: 60,
  w: 300,
  h: 24,
  state: { focused: true },
  text: "",
  ...more,
});
/** Signed in, and now this is on the screen. */
async function signedIn(shows, options) {
  const s = setup(options);
  assert.equal((await s.signIn()).data.result, "filled");
  s.mac.change({ ...page(inside), ...shows });
  s.asked.length = 0;
  return s;
}
const keys = (text) => ({ action: "press_keys", text });
const did = (s, name) => s.mac.calls.filter(([called]) => called === name);

test("PWD-8 what somebody copied from the page is not read from the clipboard", async () => {
  const read = { action: "clipboard", input: { do: "read" } };
  const s = await signedIn(copied);
  const { status, message, data } = await s.perform(read);
  assert.deepEqual([status, message, data], ["refused", mayShow, undefined]);
  assert.deepEqual(s.pauses(), [["login", "t1", mayShow]]);
  s.mac.change({ clipboard: { ...copied.clipboard, text: "Hello" } });
  assert.equal((await s.perform(read)).data.text, "Hello");
});

test("PWD-8 a copied password gets into no question and is pasted nowhere", async () => {
  const terminal = {
    app: { pid: 500, name: "Terminal", bundle: "com.apple.Terminal" },
    page: null,
    controls: [box({ terminal: true })],
  };
  const bar = { controls: [box({ name: "Address and search bar", y: 5 })] };
  const other = { app: notes, page: null, controls: [box()] };
  for (const [what, shows] of Object.entries({ terminal, bar, other })) {
    const s = await signedIn({ ...copied, ...shows });
    const { status } = await s.perform(keys("primary+v"));
    assert.equal(status, "refused", what);
    assert.deepEqual([s.asked, did(s, "keys")], [[], []], what);
    assert.equal(s.pauses().length, 1, what);
  }
  const s = await signedIn({ ...other, clipboard: copied.clipboard });
  s.skip(121_000);
  await s.perform(keys("primary+v"));
  assert.equal(did(s, "keys").length, 1);
});

test("PWD-8 for 2 minutes Isaac copies nothing out of the browser, by no key, menu or button", async () => {
  const button = (name, role = "button") => box({ role, name, state: {} });
  const steps = [
    ...["primary+c", "primary+x", "primary+shift+c", "ctrl+c", "cmd+c"],
    ...["primary+p", "primary+s", "primary+i", "primary+e", "shift+del"],
  ].map((text) => [keys(text), [box()]]);
  for (const name of [
    ...["Copy", "Copy password", "Ausschneiden", "复制"],
    ...["Kopiuj", "Скопировать", "Print this page"],
  ])
    steps.push([{ action: "press", ref: 1 }, [button(name)]]);
  steps.push(
    [{ action: "press", ref: 1 }, [button("Copy", "menu item")]],
    [{ action: "press", ref: 1 }, [button("Save page as…", "menu item")]],
    [{ action: "right_click", ref: 1 }, [box()]],
    [keys("space"), [box({ role: "button", name: "Copy" })]],
    [keys("enter"), [box({ role: "button", name: "Copy" })]],
    [{ action: "choose_menu", input: { path: ["Edit", "Copy"] } }, [box()]],
    [{ action: "choose_menu", input: { path: ["File", "Print…"] } }, [box()]],
  );
  for (const [step, controls] of steps) {
    const s = await signedIn({ controls });
    const view = await s.eyes.capture();
    const { status, message } = await s.perform(step, {
      frameId: view.frameId,
    });
    const what = JSON.stringify([step, controls[0].name]);
    assert.equal(status, "refused", what);
    assert.match(message, /copies nothing out of the browser/, what);
    for (const name of ["keys", "press", "pointer", "menu"])
      assert.deepEqual(did(s, name), [], what);
    assert.deepEqual([s.asked, s.pauses()], [[], []]);
  }
});

test("PWD-8 a page’s own menu works right after a login, but not what copies in it", async () => {
  for (const [name, inPage, wanted] of [
    ["Sign out", true, "done"],
    ["Sign out", undefined, "refused"],
    ["Copy password", true, "refused"],
  ]) {
    const item = box({ role: "menu item", name, inPage, state: {} });
    const s = await signedIn({ controls: [item] });
    const { frameId } = await s.eyes.capture();
    const got = await s.perform({ action: "press", ref: 1 }, { frameId });
    assert.equal(got.status, wanted, `${name} ${inPage}: ${got.message}`);
  }
});

test("PWD-8 other keys go on, other apps may copy, and after 2 minutes the browser may too", async () => {
  const s = await signedIn({ controls: [box()] });
  for (const chord of ["primary+a", "primary+l", "tab", "primary+t"])
    assert.equal((await s.perform(keys(chord))).status, "done", chord);
  s.mac.change({ app: notes, page: null });
  assert.equal((await s.perform(keys("primary+c"))).status, "done");
  s.mac.change({
    app: { pid: 300, name: "Chrome", bundle: "com.google.Chrome" },
    page: { url: inside },
  });
  assert.equal((await s.perform(keys("primary+c"))).status, "refused");
  s.skip(121_000);
  assert.equal((await s.perform(keys("primary+c"))).status, "done");
});

test("PWD-8 a text held back at a terminal’s question pauses. It never counts as “no question”", async () => {
  const text = `${password}\nDelete all files? [y/N]`;
  const shell = [box({ terminal: true, name: "shell", text })];
  // A terminal on a web page of that browser.
  const s = await signedIn({ controls: shell });
  const view = await s.eyes.capture();
  for (const step of [keys("y"), keys("enter")]) {
    const before = s.pauses().length;
    const { status, message } = await s.perform(step, {
      frameId: view.frameId,
    });
    assert.deepEqual([status, message], ["refused", mayShow]);
    assert.equal(s.pauses().length, before + 1);
  }
  assert.deepEqual([s.asked, did(s, "keys")], [[], []]);
});

test("PWD-8 after a lock other apps go on: their boxes are read, and a terminal’s question is asked", async () => {
  const answers = ({ kind }) =>
    kind === "password" ? { answer: "yes", lasts: "once" } : { answer: "no" };
  const s = await signedIn(
    { app: notes, page: null, controls: [box({ text: "old" })] },
    { answer: ({ ask, onAnswer }) => onAnswer(answers(ask)) },
  );
  await s.logins.lock();
  const view = await s.eyes.capture();
  const fill = { action: "fill", ref: 1, text: "new" };
  const { frameId } = view;
  assert.equal((await s.perform(fill, { frameId })).status, "done");
  s.mac.change({
    app: { pid: 500, name: "Terminal", bundle: "com.apple.Terminal" },
    controls: [box({ terminal: true, text: "Delete all files? [y/N]" })],
  });
  const { frameId: next } = await s.eyes.capture();
  const { status } = await s.perform(keys("y"), { frameId: next });
  assert.equal(status, "refused");
  assert.deepEqual(
    s.asked.map((a) => a.kind),
    ["run"],
  );
});

test("PWD-8 a file or a person called like the password isn’t told", async () => {
  const s = await signedIn({
    files: [{ path: `/files/${password}.txt`, name: `${password}.txt` }],
    people: [{ id: "1", name: `Bo ${password}` }],
  });
  for (const step of [
    { action: "find_files", input: { words: "txt" } },
    { action: "find_person", input: { name: "Bo" } },
  ]) {
    const result = await s.perform(step);
    assert.equal(result.status, "refused", step.action);
    assert.ok(!holds(JSON.stringify(result), password));
  }
});
