const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { compileFunction } = require("node:vm");
const {
  createQuestionWindow,
  wording,
} = require("../../../app/isaac/hands/question-window");
const { table } = require("../../../app/isaac/hands/table");
const { wait } = require("./gate-setup");

const tr = (text, values = {}) =>
  text.replace(/\{([a-z]+)\}/g, (_, key) => values[key]);
const ask = (more) => ({
  askId: "a",
  kind: "send",
  app: "Mail",
  target: "Mail",
  content: "hello",
  receipt: [{ label: "To", value: "Priya" }],
  answers: "click",
  ...more,
});
const file = (name) =>
  fs.readFileSync(
    path.join(__dirname, "../../../app/isaac/hands", name),
    "utf8",
  );

test("SAF-4 the window names every kind of question and hides nothing", () => {
  for (const kind of Object.keys(table))
    assert.ok(wording(ask({ kind }), tr).title, kind);
  const shown = wording(
    ask({
      content: "a\u202Eb\nc",
      receipt: [{ label: "To", value: "x\u200Bx" }],
    }),
    tr,
  );
  assert.equal(shown.content, "a[U+202E]b↵\nc");
  assert.equal(shown.receipt[0].value, "x[U+200B]x");
  const long = "x".repeat(30_000);
  assert.equal(wording(ask({ content: long }), tr).content, long);
});

test("SAF-4 nothing can hide in the text of a question", () => {
  const shows = (content) => wording(ask({ content }), tr).content;
  const tags = String.fromCodePoint(
    ...[..."DE44"].map((c) => 0xe0000 + c.charCodeAt()),
  );
  for (const [content, seen] of [
    ["look " + tags, /^look (?:\[U\+E00[0-9A-F]{2}\]){4}$/],
    ["a  b", /^a␣␣b$/],
    [" a ", /^␣a␣$/],
    ["a \n b", /^a␣↵\n␣b$/],
    ["   ", /^␣␣␣$/],
    ["\t \t", /^⇥ ⇥$/],
    ["a\u00a0b\u2003c\u3000d", /^a\[U\+00A0\]b\[U\+2003\]c\[U\+3000\]d$/],
    ["a\ufe0fb\u{e0101}c\u034fd", /^a\[U\+FE0F\]b\[U\+E0101\]c\[U\+034F\]d$/u],
    [
      "a\u2800\u3164\ue000\ufffc\ud800b",
      /^a\[U\+2800\]\[U\+3164\]\[U\+E000\]\[U\+FFFC\]\[U\+D800\]b$/,
    ],
    ["\u{1d425}ook \uff54o", /^\[U\+1D425\]ook \[U\+FF54\]o$/u],
    ["p\u0430y", /^p\[U\+0430\]y$/], // a Cyrillic letter in a Latin word
    ["a\rb\nc\r\nd", /^a\[U\+000D\]b↵\nc\[U\+000D\]↵\nd$/],
  ])
    assert.match(shows(content), seen, JSON.stringify(content));
  // What people really write stays as it is.
  for (const content of [
    "Hello, how’s it going? 12 m² – 5 €",
    "Привет, это я",
    "我想买耳机，谢谢！",
    "नमस्ते, कैसे हो",
    "👩🏽‍💻 ❤️ 1️⃣ 👍🏽",
  ])
    assert.equal(shows(content), content);
  assert.equal(shows("a\r\nb"), "a↵\nb");
});

test("SAF-2 the window says how one can answer", () => {
  assert.match(wording(ask(), tr).how, /Voice can’t approve/);
  assert.match(wording(ask({ answers: "click_or_voice" }), tr).how, /“Allow”/);
  assert.match(
    wording(ask({ answers: "click_or_voice", sayWord: "amazon" }), tr).how,
    /“Allow Amazon”/,
  );
  assert.match(
    wording(ask({ answers: "click_or_voice", anyYes: true }), tr).how,
    /“yes”/,
  );
  assert.match(
    wording(ask({ answers: "click_then_system" }), tr).how,
    /asks for your password/,
  );
});

test("EYE-5 the window says that a yes to pictures counts for the app", () => {
  const { yes, how } = wording(ask({ kind: "share_pictures" }), tr);
  assert.equal(yes, "Allow for this app");
  assert.match(how, /change it later in Settings, under Privacy/);
  assert.equal(wording(ask(), tr).yes, "Allow once");
});

