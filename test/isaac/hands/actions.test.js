const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { forGate, local } = require("../../../app/isaac/brains/rules");
const { goToFolder } = require("../../../app/isaac/hands/keys");
const { finder, setup, wait, whatsapp } = require("./gate-setup");

// Side by side, because each test waits for a person who needs a moment to click.
describe("the actions", { concurrency: 64 }, () => {
  const field = (name, text, more) => ({
    ref: "b1",
    role: "text box",
    name,
    text,
    x: 300,
    y: 600,
    w: 300,
    h: 30,
    state: { focused: true },
    ...more,
  });
  const reply = {
    ref: "e1",
    role: "button",
    name: "Reply",
    x: 100,
    y: 300,
    w: 60,
    h: 24,
  };

  test("ACT-1 offers the 21 actions, and says what each needs", () => {
    const s = setup({ settings: { macShortcuts: ["Lights"] } });
    const names = s.gate.actions().map((a) => a.name);
    for (const name of "open_app quit_app press_keys read_window press fill choose_menu find_files open show_file media volume arrange_windows find_person open_chat attach_file send_message browser_tab add_reminder add_event clipboard run_shortcut".split(
      " ",
    ))
      assert.ok(names.includes(name), name);
    for (const { name, description } of s.gate.actions())
      assert.ok(description, name);
    const shortcuts = s.gate.actions().find((a) => a.name === "run_shortcut");
    assert.match(shortcuts.description, /"Lights"/);
    // Without a ticked Shortcut there is nothing to run.
    assert.ok(
      !setup()
        .gate.actions()
        .some((a) => a.name === "run_shortcut"),
    );
  });

  const system = [
    [
      { action: "open_app", input: { app: "Mail" } },
      "apps.open",
      { apps: [{ pid: 7, name: "Mail" }] },
    ],
    [
      { action: "quit_app", input: { app: "Mail" } },
      "apps.quit",
      { apps: [{ pid: 7, name: "Mail" }] },
    ],
    [{ action: "media", input: { do: "pause" } }, "media"],
    [{ action: "volume", input: { level: 20 } }, "volume"],
    [{ action: "arrange_windows", input: { how: "left" } }, "windows.arrange"],
    [
      {
        action: "add_reminder",
        input: { title: "Milk", due: "2027-01-05T15:00" },
      },
      "reminders.add",
    ],
    [
      {
        action: "add_event",
        input: { title: "Lunch", start: "2027-01-05", allDay: true },
      },
      "calendar.add",
    ],
    [
      { action: "clipboard", text: "hello", input: { do: "write" } },
      "clipboard.write",
    ],
    [{ action: "press_keys", text: "primary+c" }, "keys"],
    [{ action: "choose_menu", input: { path: ["View", "Zoom In"] } }, "menu"],
  ];
  for (const [step, call, options] of system)
    test(`ACT-1 ${step.action} ${JSON.stringify(step.input ?? step.text)}`, async () => {
      const s = setup(options);
      const result = await s.perform(step);
      assert.equal(result.status, "done", result.message);
      assert.deepEqual(s.did(), [call]);
      assert.equal(s.asked.length, 0);
    });

  test("ACT-1 times go to the calendar as this computer’s own time", async () => {
    const s = setup();
    await s.perform({
      action: "add_event",
      input: { title: "Lunch", start: "2027-01-05T12:00" },
    });
    assert.equal(s.mac.added[0].start, new Date(2027, 0, 5, 12).getTime());
    await s.perform({
      action: "add_event",
      input: { title: "Trip", start: "2027-01-05", allDay: true },
    });
    assert.equal(s.mac.added[1].start, "2027-01-05");
    const wrong = await s.perform({
      action: "add_reminder",
      input: { title: "x", due: "soon" },
    });
    assert.equal(wrong.status, "failed");
  });

  test("ACT-1 finds, shows and opens a file, and lists and switches tabs", async () => {
    const s = setup({ files: [{ path: "/u/Rent.pdf", name: "Rent.pdf" }] });
    const { data } = await s.perform({
      action: "find_files",
      input: { words: "rent" },
    });
    const { id } = data.results[0];
    assert.equal(
      (await s.perform({ action: "show_file", input: { file: id } })).status,
      "done",
    );
    assert.equal(
      (await s.perform({ action: "open", input: { file: `${id}, Rent.pdf` } }))
        .status,
      "done",
    );
    assert.deepEqual(s.did(), ["files.show", "files.open"]);
    s.mac.next("tabs.list", {
      answer: [{ ref: "e1", title: "News", selected: false }],
    });
    s.mac.change({ controls: [reply] });
    const tabs = await s.perform({
      action: "browser_tab",
      input: { do: "list" },
    });
    const tab = tabs.data.results[0].id;
    assert.equal(
      (await s.perform({ action: "browser_tab", input: { do: "switch", tab } }))
        .status,
      "done",
    );
    assert.equal(
      (
        await s.perform({
          action: "browser_tab",
          input: { do: "switch", tab: "tab 99" },
        })
      ).status,
      "failed",
    );
  });

  test("ACT-1 tells only the tabs that Eyes lets a model read", async () => {
    const step = { action: "browser_tab", input: { do: "list" } };
    const list = {
      answer: ["News", "My vault"].map((title, i) => ({
        ref: `e${i}`,
        title,
        selected: false,
      })),
    };
    const some = setup({ others: { eyes: { titles: { titles: ["News"] } } } });
    some.mac.next("tabs.list", list);
    const { data } = await some.perform(step);
    assert.deepEqual(
      data.results.map((r) => r.label),
      ["News"],
    );
    const titles = { held: "private", message: "A password manager is open." };
    const none = setup({ others: { eyes: { titles } } });
    none.mac.next("tabs.list", list);
    const refused = await none.perform(step);
    assert.equal(refused.status, "refused");
    assert.equal(refused.message, titles.message);
    assert.doesNotMatch(JSON.stringify(refused), /News|vault/);
  });

  test("ACT-1 reads a window, and says why if it may not", async () => {
    const s = setup();
    assert.equal(
      (await s.perform({ action: "read_window" })).data.text,
      "the text",
    );
    const held = setup({
      others: {
        eyes: {
          text: { held: "private", message: "A password manager is open." },
        },
      },
    });
    const { status, message } = await held.perform({ action: "read_window" });
    assert.deepEqual(
      [status, message],
      ["refused", "A password manager is open."],
    );
  });

  const inChat = (more) => ({
    app: whatsapp,
    controls: [field("Message", "")],
    words: [{ text: "Priya Sharma", x: 310, y: 10, w: 100, h: 20 }],
    ...more,
  });
  const empties = (s) => ({
    ref: "s",
    role: "button",
    name: "Send",
    x: 700,
    y: 600,
    w: 40,
    h: 30,
    does: () => s().mac.change({ controls: [field("Message", "")] }),
  });

  test("ACT-1 opens a chat by the person’s name and sends once", async () => {
    let s;
    const row = {
      ref: "r",
      role: "row",
      name: "Priya Sharma, see you",
      x: 0,
      y: 100,
      w: 200,
      h: 40,
      does: () =>
        s.mac.change({
          words: inChat().words,
          controls: [field("Message", ""), empties(() => s)],
        }),
    };
    s = setup({
      app: whatsapp,
      controls: [row],
      said: "tell Priya I am late",
      people: [
        {
          id: "c1",
          name: "Priya Sharma",
          phones: [{ label: "", number: "+0 000" }],
        },
      ],
    });
    const { data } = await s.perform({
      action: "find_person",
      input: { name: "Priya" },
    });
    const person = data.results[0].id;
    assert.equal(
      (await s.perform({ action: "open_chat", input: { person } })).status,
      "done",
    );
    const sent = await s.perform({
      action: "send_message",
      text: "I am late",
      input: { person },
    });
    assert.equal(sent.status, "done", sent.message);
    assert.deepEqual(s.asked[0].receipt[0], {
      label: "To",
      value: "Priya Sharma",
    });
    assert.deepEqual(s.did(), ["press", "setText", "press"]);
  });

  test("ACT-1 sends nothing into another chat or over a waiting text", async () => {
    const s = setup(inChat({ people: [{ id: "c2", name: "Rahul" }] }));
    await s.perform({ action: "find_person", input: { name: "Rahul" } });
    const wrong = await s.perform({
      action: "send_message",
      text: "hi",
      input: { person: "person 1" },
    });
    assert.match(wrong.message, /isn’t the chat with Rahul/);
    const draft = setup(inChat({ controls: [field("Message", "a draft")] }));
    assert.equal(
      (await draft.perform({ action: "send_message", text: "hi" })).status,
      "failed",
    );
    assert.deepEqual([...s.did(), ...draft.did()], []);
  });

  test("ACT-1 waits with the last Enter until “Open” isn’t grey any more", async () => {
    let s;
    const modal = { x: 0, y: 0, w: 800, h: 600, title: "Open", modal: true };
    const open = { ref: "o", role: "button", name: "Open", default: true };
    const panel = (disabled) => ({
      window: modal,
      controls: [field("Go to", ""), { ...open, state: { disabled } }],
    });
    const clip = { ref: "a", role: "button", name: "Attach" };
    clip.does = () => s.mac.change(panel(true));
    s = setup(
      inChat({
        said: "attach the file for Priya",
        files: [{ path: "/u/Rent.pdf", name: "Rent.pdf" }],
        controls: [field("Message", ""), clip],
      }),
    );
    await s.perform({ action: "find_files", input: { words: "rent" } });
    const attaching = s.perform({
      action: "attach_file",
      input: { file: "file 1" },
    });
    while (s.mac.typed.length < 3) await wait(20);
    await wait(900);
    assert.equal(s.mac.typed.length, 3); // still grey
    s.mac.change(panel(false));
    while (s.mac.typed.length < 4) await wait(20);
    s.mac.change({ window: { ...modal, modal: false }, controls: [] });
    assert.equal((await attaching).status, "done");
    assert.equal(s.mac.typed.at(-1).chord, "return");
  });

  test("ACT-1 attaches in the window for choosing a file that is already open, on a page with many buttons", async () => {
    for (const [choosing, wanted] of [
      ["open", "done"],
      ["save", "failed"],
      [undefined, "failed"],
    ]) {
      const box = (ref, y) => ({
        ref,
        role: "button",
        name: "Upload photo",
        y,
      });
      const page = { controls: [box("a", 100), box("b", 200)] };
      const window = { x: 0, y: 0, w: 800, h: 600, title: "Open", modal: true };
      const s = setup({
        app: { pid: 300, name: "Dia", bundle: "company.thebrowser.dia" },
        said: "upload the mango picture there",
        files: [{ path: "/u/Mango.jpg", name: "Mango.jpg" }],
        window: { ...window, choosing },
        controls: [field("Go to", ""), ...page.controls],
      });
      await s.perform({ action: "find_files", input: { words: "mango" } });
      const attaching = s.perform({
        action: "attach_file",
        input: { file: "file 1" },
      });
      if (wanted === "done") {
        while (s.mac.typed.length < 3) await wait(20);
        s.mac.change({ window: { ...window, modal: false }, ...page });
      }
      const { status, message } = await attaching;
      assert.equal(status, wanted, message);
      assert.deepEqual(
        s.mac.typed.map((t) => t.text ?? t.chord),
        wanted === "done" ? [goToFolder, "/u/Mango.jpg", "return"] : [],
      );
      assert.ok(!s.did().includes("press"));
    }
  });

  test("ACT-1 a file's place that is typed only halfway is never confirmed", async () => {
    let s;
    const modal = { x: 0, y: 0, w: 800, h: 600, title: "Open", modal: true };
    const clip = { ref: "a", role: "button", name: "Attach" };
    clip.does = () =>
      s.mac.change({ window: modal, controls: [field("Go to", "")] });
    s = setup(
      inChat({
        said: "attach the file for Priya",
        files: [{ path: "/u/Rent.pdf", name: "Rent.pdf" }],
        controls: [field("Message", ""), clip],
      }),
    );
    s.mac.next("type", { answer: { status: "unsure", via: "input" } });
    await s.perform({ action: "find_files", input: { words: "rent" } });
    const attached = await s.perform({
      action: "attach_file",
      input: { file: "file 1" },
    });
    assert.equal(attached.status, "failed");
    assert.deepEqual(
      s.mac.typed.map((t) => t.chord),
      [goToFolder], // and no Enter
    );
  });

  test("ACT-1 attaches a file, and the message then names it and needs a yes", async () => {
    let s;
    const modal = { x: 0, y: 0, w: 800, h: 600, title: "Open", modal: true };
    const clip = {
      ref: "a",
      role: "button",
      name: "Attach",
      x: 250,
      y: 600,
      w: 30,
      h: 30,
      does: () =>
        s.mac.change({ window: modal, controls: [field("Go to", "")] }),
    };
    s = setup(
      inChat({
        said: "send Priya the file and say here it is",
        files: [{ path: "/u/Rent.pdf", name: "Rent.pdf" }],
        controls: [field("Message", ""), clip],
      }),
    );
    await s.perform({ action: "find_files", input: { words: "rent" } });
    const attaching = s.perform({
      action: "attach_file",
      input: { file: "file 1" },
    });
    while (s.mac.typed.length < 3) await wait(20);
    s.mac.change({
      window: { ...modal, modal: false, title: "WhatsApp" },
      controls: [field("Message", "")],
    });
    // The app is busy while its window closes, and doesn't answer at first.
    const { read } = s.mac;
    let busy = 2;
    s.mac.read = async (...given) => {
      if (busy-- > 0) throw Object.assign(Error("busy"), { code: "timeout" });
      return read(...given);
    };
    assert.equal((await attaching).status, "done");
    assert.deepEqual(
      s.mac.typed.map((t) => t.text ?? t.chord),
      [goToFolder, "/u/Rent.pdf", "return"],
    );
    // After Stop and “carry on” it is another task, but the file still lies there.
    s.setTask({ id: "t2" });
    await s.perform(
      { action: "send_message", text: "here it is" },
      { taskId: "t2" },
    );
    assert.equal(s.asked[0].kind, "send");
    assert.ok(
      s.asked[0].receipt.some(
        (r) => r.label === "File" && r.value === "Rent.pdf",
      ),
    );
    // Enter that answers a dialog and sends has sent the file too.
    s.setTask({ id: "t3" });
    s.mac.change({
      window: { ...modal, modal: null, title: "WhatsApp" },
      controls: [
        field("Message", "here it is", { state: { focused: true } }),
        { ...clip, ref: "d", name: "Delete chat" },
      ],
    });
    const enter = { action: "press_keys", text: "enter" };
    const typed = s.mac.typed.length;
    const sending = s.perform(enter, { taskId: "t3" });
    while (s.mac.typed.length === typed) await wait(20);
    s.mac.change({
      window: { ...modal, modal: false, title: "WhatsApp" },
      controls: [field("Message", "")],
    });
    assert.equal((await sending).status, "done");
    assert.equal(s.asked.at(-1).kind, "delete");
    const next = { action: "send_message", text: "bye" };
    await s.perform(next, { taskId: "t3" });
    assert.doesNotMatch(JSON.stringify(s.asked.at(-1)), /Rent\.pdf/);
  });

  test("ACT-2 keeps scroll, clicks and wait, and adds drag", async () => {
    const s = setup({ controls: [{ ...reply, role: "row" }] });
    for (const [step, kind] of [
      [{ action: "scroll", input: { down: 5 } }, "scroll"],
      [{ action: "click", ref: 1 }, "click"],
      [{ action: "double_click", ref: 1 }, "double_click"],
      [{ action: "right_click", ref: 1 }, "right_click"],
      [{ action: "drag", ref: 1, x2: 200, y2: 300 }, "drag"],
    ]) {
      const { status, message } = await s.perform(step);
      assert.equal(status, "done", message);
      assert.equal(
        s.mac.calls.findLast(([name]) => name === "pointer")[1].kind,
        kind,
      );
    }
    const { x2, y2 } = s.mac.calls.findLast(([name]) => name === "pointer")[1];
    assert.deepEqual([x2, y2], [400, 600]); // points, not pixels of the picture
    const began = Date.now();
    await s.perform({ action: "wait", input: { seconds: 0.2 } });
    assert.ok(Date.now() - began >= 190);
  });

  test("SPD-2 takes the simple phrases without a picture, also from behind Isaac’s bar", async () => {
    const phrase = (text) => forGate(local(text, "en"), text);
    const app = { pid: 7, name: "Calculator" };
    const s = setup({ apps: [app] });
    const say = (text) => s.perform(phrase(text), { frameId: undefined });
    s.mac.next("read", { fails: "refused" });
    s.mac.next("apps.front", { answer: null });
    for (const [text, call] of [
      ["scroll down", "pointer"],
      ["scroll up a little", "pointer"],
      ["new tab", "keys"],
      ["open the calculator", "apps.open"],
    ]) {
      const { status, message } = await say(text);
      assert.equal(status, "done", `${text}: ${message}`);
      assert.equal(s.did().at(-1), call);
    }
    const [, first] = s.mac.calls.find(([name]) => name === "pointer");
    assert.deepEqual([first.kind, first.down], ["scroll", 15]);
    assert.equal(s.asked.length, 0);
    // A password manager in front stays closed to it.
    const secret = setup();
    secret.mac.next("read", { fails: "refused" });
    const no = await secret.perform(phrase("scroll down"), {
      frameId: undefined,
    });
    assert.equal(no.status, "refused");
    assert.equal(secret.did().length, 0);
  });

  /** A chat that is `far` turns of the wheel long and has a clock. */
  function chat(far, more) {
    const pointer = async (step) => turn(step);
    const s = setup({ others: { computer: { pointer } } });
    let at = 0;
    const line = (n) => ({
      ...reply,
      ref: `l${n}`,
      name: `Line ${n}`,
      y: 20 * n + 100,
    });
    const turn = (step) => {
      s.turns.push(step.down);
      at = Math.min(far, at + 1);
      const lines = Array.from({ length: 20 }, (_, i) => line(i + at * 5));
      const clock = { ...reply, ref: "c", name: `${s.turns.length}`, y: 10 };
      s.mac.change({ controls: [...lines, clock] });
      more?.(s);
      return { status: "done", via: "input" };
    };
    s.turns = [];
    return s;
  }
  test("ACT-2 scrolls to the top of a long chat in one step, and ends there although a clock ticks", async () => {
    const s = chat(13);
    const step = { action: "scroll", input: { to: "top" } };
    const { status, message } = await s.perform(step);
    assert.equal(status, "done", message);
    assert.ok(
      s.turns.length >= 13 && s.turns.length <= 20,
      `${s.turns.length}`,
    );
    assert.ok(s.turns.every((down) => down === -100));
  });
  test("CTL-1 a Pause ends a scroll to the top at once", async () => {
    const s = chat(1000, (s) => {
      if (s.turns.length === 4) s.halt();
    });
    const step = { action: "scroll", input: { to: "top" } };
    const { status } = await s.perform(step);
    assert.notEqual(status, "done");
    assert.equal(s.turns.length, 4);
  });

  test("ACT-2 scrolls to something out of view, and clicks nothing there", async () => {
    const eyes = { find: { none: "offscreen", ref: "e1" } };
    const s = setup({ controls: [reply], others: { eyes } });
    const press = await s.perform({ action: "press", ref: 1 });
    assert.equal(press.status, "failed");
    assert.match(press.message, /scrolled into view first/);
    assert.equal(
      (await s.perform({ action: "scroll", ref: 1 })).status,
      "done",
    );
    assert.deepEqual(s.did(), ["scrollIntoView"]);
  });

  test("ACT-3 presses only what is surely free, or else the mouse looks for itself", async () => {
    const press = { action: "press", ref: 1 };
    const free = setup({ controls: [reply] });
    await free.perform(press);
    assert.deepEqual(free.did(), ["press"]);

    // A dialog of the same app lies over it.
    const under = setup({ controls: [reply, { ...reply, ref: "dialog" }] });
    const { status, message } = await under.perform(press);
    assert.equal(status, "failed");
    assert.match(message, /on top of it/);
    assert.deepEqual(under.did(), ["pointer"]);

    for (const answer of [
      () => Promise.reject(Error("bad_request")), // it doesn't take a list yet
      () => ({ controls: [] }), // it is gone
      (all) => ({
        ...all,
        controls: all.controls.map(({ covered, ...c }) => c),
      }),
    ]) {
      const s = setup({ controls: [reply] });
      const { read } = s.mac;
      s.mac.read = async (app, options) => {
        const all = await read(app, options);
        return options.covered ? answer(all) : all;
      };
      await s.perform(press);
      assert.deepEqual(s.did(), ["pointer"]);
    }
  });

  test("ACT-8 a stop while it looks if a button is free comes in time", async () => {
    let may = true;
    const s = setup({ controls: [reply], may: () => may });
    const { read } = s.mac;
    s.mac.read = async (app, options) => {
      if (options.covered) may = false;
      return read(app, options);
    };
    const { status } = await s.perform({ action: "press", ref: 1 });
    assert.equal(status, "refused");
    assert.deepEqual(s.did(), []);
  });

  test("ACT-3 goes on to the next way only if nothing happened yet", async () => {
    const s = setup({ controls: [reply] });
    s.mac.next("press", { fails: "not_available" });
    await s.perform({ action: "press", ref: 1 });
    assert.deepEqual(s.did(), ["press", "pointer"]);
    await Promise.all(
      [
        { fails: "failed" },
        { fails: "disabled" },
        { answer: { status: "unsure", via: "accessibility" } },
      ].map(async (mood) => {
        const once = setup({ controls: [reply] });
        once.mac.next("press", mood);
        const { status, message } = await once.perform({
          action: "press",
          ref: 1,
        });
        assert.equal(status, mood.answer ? "unsure" : "failed");
        assert.ok(message);
        assert.deepEqual(once.did(), ["press"]);
      }),
    );
    const typing = setup({ controls: [field("Note", "")] });
    typing.mac.next("setText", { fails: "not_available" });
    await typing.perform({ action: "fill", ref: 1, text: "hello" });
    assert.deepEqual(typing.did(), ["setText", "pointer", "type"]);
  });

  test("ACT-4 checks what a step did", async () => {
    const s = setup({ controls: [field("Note", "")] });
    assert.equal(
      (await s.perform({ action: "fill", ref: 1, text: "hello" })).status,
      "done",
    );
    s.mac.next("setText", { answer: { status: "done", via: "accessibility" } });
    const wrong = await s.perform({ action: "fill", ref: 1, text: "other" });
    assert.equal(wrong.status, "failed");
    // A payment without any sign of it is no success.
    const buy = setup({ controls: [{ ...reply, name: "Buy now" }] });
    assert.equal(
      (await buy.perform({ action: "press", ref: 1 })).status,
      "unsure",
    );
    const app = setup({ apps: [{ pid: 7, name: "Mail" }] });
    app.mac.next("apps.open", { answer: { status: "done", pid: 7 } });
    assert.equal(
      (await app.perform({ action: "open_app", input: { app: "Mail" } }))
        .status,
      "unsure",
    );
  });

  test("ACT-4 what may have happened isn’t done again, in any other way", async () => {
    const s = setup(
      inChat({
        said: "tell Priya I am late",
        controls: [
          field("Message", "I am late"),
          {
            ref: "s",
            role: "button",
            name: "Send",
            x: 700,
            y: 600,
            w: 40,
            h: 30,
          },
        ],
      }),
    );
    const first = await s.perform({ action: "press", ref: 2 });
    assert.equal(first.status, "unsure");
    const done = s.did().length;
    for (const step of [
      { action: "press", ref: 2 },
      { action: "click", ref: 2 },
      { action: "press_keys", text: "enter" },
      { action: "send_message", text: "I am late" },
    ]) {
      const { status, message } = await s.perform(step);
      assert.equal(status, "refused", step.action);
      assert.match(message, /may already have happened/);
    }
    assert.equal(s.did().length, done);
    assert.equal(s.asked.length, 1);
    // After a word from the user it may be asked again, with a warning.
    s.setTask({ epoch: 2, corrections: ["send it again"] });
    await s.perform({ action: "press", ref: 2 });
    assert.ok(
      s.asked[1].receipt.some((r) =>
        r.value.includes("may already have happened"),
      ),
    );
  });

  test("ACT-10 a name that was heard wrong is found among the apps, or the nearest are named", async () => {
    const apps = [
      { pid: 7, name: "Safari" },
      { pid: 8, name: "Siri" },
      { pid: 9, name: "Chrome Remote Desktop" },
      { pid: 10, name: "Google Chrome" },
    ];
    for (const [heard, name] of [
      ["spari", "Safari"],
      ["Safari browser", "Safari"],
      ["Chrome", "Google Chrome"],
    ]) {
      const s = setup({ apps });
      const step = { action: "open_app", input: { app: heard } };
      assert.equal((await s.perform(step)).status, "done", heard);
      assert.equal(s.mac.now().app.name, name);
      assert.equal(s.asked.length, 0);
    }
    const s = setup({ apps });
    const { status, message } = await s.perform({
      action: "open_app",
      input: { app: "Hologram sticker" },
    });
    assert.equal(status, "failed");
    assert.match(message, /no app called “Hologram sticker”\. The nearest: “/);
  });

  test("ACT-1 names all apps, the open ones first", async () => {
    const s = setup({
      apps: [{ pid: 7, name: "Safari" }, { name: "iPhone Mirroring" }],
    });
    const { data } = await s.perform({ action: "list_apps" });
    assert.match(data.text, /^Open: .*Safari\nNot open: iPhone Mirroring$/);
  });

  test("ACT-1 reads and uses the menu of an icon in the menu bar", async () => {
    let on = 0;
    const s = setup({
      icons: [
        {
          pid: 41,
          name: "Tailscale",
          menu: { Connect: () => on++, "Exit Nodes": { Berlin: () => on++ } },
        },
        { pid: 42, name: "Stats" },
      ],
    });
    const icon = (app, path) =>
      s.perform({
        action: "menu_bar_icon",
        input: { ...(app && { app }), ...(path && { path }) },
      });
    assert.match((await icon()).data.text, /“Tailscale”, “Stats”/);
    assert.equal((await icon("tail scale")).data.text, "Connect\nExit Nodes");
    assert.equal((await icon("Tailscale", ["Exit Nodes"])).data.text, "Berlin");
    assert.equal(on, 0);
    assert.equal((await icon("Tailscale", ["Connect"])).status, "done");
    assert.equal(on, 1);
    const wrong = await icon("Tailscale", ["Nothing"]);
    assert.deepEqual(
      [wrong.status, wrong.data.text],
      ["failed", "Connect\nExit Nodes"],
    );
    assert.match((await icon("Stats")).message, /no menu that I can read/);
    assert.ok(
      !setup()
        .gate.actions()
        .some((a) => a.name === "menu_bar_icon"),
    );
  });

  test("ACT-1 closes an app without a question, and says if it stays open", async () => {
    const s = setup({
      apps: [
        { pid: 7, name: "Safari" },
        { pid: 8, name: "Notes", unsaved: true },
      ],
    });
    const quit = (app) => s.perform({ action: "quit_app", input: { app } });
    assert.equal((await quit("spari")).status, "done");
    assert.deepEqual(
      s.mac.now().apps.map((a) => a.name),
      ["Notes"],
    );
    const { status, message } = await quit("Notes");
    assert.equal(status, "unsure");
    assert.match(message, /still open.*unsaved/);
    assert.equal(s.asked.length, 0);
  });

  test("ACT-1 the volume goes up, down, off and on again, and can be taken back", async () => {
    const s = setup({ volume: 90 });
    const change = (how) =>
      s.perform({ action: "volume", input: { change: how } });
    await change("up");
    assert.equal(s.mac.now().volume, 100);
    await change("down");
    assert.equal(s.mac.now().volume, 85);
    const { undoId } = await change("mute");
    assert.deepEqual([s.mac.now().volume, s.mac.now().muted], [85, true]);
    await s.gate.undo(undoId);
    assert.equal(s.mac.now().muted, false);
    assert.equal((await s.perform({ action: "volume" })).status, "failed");
  });

  test("ACT-5 takes back reminders, events, texts, volume, windows and the clipboard, once", async () => {
    const s = setup({
      controls: [field("Note", "old")],
      clipboard: { text: "before", secret: false },
    });
    const steps = [
      { action: "add_reminder", input: { title: "Milk" } },
      {
        action: "add_event",
        input: { title: "Lunch", start: "2027-01-05T12:00" },
      },
      { action: "fill", ref: 1, text: "new" },
      { action: "volume", input: { level: 5 } },
      { action: "arrange_windows", input: { how: "left" } },
      { action: "clipboard", text: "new", input: { do: "write" } },
    ];
    for (const step of steps) {
      const { undoId } = await s.perform(step);
      assert.ok(undoId, step.action);
      assert.equal((await s.gate.undo(undoId)).status, "done", step.action);
      assert.equal((await s.gate.undo(undoId)).status, "failed", step.action);
    }
    const { controls, volume, clipboard } = s.mac.now();
    assert.deepEqual(
      [s.mac.added, controls[0].text, volume, clipboard.text],
      [[], "old", 50, "before"],
    );
    const { undoId } = await s.perform({
      action: "fill",
      ref: 1,
      text: "mine",
    });
    s.mac.change({ controls: [field("Note", "the user went on")] });
    assert.equal((await s.gate.undo(undoId)).status, "failed");
  });

  test("ACT-6 numbers, mail addresses and folders never leave the gate", async () => {
    const s = setup({
      people: [
        {
          id: "c1",
          name: "Priya",
          phones: [{ label: "home", number: "+00 555" }],
          emails: [{ address: "p@example.com" }],
        },
      ],
      files: [{ path: "/Volumes/secret folder/Rent.pdf", name: "Rent.pdf" }],
    });
    const person = await s.perform({
      action: "find_person",
      input: { name: "Priya" },
    });
    assert.deepEqual(person.data, {
      results: [{ kind: "person", id: "person 1", label: "Priya" }],
    });
    const file = await s.perform({
      action: "find_files",
      input: { words: "rent" },
    });
    assert.doesNotMatch(
      JSON.stringify([person, file]),
      /555|example\.com|secret folder/,
    );
  });

  test("ACT-7 no action runs a command or a script by a side door", async () => {
    const s = setup({
      settings: { macShortcuts: ["Lights"] },
      files: [{ path: "/u/x.sh", name: "x.sh" }],
    });
    for (const name of ["Other", "lights", "Lights --help", "-h"]) {
      const { status } = await s.perform({
        action: "run_shortcut",
        input: { name },
      });
      assert.equal(status, "refused", name);
    }
    assert.equal(s.asked.length, 0);
    await s.perform({ action: "run_shortcut", input: { name: "Lights" } });
    const [, run] = s.mac.calls.find(([name]) => name === "program.start");
    assert.deepEqual(
      [run.program, run.args],
      ["/usr/bin/shortcuts", ["run", "Lights"]],
    );
    await s.perform({ action: "find_files", input: { words: "x" } });
    assert.equal(
      (await s.perform({ action: "open", input: { file: "file 1" } })).status,
      "refused",
    );
  });

  test("ACT-9 what was copied in an app the user said no to isn’t told", async () => {
    const clipboard = { text: "Total 799", secret: false, copiedFrom: "a.b" };
    const permission = (id) => (id === "a.b" ? "no" : "ask");
    const s = setup({ clipboard, others: { eyes: { permission } } });
    const read = { action: "clipboard", input: { do: "read" } };
    const refused = await s.perform(read);
    assert.equal(refused.status, "refused");
    assert.doesNotMatch(JSON.stringify(refused), /799/);
    s.mac.change({ clipboard: { ...clipboard, copiedFrom: "c.d" } });
    assert.equal((await s.perform(read)).data.text, "Total 799");
  });

  test("ACT-9 leaves a secret on the clipboard alone", async () => {
    await Promise.all(
      [
        { text: "hunter2", secret: true },
        { text: "hunter2", secret: null },
        {
          text: "hunter2",
          secret: false,
          copiedFrom: "com.1password.1password",
        },
      ].map(async (clipboard) => {
        const s = setup({ clipboard, controls: [field("Note", "")] });
        const read = await s.perform({
          action: "clipboard",
          input: { do: "read" },
        });
        assert.equal(read.status, "refused");
        assert.doesNotMatch(JSON.stringify(read), /hunter2/);
        assert.equal(
          (await s.perform({ action: "press_keys", text: "primary+v" })).status,
          "refused",
        );
        assert.equal(
          (
            await s.perform({
              action: "choose_menu",
              input: { path: ["Edit", "Paste"] },
            })
          ).status,
          "refused",
        );
        assert.deepEqual(s.did(), []);
        // Isaac’s own text may replace it, but the secret isn’t kept for undo.
        const { undoId } = await s.perform({
          action: "clipboard",
          text: "x",
          input: { do: "write" },
        });
        assert.equal(undoId, undefined);
      }),
    );
    const s = setup({ clipboard: { text: "hello", secret: false } });
    assert.equal(
      (await s.perform({ action: "clipboard", input: { do: "read" } })).data
        .text,
      "hello",
    );
  });

  test("ACT-1 deleting in Finder with the keyboard shows what is selected", async () => {
    const s = setup({
      app: finder,
      answer: "no",
      controls: [
        {
          ref: "i",
          role: "row",
          name: "Taxes",
          state: { selected: true, focused: true },
        },
      ],
    });
    await s.perform({ action: "press_keys", text: "primary+backspace" });
    assert.equal(s.asked[0].kind, "delete");
    assert.ok(
      s.asked[0].receipt.some(
        (r) => r.label === "Selected" && r.value === "Taxes",
      ),
    );
  });

  test("ACT-1 finds a chat through the search, and never guesses between two", async () => {
    let s;
    const search = field("Search", "", {
      ref: "q",
      role: "search box",
      x: 10,
      y: 20,
      state: {},
    });
    const row = (ref, more) => ({
      ref,
      role: "row",
      name: "Priya",
      x: 0,
      y: 100,
      w: 200,
      h: 40,
      ...more,
    });
    const start = {
      app: whatsapp,
      controls: [search],
      people: [{ id: "c", name: "Priya" }],
    };
    const open = async () => {
      await s.perform({ action: "find_person", input: { name: "Priya" } });
      return s.perform({ action: "open_chat", input: { person: "person 1" } });
    };
    const chat = () =>
      s.mac.change({
        words: [{ text: "Priya", x: 310, y: 10, w: 90, h: 20 }],
        controls: [field("Message", "")],
      });
    s = setup(start);
    const opening = open();
    while (!s.did().includes("setText")) await wait(10);
    s.mac.change({ controls: [search, row("r1", { does: chat })] });
    assert.equal((await opening).status, "done");
    s = setup({
      ...start,
      controls: [search, row("r1"), row("r2", { y: 200 })],
    });
    const two = await open();
    assert.equal(two.status, "failed");
    assert.deepEqual(s.did(), []);
    const none = setup({ people: start.people });
    await none.perform({ action: "find_person", input: { name: "Priya" } });
    assert.match(
      (
        await none.perform({
          action: "open_chat",
          input: { person: "person 1" },
        })
      ).message,
      /isn’t an app for messages/,
    );
  });

  test("ACT-3 typing never sends by accident", async () => {
    const s = setup({ controls: [field("Note", "")] });
    s.mac.next("setText", { fails: "not_available" });
    const { status } = await s.perform({
      action: "fill",
      ref: 1,
      text: "one\ntwo",
    });
    assert.equal(status, "failed");
    assert.ok(!s.did().includes("type"));
  });

  test("ACT-4 an address that didn’t open is unsure", async () => {
    const s = setup({ said: "open example.com" });
    s.mac.next("tabs.open", { answer: { status: "done", via: "system" } });
    const { status, message } = await s.perform({
      action: "open",
      input: { address: "example.com" },
    });
    assert.equal(status, "unsure");
    assert.match(message, /don’t see that page/);
  });
});
