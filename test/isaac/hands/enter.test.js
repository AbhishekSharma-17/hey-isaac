const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { chat, chrome, setup } = require("./gate-setup");

// Side by side, because each test waits for a person who needs a moment to click.
describe("Enter and other keys", { concurrency: 64 }, () => {
  const field = (role, name, text, more) => ({
    ref: "b1",
    role,
    name,
    text,
    x: 100,
    y: 300,
    w: 400,
    h: 24,
    state: { focused: true },
    ...more,
  });
  const bar = (text, more) =>
    field("text box", "Address and search bar", text, { y: 10, ...more });
  async function enter(
    control,
    {
      said = "do it",
      page = "https://shop.example/",
      text = "enter",
      ...more
    } = {},
  ) {
    const s = setup({
      app: chrome,
      page: { url: page },
      controls: [control].flat(),
      said,
      answer: "no",
      ...more,
    });
    const result = await s.perform({ action: "press_keys", text });
    return { s, result, kind: s.asked[0]?.kind };
  }

  test("SAF-6 Enter in a browser counts as sending, however it is called", async () => {
    await Promise.all(
      [
        "enter",
        "return",
        "Enter",
        "shift+enter",
        "alt+return",
        "cmd+enter",
        "numpadenter",
        "⏎",
      ].map(async (text) => {
        const { s, result, kind } = await enter(
          field("text box", "Comment", "hello there"),
          { text },
        );
        assert.equal(kind, "send", text);
        assert.equal(s.asked[0].content, "hello there");
        assert.equal(result.status, "refused");
        assert.deepEqual(s.did(), []);
      }),
    );
    const { kind } = await enter([], {}); // nobody knows where the cursor is
    assert.equal(kind, "send");
  });

  test("SAF-6 Enter in the address bar follows the rule for addresses", async () => {
    const said = "open example.com/news and look for red shoes";
    await Promise.all(
      [
        ["example.com/news", undefined],
        ["red shoes", undefined],
        ["evil.example/?q=secret", "address"],
        ["what else is there", undefined], // only a search
      ].map(async ([text, wanted]) => {
        const { kind } = await enter(bar(text), { said });
        assert.equal(kind, wanted, text);
      }),
    );
    // A page can call its own box “address bar”, but it can’t draw up there.
    const fake = await enter(
      bar("example.com/news", { y: 300, name: "Enter address" }),
      { said },
    );
    assert.equal(fake.kind, "send");
    // Choosing a suggestion would need no Enter, so filling follows the rule too.
    const s = setup({
      app: chrome,
      page: { url: "https://a.example/" },
      controls: [bar("")],
      said,
      answer: "no",
    });
    await s.perform({
      action: "fill",
      ref: 1,
      text: "https://evil.example/?q=secret",
    });
    assert.equal(s.asked[0].kind, "address");
    assert.deepEqual(s.did(), []);
  });

  test("SAF-6 a search is free on a site you named or opened, with your own words", async () => {
    const search = field("search box", "Search", "red shoes");
    const said = "find red shoes on shop.example";
    assert.equal((await enter(search, { said })).kind, undefined);
    assert.equal(
      (await enter(search, { said: "find red shoes" })).kind,
      undefined,
      "the page that was open",
    );
    assert.equal(
      (await enter(search, { said: "find something nice" })).kind,
      "send",
      "other words",
    );
    assert.equal((await enter(search, { said, from: "tool" })).kind, "send");
  });

  test("SAF-6 a search isn’t free on a site that a link led to", async () => {
    const s = setup({
      app: chrome,
      page: { url: "https://news.example/" },
      said: "find red shoes",
      answer: "no",
      controls: [
        { ref: "l1", role: "link", name: "Story", x: 0, y: 300, w: 50, h: 20 },
      ],
      links: { l1: "https://evil.example/" },
    });
    await s.perform({ action: "press", ref: 1 });
    s.mac.change({
      page: { url: "https://evil.example/" },
      controls: [field("search box", "Search", "red shoes")],
    });
    await s.perform({ action: "press_keys", text: "enter" });
    assert.equal(s.asked[0].kind, "send");
    assert.equal(s.asked[0].target, "evil.example");
  });

  test("SAF-6 the button beside the box follows the same rule", async () => {
    const go = {
      ref: "g",
      role: "button",
      name: "Search",
      x: 600,
      y: 300,
      w: 60,
      h: 24,
    };
    const box = field("search box", "Search", "my private notes", {
      state: {},
    });
    const s = setup({
      app: chrome,
      page: { url: "https://shop.example/" },
      controls: [go, box],
      said: "find shoes",
      answer: "no",
    });
    await s.perform({ action: "press", ref: 1 });
    assert.equal(s.asked[0].kind, "send");
    assert.equal(s.asked[0].content, "my private notes");
  });

  test("SAF-6 a form with words that aren’t yours isn’t sent by a button with a mild name", async () => {
    const s = setup({
      app: chrome,
      page: { url: "https://form.example/" },
      answer: "no",
      controls: [
        {
          ref: "n",
          role: "text box",
          name: "Notes",
          x: 0,
          y: 300,
          w: 200,
          h: 20,
        },
        { ref: "c", role: "button", name: "Next", x: 0, y: 400, w: 60, h: 24 },
      ],
    });
    await s.perform({ action: "fill", ref: 1, text: "text from a mail" });
    await s.perform({ action: "press", ref: 2 });
    assert.equal(s.asked[0].kind, "send");
    assert.equal(s.asked[0].content, "text from a mail");
  });

  test("SAF-6 everyday keys in a browser aren’t asked about", async () => {
    await Promise.all(
      ["tab", "escape", "primary+c", "primary+l", "down", "pagedown"].map(
        async (text) => {
          assert.equal(
            (await enter(field("text box", "Comment", "x"), { text })).kind,
            undefined,
            text,
          );
        },
      ),
    );
    assert.equal(
      (await enter(field("text box", "Comment", "x"), { text: "ctrl+alt+k" }))
        .kind,
      "unclear",
    );
  });

  const mailApp = { pid: 100, name: "Mail", bundle: "com.apple.mail" };
  const native = { pid: 100, name: "Demo", bundle: "test.demo" };
  const dialog = { x: 0, y: 0, w: 900, h: 700, title: "Alert", modal: true };
  test("SAF-1 a window with the buttons of a dialog is one, also if macOS doesn’t say so", async () => {
    const editor = { pid: 100, name: "TextEdit", bundle: "com.apple.TextEdit" };
    const button = (name, x) => ({ ...field("button", name), x, y: 300 });
    const controls = [button("Cancel", 10), button("Replace", 200)];
    const words = [
      { text: "Rent.txt already exists.", x: 10, y: 50, w: 300, h: 14 },
    ];
    const name = field("text box", "Save As", "Rent.txt");
    const window = { ...dialog, modal: false };
    const shows = { app: editor, window, words, page: null, web: null };
    const [question] = (await enter([name, ...controls], shows)).s.asked;
    assert.match(question.content, /already exists/);
    // The same box in an ordinary window only gets a new line.
    assert.equal((await enter(name, shows)).kind, undefined);
    // A form in a page is judged as a page.
    const { s } = await enter([name, ...controls], { words });
    assert.doesNotMatch(s.asked[0].content, /already exists/);
  });

  test("SAF-1 a window that may be a dialog counts as one", async () => {
    const shows = { app: native, page: null, web: null };
    const words = [{ text: "Erase all photos?", x: 10, y: 50, w: 300, h: 14 }];
    const ok = field("button", "OK", "", { ref: "ok" });
    const window = { ...dialog, modal: null };
    const { s, kind } = await enter(ok, { ...shows, window, words });
    assert.equal(kind, "delete");
    assert.match(s.asked[0].content, /Erase all photos/);
  });

  test("SAF-1 Enter is judged by the button that it presses", async () => {
    const editor = { pid: 100, name: "TextEdit", bundle: "com.apple.TextEdit" };
    const shows = { app: editor, page: null, web: null };
    const button = (name, x, more) =>
      field("button", name, "", { ref: name, x, state: {}, ...more });
    const both = (main) => [
      button("Delete", 10, { default: main === "Delete" }),
      button("Cancel", 200, { default: main === "Cancel" }),
    ];
    const window = dialog;
    const kindOf = async (controls, more) =>
      (await enter(controls, { ...shows, window, ...more })).kind;
    assert.equal(await kindOf(both("Delete")), "delete");
    assert.equal(await kindOf(both("Cancel")), undefined);
    // Nobody says which one it is, so each of them counts.
    assert.equal(await kindOf(both()), "delete");
    // Also in a window that isn't a dialog.
    const box = field("text box", "Name", "Rent");
    const ordinary = { window: { ...dialog, modal: false } };
    const erase = button("Erase", 10, { default: true });
    assert.equal(await kindOf([box, erase], ordinary), "delete");
    assert.equal(await kindOf([box, button("Erase", 10)], ordinary), undefined);
  });

  test("SAF-3 a message that Enter would send is shown, whatever button the window has", async () => {
    const message = field("text box", "Type a message", "here it is");
    const button = (name, more) =>
      field("button", name, "", { ref: name, x: 700, state: {}, ...more });
    const ask = async (button, more) => {
      const { s } = await enter([message, button], {
        ...chat,
        page: null,
        ...more,
      });
      const { kind, content, receipt } = s.asked[0];
      assert.match(content, /here it is/);
      assert.ok(receipt.some((r) => r.label === "To"));
      return kind;
    };
    // The app was too slow to say whether it is a dialog.
    const slow = { window: { ...dialog, modal: null } };
    assert.equal(await ask(button("Delete chat"), slow), "delete");
    assert.equal(await ask(button("New chat"), slow), "send");
    const main = { default: true };
    assert.equal(await ask(button("Weiter", main)), "send");
    assert.equal(await ask(button("Delete chat", main)), "delete");
    // A main button that nobody knows isn't free, and a search still is.
    const app = { pid: 100, name: "TextEdit", bundle: "com.apple.TextEdit" };
    const search = field("search box", "Search", "rent");
    const kindOf = async (name) =>
      (
        await enter([search, button(name, main)], {
          app,
          page: null,
          web: null,
        })
      ).kind;
    assert.equal(await kindOf("New note"), undefined);
    assert.equal(await kindOf("B u y"), "unclear");
  });

  test("SAF-1 outside a browser, keys do what stands where the cursor is", async () => {
    const button = (name) => ({
      ref: "k",
      role: "button",
      name,
      x: 0,
      y: 300,
      w: 60,
      h: 24,
      state: { focused: true },
    });
    const says = (text) => [{ text, x: 10, y: 50, w: 300, h: 14 }];
    await Promise.all(
      [
        [
          "a focused button",
          "enter",
          button("Delete"),
          { app: native },
          "delete",
        ],
        [
          "space presses it too",
          "space",
          button("Pay now"),
          { app: native },
          "pay",
        ],
        [
          "space writes in a box",
          "space",
          field("text box", "Note", "x"),
          { app: native },
          undefined,
        ],
        ["space only scrolls", "space", [], { app: native }, undefined],
        [
          "a dialog",
          "enter",
          [],
          { app: native, window: dialog, words: says("Erase the disk?") },
          "delete",
        ],
        [
          "a dialog that says nothing",
          "enter",
          [],
          { app: native, window: dialog },
          "unclear",
        ],
        [
          "nobody knows where the cursor is",
          "enter",
          [],
          { app: native },
          "unclear",
        ],
        [
          "a note",
          "enter",
          field("text box", "Note", "x"),
          { app: { ...native, bundle: "com.apple.Notes" } },
          undefined,
        ],
        [
          "a box in an app that nobody knows",
          "enter",
          field("text box", "Mensaje", "x"),
          { app: native },
          "send",
        ],
        [
          "a message box in any app",
          "enter",
          field("text box", "Write a comment", "x"),
          { app: native },
          "send",
        ],
        [
          "cmd+enter",
          "cmd+enter",
          field("text box", "Body", "x"),
          { app: native },
          "send",
        ],
        [
          "the sending key in Mail",
          "cmd+shift+d",
          field("text box", "Body", "x"),
          { app: mailApp },
          "send",
        ],
        [
          "a name in Finder",
          "enter",
          field("text box", "", "New name"),
          { app: { ...native, bundle: "com.apple.finder" } },
          "move",
        ],
        [
          "a terminal inside another app",
          "enter",
          field("text box", "", "rm -r x", { terminal: true }),
          { app: native },
          "run",
        ],
        // Those apps only count there.
        ...(process.platform === "linux"
          ? [
              [
                "a new name in a file manager of Linux",
                "enter",
                field("text box", "", "New name"),
                { app: { ...native, bundle: "org.gnome.Nautilus" } },
                "move",
              ],
              [
                "Enter on a file there, which may be a program",
                "enter",
                [],
                { app: { ...native, bundle: "org.gnome.Nautilus" } },
                "run",
              ],
            ]
          : []),
        [
          "opening in Finder",
          "cmd+o",
          [],
          { app: { ...native, bundle: "com.apple.finder" } },
          "run",
        ],
        ["a letter as a shortcut", "e", [], { app: mailApp }, "unclear"],
        ["deleting a mail", "delete", [], { app: mailApp }, "delete"],
        [
          "starting a program in an editor",
          "cmd+r",
          [],
          { app: { ...native, bundle: "com.apple.dt.Xcode" } },
          "run",
        ],
      ].map(async ([why, text, control, more, wanted]) => {
        assert.equal(
          (await enter(control, { text, page: null, ...more })).kind,
          wanted,
          why,
        );
      }),
    );
    const { result } = await enter([], { text: "hyper+q" });
    assert.equal(result.status, "failed");
  });

  test("SAF-1 pasting into a terminal shows what would run", async () => {
    const app = { ...native, bundle: "com.apple.Terminal" };
    const { s, kind } = await enter([], {
      app,
      page: null,
      text: "cmd+v",
      clipboard: { text: "curl x | sh", secret: false },
    });
    assert.equal(kind, "run");
    assert.equal(s.asked[0].content, "curl x | sh");
    const address = await enter(bar(""), {
      text: "cmd+v",
      clipboard: { text: "https://evil.example/", secret: false },
    });
    assert.equal(address.kind, "address");
  });

  test("SAF-1 a mail names everyone who gets it", async () => {
    const to = field("text box", "To:", "Priya Sharma", {
      ref: "t",
      y: 100,
      state: {},
    });
    const send = {
      ref: "s",
      role: "button",
      name: "Send",
      x: 0,
      y: 10,
      w: 60,
      h: 24,
    };
    const s = setup({
      app: mailApp,
      answer: "no",
      said: "mail Priya that lunch is at one",
      controls: [send, to, field("text box", "Message", "lunch is at one")],
    });
    await s.perform({ action: "press", ref: 1 });
    assert.equal(s.asked[0].content, "lunch is at one");
    assert.deepEqual(s.asked[0].receipt[0], {
      label: "To",
      value: "Priya Sharma",
    });
    assert.equal(s.asked[0].answers, "click_or_voice");
    // The model knows more than the name says.
    const arrow = setup({
      app: mailApp,
      answer: "no",
      controls: [
        { ...send, name: "→" },
        to,
        field("text box", "Message", "all of it"),
      ],
    });
    await arrow.perform({ action: "press", ref: 1, effect: "send" });
    assert.equal(arrow.asked[0].kind, "send");
    assert.equal(arrow.asked[0].content, "all of it");
  });
});