/** Opens the window with a pretend Electron. */
function opened(more, options) {
  const ipcMain = new EventEmitter();
  let win;
  let made = 0;
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      win = this;
      made++;
      this.options = options;
      this.sent = [];
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: {},
        send: (...args) => this.sent.push(args),
        setWindowOpenHandler: (f) => (this.opens = f()),
      });
    }
    setSize() {}

    setAlwaysOnTop() {}
    showInactive() {
      this.shown = true;
    }
    show() {
      this.shown = true;
    }
    focus() {
      this.focused = true;
    }
    loadFile = async () => {};
    isDestroyed = () => !!this.gone;
    destroy() {
      this.gone = true;
      this.emit("closed");
    }
  }
  const screen = {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({
      workArea: { x: 0, y: 0, width: 1000, height: 800 },
    }),
  };
  const heard = [];
  const open = createQuestionWindow({
    electron: { BrowserWindow, ipcMain, screen },
    everywhere: (window) => (window.everywhere = true),
    tr,
    ...options,
  });
  const { close, remind } = open(ask(more), {
    onShown: () => heard.push("shown"),
    onFailed: () => heard.push("failed"),
    onAnswer: (answer) => heard.push(answer),
  });
  const now = () => {
    const { webContents } = win;
    const from = { sender: webContents, senderFrame: webContents.mainFrame };
    return { from, win };
  };
  const { focus } = open;
  return {
    close,
    remind,
    count: () => made,
    focus,
    heard,
    ipcMain,
    now,
    ...now(),
  };
}

test("PWD-5 it says again what the question needs", () => {
  const { remind, win } = opened({
    answers: "click_or_voice",
    sayWord: "amazon",
  });
  remind();
  assert.deepEqual(win.sent, [
    ["isaac:question-note", "Say “Allow Amazon”, or click."],
  ]);
});

test("SAF-2 the question window never has the keyboard", () => {
  const { win } = opened();
  const { focusable, webPreferences } = win.options;
  assert.equal(focusable, false);
  assert.deepEqual(
    [
      webPreferences.contextIsolation,
      webPreferences.nodeIntegration,
      webPreferences.sandbox,
    ],
    [true, false, true],
  );
  let stopped = 0;
  win.webContents.emit(
    "before-input-event",
    { preventDefault: () => stopped++ },
    { key: "Enter" },
  );
  win.webContents.emit("will-navigate", { preventDefault: () => stopped++ });
  assert.equal(stopped, 2);
  assert.deepEqual(win.opens, { action: "deny" });
  // And there is no shortcut that allows, as Opensky had. The window's only
  // handler for keys takes them away from what allows.
  const stops =
    'button.onkeydown = button.onkeyup = (event) => {\n    if (event.key !== "Tab") event.preventDefault();\n  };';
  assert.ok(file("question-preload.js").includes(stops));
  for (const name of [
    "question-window.js",
    "question-preload.js",
    "asks.js",
    "index.js",
  ])
    assert.doesNotMatch(
      file(name).replace(stops, ""),
      /globalShortcut|accelerator|onkey|"key(?:down|up|press)"/,
      name,
    );
});

test("SAF-2 only this window can answer, and only while it is open", () => {
  const { close, from, heard, ipcMain, win } = opened();
  ipcMain.emit("isaac:question-painted", from, 200);
  ipcMain.emit(
    "isaac:question-answer",
    { sender: {}, senderFrame: {} },
    "yes",
    "once",
  );
  ipcMain.emit(
    "isaac:question-answer",
    { ...from, senderFrame: {} },
    "yes",
    "once",
  );
  assert.deepEqual(heard, ["shown"]);
  assert.ok(win.shown && win.everywhere);
  ipcMain.emit("isaac:question-answer", from, "yes", "once");
  assert.deepEqual(heard[1], { answer: "yes", lasts: "once" });
  close();
  ipcMain.emit("isaac:question-answer", from, "yes", "once");
  assert.equal(heard.length, 2);
  assert.equal(ipcMain.listenerCount("isaac:question-answer"), 0);
});

test("SAF-2 a window that crashes or is closed is nobody’s answer", () => {
  for (const [target, event] of [
    ["win", "closed"],
    ["webContents", "render-process-gone"],
  ]) {
    const { heard, win } = opened();
    (target === "win" ? win : win.webContents).emit(event);
    assert.deepEqual(heard, ["failed"]);
  }
});

