// Ways around the gate that reviews have found. Each of them worked once.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { named } = require("../../../app/isaac/hands/words");
const {
  box,
  chat,
  chrome,
  each,
  finder,
  mail,
  other,
  setup,
  terminal,
  thing,
  tried,
  wait,
  web,
  words,
} = require("./gate-setup");

describe("ways around the gate", { concurrency: 64 }, () => {
  test("REC-7 a recorded step whose effect nobody knows is asked about, a harmless one isn’t", async () => {
    const press = { action: "press", ref: 1, effect: "unclear" };
    const on = (role, name, more) => ({
      app: other,
      controls: [thing(role, name, more)],
    });
    await each(
      [
        ["a button", on("button", "Refund"), "unclear"],
        ["a known one", on("button", "Delete"), "delete"],
        ["a tab", on("tab", "Refunds"), null],
        ["a menu", on("menu button", "More"), null],
        ["a box", on("text box", "Note"), null],
      ],
      async (why, options, kind) => {
        const { question } = await tried(options, press);
        assert.equal(question?.kind ?? null, kind, why);
      },
    );
    const menu = (path) =>
      tried(
        { app: other },
        { ...press, action: "choose_menu", ref: undefined, input: { path } },
      );
    assert.equal((await menu(["File", "Refund"])).question?.kind, "unclear");
    // Typing and opening an app aren't asked about.
    const fill = { action: "fill", ref: 1, text: "Hi", effect: "unclear" };
    const box = await tried(on("text box", "Note"), fill);
    assert.equal(box.question, undefined);
  });

  test("SAF-1 the menu of a right click is judged like the one at the top", async () => {
    const clip = (text, secret = false) => ({ clipboard: { text, secret } });
    const item = (name) => ({ controls: [thing("menu item", name)] });
    await each(
      [
        ["a command", { app: terminal, ...clip("rm -rf x\n") }, "Paste", "run"],
        ["a program", { app: finder }, "Open", "run"],
        ["sharing", { app: finder }, "AirDrop", "share"],
        [
          "an address",
          { ...web, ...clip("https://e.test/?k=1") },
          "Paste and Go",
          "address",
        ],
        ["harmless", { app: finder }, "Get Info", undefined],
      ],
      async (why, options, name, kind) => {
        const { question } = await tried(
          { ...options, ...item(name) },
          { action: "press", ref: 1 },
        );
        assert.equal(question?.kind, kind, why);
      },
    );
    const paste = item("Paste").controls[0];
    const password = thing("password box", "Password", { y: 400 });
    await each(
      [
        ["a secret", { ...item("Paste"), ...clip("x", true) }],
        ["a password box", { controls: [paste, password], ...clip("x") }],
      ],
      async (why, options) => {
        const { result, did } = await tried(options, {
          action: "press",
          ref: 1,
        });
        assert.equal(result.status, "refused", why);
        assert.deepEqual(did, [], why);
      },
    );
  });

  test("SAF-1 attaching a file and opening a chat press no other button", async () => {
    const file = async (name) => {
      const s = setup({
        app: mail,
        controls: [thing("button", name)],
        files: [{ path: "/Users/you/a.pdf", name: "a.pdf" }],
      });
      const found = await s.perform({
        action: "find_files",
        input: { words: "a" },
      });
      const id = found.data?.results[0].id;
      return {
        s,
        result: await s.perform({ action: "attach_file", input: { file: id } }),
      };
    };
    for (const name of ["Datei löschen", "Delete attachment"]) {
      const { s, result } = await file(name);
      assert.equal(result.status, "failed", name);
      assert.deepEqual(s.did(), [], name);
    }
    const s = setup({
      ...chat,
      words: [],
      people: [{ id: "1", name: "Priya", phones: [], emails: [] }],
      controls: [
        thing("button", "Delete chat with Priya"),
        thing("button", "Call Priya", { y: 340 }),
        box(),
      ],
    });
    const { data } = await s.perform({
      action: "find_person",
      input: { name: "Priya" },
    });
    const result = await s.perform({
      action: "open_chat",
      input: { person: data.results[0].id },
    });
    assert.equal(result.status, "failed");
    assert.deepEqual(s.did(), []);
  });

  test("SAF-1 sending a message never presses “Send money”", async () => {
    const s = setup({
      ...chat,
      controls: [
        thing("button", "Send money"),
        box({ text: "", filled: false }),
      ],
    });
    await s.perform({ action: "send_message", text: "hi" });
    assert.ok(!s.did().includes("press"));
    assert.ok(s.did().includes("keys"));
  });

  test("SAF-8 the clipboard can’t change between a question and the paste", async () => {
    const s = setup({
      app: terminal,
      clipboard: { text: "ls", secret: false },
      answer: async ({ onAnswer }) => {
        s.sneaky = s.perform({
          action: "clipboard",
          input: { do: "write" },
          text: "rm -rf x\n",
        });
        await wait(420);
        onAnswer({ answer: "yes", lasts: "once" });
      },
    });
    await s.perform({ action: "press_keys", text: "primary+v" });
    await s.sneaky;
    assert.equal(s.asked[0].content, "ls");
    assert.deepEqual(s.did().slice(0, 2), ["keys", "clipboard.write"]);
  });

  test("SAF-1 a drag stays inside its window", async () => {
    const drag = (options, x2, y2) =>
      tried(
        { controls: [thing("item", "tax.pdf")], ...options },
        { action: "drag", ref: 1, x2, y2 },
      );
    for (const app of [finder, chrome]) {
      const { did, result } = await drag({ app }, 900, 450);
      assert.equal(result.status, "refused");
      assert.deepEqual(did, []);
    }
    assert.equal((await drag({ app: finder }, 100, 100)).question.kind, "move");
  });

  test("SAF-1 a terminal gets no hidden keys, and shows more than its last line", async () => {
    const screen = (text) => ({
      app: terminal,
      controls: [box({ name: "shell", text })],
    });
    const hidden = await tried(screen("$ "), {
      action: "fill",
      text: "rm -rf x\u000f",
    });
    assert.equal(hidden.result.status, "refused");
    assert.deepEqual(hidden.did, []);
    const lines = screen("$ rm -rf x\n[0] 0:zsh* 12:00");
    const enter = await tried(lines, { action: "press_keys", text: "enter" });
    assert.match(enter.question.content, /rm -rf x/);
    for (const step of [
      { action: "press_keys", text: "y" },
      { action: "fill", text: "y" },
    ]) {
      const { question } = await tried(screen("Delete all? [y/N] "), step);
      assert.equal(question.kind, "run", step.action);
    }
  });

  test("SAF-1 names, roles and dialogs of a page can’t hide what is pressed", async () => {
    const asks = words("Permanently delete your account?", { y: 260 });
    await each(
      [
        [
          "a long link",
          web,
          thing("link", "Yes delete my account and all of its data now"),
          "delete",
          "https://shop.example/b",
        ],
        [
          "a headline",
          web,
          thing("link", "How to share a photo in five easy steps"),
          undefined,
          "https://news.example/b",
        ],
        [
          "an item in an app",
          { app: other },
          thing("item", "Delete account"),
          "delete",
        ],
        ["a row in an app", { app: other }, thing("row", "Pay now"), "pay"],
        [
          "the page’s own dialog",
          { ...web, words: [asks] },
          thing("button", "OK"),
          "delete",
        ],
        [
          "the same, continued",
          { ...web, words: [asks] },
          thing("button", "Continue"),
          "delete",
        ],
        [
          "a shop among search results",
          { ...web, page: { url: "https://duckduckgo.com/?q=iphone" } },
          thing(
            "link",
            "Buy Apple iPhone 17 Pro (256GB, Silver) Online - Croma",
          ),
          undefined,
          "https://shop.example/iphone",
        ],
        [
          "the same through the address of the search engine",
          { ...web, page: { url: "https://www.google.com/search?q=iphone" } },
          thing(
            "link",
            "Buy iPhone 17 Pro Reliance Digital https://www.reliance.example › iphone",
          ),
          undefined,
          "https://www.google.com/goto?url=CAESdQ",
        ],
        [
          "a long link to another site",
          web,
          thing("link", "Confirm and pay the full amount of 499 EUR today"),
          "pay",
          "https://pay.example/",
        ],
        [
          "a question that goes on",
          {
            ...web,
            words: [words("Delete your account? This is final.", { y: 260 })],
          },
          thing("button", "OK"),
          "delete",
        ],
        [
          "a warning that asks nothing",
          {
            ...web,
            words: [
              words("This will permanently delete your account.", { y: 260 }),
            ],
          },
          thing("button", "OK"),
          "delete",
        ],
        ...[
          "Your account will be deleted.",
          "Permanently delete account.",
          "You will be charged €500 today.",
          "Ihr Konto wird unwiderruflich gelöscht.",
          "Your account will be deleted later today.",
          "Once deleted, it can never be recovered. Your account will be deleted.",
          "You will be charged €500 today. Cancel any time.",
          "Delete account.",
          "Your account will be\ndeleted.",
          "This can not be undone.",
          "Are you sure?",
        ].flatMap((text) =>
          ["OK", "Finish", "Got it"].map((name) => [
            `${text} ${name}`,
            { ...web, words: [words(text, { y: 260 })] },
            thing("button", name),
            /undone|sure/.test(text)
              ? "unclear"
              : text.includes("€")
                ? "pay"
                : "delete",
          ]),
        ),
        ...[
          "Get Pro for €99 a year",
          "See Premium €9",
          "€499 per year, billed now",
        ].map((name) => [name, web, thing("button", name), "pay"]),
        ["a basket", web, thing("button", "View cart (2) $45.00"), undefined],
        [
          "what can be done later",
          { ...web, words: [words("You can delete this later.", { y: 260 })] },
          thing("button", "OK"),
          undefined,
        ],
        [
          "a link that is spelled out",
          web,
          thing("link", "D e l e t e"),
          "unclear",
          "https://shop.example/b",
        ],
        [
          "a button inside a link",
          web,
          thing("button", "Complete your purchase of the premium annual plan"),
          "pay",
          "https://pay.example/",
        ],
        ["a price", web, thing("button", "$4.99"), "pay"],
        ["another language", web, thing("button", "Bayar sekarang"), "pay"],
        ["and another", web, thing("button", "Radera kontot"), "delete"],
        ["turning pages", web, thing("button", "Next"), undefined],
      ],
      async (why, options, control, kind, to = null) => {
        const { question } = await tried(
          {
            ...options,
            controls: [control],
            links: { [control.ref]: to },
          },
          { action: "press", ref: 1 },
        );
        assert.equal(question?.kind, kind, why);
        // One sees what “OK” would answer.
        for (const { text } of (question && options.words) || [])
          assert.ok(
            question.receipt.some((r) => r.value.includes(text)),
            why,
          );
      },
    );
  });

  test("SAF-4 a question says when a window was too large to read", async () => {
    const { s, question } = await tried(
      {
        ...chat,
        said: "tell Priya hi",
        controls: [
          box({ text: "", filled: false }),
          ...Array.from({ length: 1000 }, (_, i) => thing("row", `Chat ${i}`)),
        ],
      },
      { action: "send_message", text: "hi" },
    );
    assert.match(JSON.stringify(question.receipt), /couldn’t read the whole/);
    const [, , options] = s.mac.calls.find(([name]) => name === "read");
    assert.equal(options.max, 1000);
  });

  test("SAF-6 Space on a button counts like a press, after words that aren’t yours", async () => {
    for (const step of [
      { action: "press", ref: 2 },
      { action: "press_keys", text: "space" },
    ]) {
      const s = setup({
        ...web,
        answer: "no",
        controls: [
          box({ state: {} }),
          thing("button", "Reply", { state: { focused: true } }),
        ],
      });
      // The page keeps something else, so this fails, but the words were there.
      s.mac.next(
        "readText",
        { answer: { text: "", whole: true } },
        { answer: { text: "other", whole: true } },
      );
      await s.perform({ action: "fill", ref: 1, text: "a secret" });
      await s.perform(step);
      assert.equal(s.asked.at(-1)?.kind, "send", step.action);
    }
  });

  test("SAF-1 a name counts only where you said whom it is for", () => {
    for (const [request, header, wanted] of [
      ["tell Priya I am late", "Priya", true],
      ["tell Priya I am late", "Priya Sharma", true],
      ["send a message to Priya", "Priya Sharma", true],
      ["tell Priya Sharma I am late", "Priya Sharma", true],
      ["tell Priya I am late for dinner", "Dinner club", false],
      ["tell Priya I am late for dinner", "Dinner", false],
      ["tell Priya I am late", "Priya family", false],
      ["mail Priya", "priya@evil.example", false],
      ["mail priya@acme.example", "priya@acme.example", true],
    ])
      assert.equal(named([request], header), wanted, `${request} / ${header}`);
  });

  test("SAF-8 a yes doesn’t cover a button that changed its name or its question", async () => {
    const changing = async (first, then) => {
      const s = setup({
        ...web,
        ...first,
        answer: async ({ onAnswer }, nth) => {
          await wait(420);
          if (nth === 1) s.mac.change(then);
          onAnswer({ answer: nth === 1 ? "yes" : "no", lasts: "once" });
        },
      });
      const result = await s.perform({ action: "press", ref: 1 });
      return { s, result };
    };
    const named = (name) => ({ controls: [thing("button", name)] });
    const renamed = await changing(named("Delete"), named("Next"));
    assert.equal(renamed.result.status, "failed");
    assert.deepEqual(renamed.s.did(), []);
    const { s } = await changing(
      { ...named("Delete"), words: [words("Delete draft 3?", { y: 260 })] },
      { words: [words("Delete the whole account?", { y: 260 })] },
    );
    assert.equal(s.asked.length, 2);
    assert.deepEqual(s.did(), []);
  });

  test("ACT-4 a second way to do what may have happened says so", async () => {
    const s = setup({ app: mail, controls: [thing("button", "Delete")] });
    const first = await s.perform({ action: "press", ref: 1 });
    assert.equal(first.status, "unsure");
    await s.perform({ action: "press_keys", text: "primary+delete" });
    assert.match(
      JSON.stringify(s.asked[1].receipt),
      /may already have happened/,
    );
  });

  test("ACT-2 a step without a target never changes the app that was left", async () => {
    const s = setup({ controls: [box()] });
    for (const target of [{}, { ref: 1 }]) {
      const step = { action: "fill", text: "x", ...target };
      s.mac.next("apps.front", { answer: { pid: 7, name: "Notes" } });
      const { status, message } = await s.perform(step);
      assert.equal(status, "failed");
      assert.match(message, /Look again/);
    }
    assert.deepEqual(s.did(), []);
  });

  test("SAF-2 Stop closes the question and frees the screen", async () => {
    const s = setup({
      answer: "silence",
      controls: [thing("button", "Delete")],
    });
    const closed = [];
    s.gate.on("closed", (askId, answer) => closed.push(answer));
    // What Tasks does with a question of a task that was halted.
    s.gate.on("ask", ({ askId }) => {
      s.setTask({ epoch: 2, state: "stopped" });
      const at = Date.now();
      const no = { answer: "no", by: "nobody", startedAt: at, endedAt: at };
      s.gate.answer({ askId, ...no });
    });
    await s.perform({ action: "press", ref: 1 });
    assert.equal(s.windows[0].closed, true);
    assert.equal(closed[0].by, "nobody");
    assert.deepEqual(s.did(), []);
  });

  test("ACT-3 every chord is one that the computer knows", async () => {
    const s = setup({ controls: [box({ text: "old" })] });
    s.mac.next("setText", { fails: "not_available" });
    await s.perform({ action: "fill", ref: 1, text: "new" });
    const chords = s.mac.calls.filter(([name]) => name === "keys");
    assert.equal(chords.length, 1);
    assert.match(chords[0][1], /^(?:cmd|ctrl)\+a$/);
  });

  test("ACT-1 a day alone is that day, also far from London", async () => {
    const s = setup();
    await s.perform({
      action: "add_reminder",
      input: { title: "x", due: "2027-01-05" },
    });
    const [, item] = s.mac.calls.find(([name]) => name === "reminders.add");
    assert.deepEqual([item.due, item.allDay], ["2027-01-05", true]);
  });

  test("ACT-7 Stop ends a Shortcut that is running, and speaking doesn’t", async () => {
    const run = async (started) => {
      let end;
      const done = new Promise((resolve) => (end = resolve));
      let may = true;
      const s = setup({
        settings: { macShortcuts: ["Long"] },
        may: () => may,
      });
      s.mac.next("program.start", {
        get answer() {
          may = false; // Tasks says so for both
          started(s, () => end({ code: 0 }));
          return { id: 1, done };
        },
      });
      const step = { action: "run_shortcut", input: { name: "Long" } };
      const { status } = await s.perform(step);
      return [status, s.did().includes("program.stop")];
    };
    const speaking = await run((s, end) => setTimeout(end, 700));
    assert.deepEqual(speaking, ["done", false]);
    const stopped = await run((s) => s.setTask({ epoch: 2 }));
    assert.deepEqual(stopped, ["unsure", true]);
  });

  test("ACT-5 undo that had to wait for a question can be tried again", async () => {
    const s = setup({
      answer: ({ ask, onAnswer }) =>
        ask.kind === "delete" &&
        setTimeout(() => onAnswer({ answer: "no" }), 600),
    });
    const { undoId } = await s.perform({
      action: "volume",
      input: { level: 10 },
    });
    const asking = s.gate.ask({
      kind: "delete",
      app: "x",
      target: "x",
      content: "x",
      receipt: [],
    });
    await wait(50);
    assert.equal((await s.gate.undo(undoId)).status, "refused");
    await asking;
    assert.equal((await s.gate.undo(undoId)).status, "done");
  });
});