/** Runs the preload with a pretend page. facts: how high its text is. early: before it settles. */
async function page(facts = {}, more = {}, extra = {}, early = () => {}) {
  const ipcRenderer = Object.assign(new EventEmitter(), {
    sent: [],
    send: (...args) => ipcRenderer.sent.push(args),
  });
  const element = (id) => ({
    id,
    textContent: "",
    children: [],
    scrollHeight: 100,
    clientHeight: 100,
    scrollTop: 0,
    append(...all) {
      this.children.push(...all);
    },
    getBoundingClientRect: () => ({ height: 200 }),
    focus() {
      this.focused = true;
    },
    set innerHTML(_) {
      throw Error("HTML");
    },
  });
  const all = new Map();
  const get = (id) => all.get(id) ?? all.set(id, element(id)).get(id);
  Object.assign(get("facts"), facts);
  const document = {
    getElementById: get,
    createElement: element,
    querySelector: () => element("main"),
  };
  compileFunction(file("question-preload.js"), [
    "require",
    "document",
    "window",
    "setTimeout",
  ])(() => ({ ipcRenderer }), document, {}, setTimeout);
  ipcRenderer.emit(
    "isaac:question",
    {},
    {
      ...wording(ask(more), tr),
      ...extra,
    },
  );
  early(get);
  await wait(430);
  const answers = () =>
    ipcRenderer.sent
      .filter(([name]) => name === "isaac:question-answer")
      .map(([, ...a]) => a);
  return { answers, get };
}
const click = { isTrusted: true, detail: 1, pointerType: "mouse" };
/** The button goes down and comes up on it, as with a real mouse. */
function press(button, event = click) {
  button.onmousedown?.(event);
  button.onclick(event);
}

test("SAF-2 only a real click with the mouse allows", async () => {
  const { answers, get } = await page();
  assert.equal(get("yes").disabled, false);
  for (const stray of [
    { ...click, detail: 0, pointerType: "" }, // Enter or space on a focused button
    { ...click, isTrusted: false }, // a script
    { ...click, pointerType: "" },
  ])
    press(get("yes"), stray);
  assert.deepEqual(answers(), []);
  press(get("yes"));
  assert.deepEqual(answers(), [["yes", "once"]]);
});

test("PWD-5 of several logins the user clicks one, and nothing else allows", async () => {
  const picks = ["Amazon, home", "Amazon, work"];
  const more = { kind: "password", target: "https://www.amazon.in", picks };
  const { answers, get } = await page({}, more);
  assert.equal(get("title").textContent, "Fill in one of these logins?");
  assert.equal(get("yes").hidden, true);
  const buttons = get("picks").children;
  assert.deepEqual(
    buttons.map((b) => b.textContent),
    picks,
  );
  press(buttons[1], { ...click, isTrusted: false });
  press(buttons[1], { ...click, detail: 0, pointerType: "" });
  assert.deepEqual(answers(), []);
  press(buttons[1]);
  assert.deepEqual(answers(), [["yes", "once", 1]]);
});

test("SAF-2 another program can’t press what allows, as a screen reader does", async () => {
  // What Chromium makes of such a press: a click like a real one, but the
  // button that goes down has no count.
  for (const keys of [false, true]) {
    const offers = ["today", "always"];
    const { answers, get } = await page({}, { offers }, { keys });
    for (const button of [get("yes"), ...get("offers").children]) {
      button.onmousedown?.({ isTrusted: true, detail: 0 });
      button.onclick(click);
      // Nor after a mouse that went down here and came up elsewhere.
      button.onmousedown?.(click);
      button.onmousedown?.({ isTrusted: true, detail: 0 });
      button.onclick(click);
    }
    assert.deepEqual(answers(), []);
    press(get("offers").children[0]);
    assert.deepEqual(answers(), [["yes", "today"]]);
  }
});

test("SAF-2 a mouse button that went down too early or elsewhere allows nothing", async () => {
  const early = (get) => get("yes").onmousedown?.(click);
  const { answers, get } = await page({}, { offers: ["today"] }, {}, early);
  get("yes").onclick(click);
  press(get("yes"), { ...click, isTrusted: false });
  get("offers").children[0].onmousedown?.(click);
  get("yes").onclick(click);
  assert.deepEqual(answers(), []);
  press(get("yes"));
  assert.deepEqual(answers(), [["yes", "once"]]);
});

test("SAF-4 a long text must be read to its end before it can be allowed", async () => {
  const { answers, get } = await page({ scrollHeight: 900 });
  assert.equal(get("yes").disabled, true);
  assert.match(get("how").textContent, /Scroll to the end/);
  press(get("yes"));
  get("facts").scrollTop = 500;
  get("facts").onscroll();
  press(get("yes"));
  assert.deepEqual(answers(), []);
  get("facts").scrollTop = 800;
  get("facts").onscroll();
  get("yes").onclick(click); // it went down before the end was in view
  assert.deepEqual(answers(), []);
  press(get("yes"));
  assert.deepEqual(answers(), [["yes", "once"]]);
});

test("SAF-4 text from a page is never treated as HTML", async () => {
  const evil = '<img src=x onerror="alert(1)"><button id="yes">';
  const { get } = await page(
    {},
    {
      content: evil,
      target: evil,
      receipt: [{ label: evil, value: evil }],
      offers: ["always"],
    },
  );
  assert.equal(get("content").textContent, evil);
  assert.deepEqual(
    get("receipt").children.map((c) => c.textContent),
    [evil, evil],
  );
  assert.equal(get("offers").children.length, 1);
  assert.doesNotMatch(
    file("question-preload.js"),
    /innerHTML|outerHTML|insertAdjacent|document\.write/,
  );
  assert.match(file("question.html"), /default-src 'none'/);
  assert.doesNotMatch(file("question.html"), /<script/);
});

// undefined: as question.html has it, and there that is -1.
assert.match(file("question.html"), /id="yes"[^>]*tabindex="-1"/);
const keysOf = (get) => [
  ...["facts", "no", "yes"].map((id) => get(id).tabIndex),
  ...get("offers").children.map((b) => b.tabIndex),
];
const noPointer = { isTrusted: true, detail: 0, pointerType: "" };

test("SET-5 with VoiceOver the window has the keyboard, and only the mouse allows", async () => {
  const offers = ["today"];
  const { win, ipcMain, from } = opened({ offers }, { byKeyboard: () => true });
  assert.equal(win.options.focusable, true);
  let stopped = 0;
  const event = { preventDefault: () => stopped++ };
  win.webContents.emit("before-input-event", event, { key: "Enter" });
  assert.equal(stopped, 0);
  ipcMain.emit("isaac:question-painted", from, 200);
  assert.equal(win.focused, true);
  win.webContents.emit("did-finish-load");
  const [, sent] = win.sent[0];
  assert.equal(sent.keys, true);
  assert.match(sent.how, /Keys and screen readers can only say no/);

  const { answers, get } = await page({}, { offers }, sent);
  // The text has the focus, so a key from before answers nothing.
  assert.equal(get("facts").focused, true);
  // Tab goes past everything that allows.
  assert.deepEqual(keysOf(get), [0, 0, undefined, -1]);
  // If the focus gets there in another way, only Tab still does something.
  for (const button of [get("yes"), get("offers").children[0]])
    for (const on of ["onkeydown", "onkeyup"])
      for (const key of ["Enter", " ", "a", "Tab"]) {
        let isStopped = false;
        button[on]({ key, preventDefault: () => (isStopped = true) });
        assert.equal(isStopped, key !== "Tab", on + key);
      }
  // Nobody can tell a press by VoiceOver from one by any other program.
  press(get("yes"), noPointer);
  assert.deepEqual(answers(), []);
  press(get("yes"));
  assert.deepEqual(answers(), [["yes", "once"]]);
});

test("SET-5 who wants to read a question with keys can, and still only a click allows", async () => {
  const { close, count, focus, heard, ipcMain, now } = opened({
    offers: ["today"],
  });
  const first = now();
  ipcMain.emit("isaac:question-painted", first.from, 200);
  assert.equal(first.win.options.focusable, false);
  assert.ok(!first.win.focused);
  assert.equal(focus(), true);
  const second = now();
  assert.ok(first.win.gone, "one window at a time");
  assert.equal(second.win.options.focusable, true);
  ipcMain.emit("isaac:question-answer", first.from, "yes", "once");
  ipcMain.emit("isaac:question-painted", second.from, 200);
  assert.equal(second.win.focused, true);
  assert.deepEqual(heard, ["shown", "shown"], "no answer and no failure");
  second.win.focused = false;
  assert.equal(focus(), true);
  assert.equal(count(), 2, "it stays the same window now");
  assert.equal(second.win.focused, true);

  second.win.webContents.emit("did-finish-load");
  const [, sent] = second.win.sent[0];
  assert.equal(sent.keys, true);
  const { answers, get } = await page({}, { offers: ["today"] }, sent);
  assert.deepEqual(keysOf(get), [0, 0, undefined, -1]);
  press(get("yes"), noPointer);
  press(get("offers").children[0], noPointer);
  assert.deepEqual(answers(), []);
  get("no").onclick(noPointer);
  assert.deepEqual(answers(), [["no"]]);

  close();
  assert.ok(second.win.gone);
  assert.equal(focus(), false, "no question, nothing to go to");
  assert.equal(ipcMain.listenerCount("isaac:question-answer"), 0);
});
