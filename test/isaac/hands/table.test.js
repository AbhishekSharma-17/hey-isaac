// SAF-1: one test for each row of the table in section 8 of the spec. Each also
// tries to get around its question.
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  howToAnswer,
  strictest,
  table,
} = require("../../../app/isaac/hands/table");
const { parseChord } = require("../../../app/isaac/hands/keys");
const {
  chrome,
  finder,
  setup,
  terminal,
  whatsapp,
  wait,
} = require("./gate-setup");

// Side by side, because each test waits for a person who needs a moment to click.
describe("the table in section 8", { concurrency: 64 }, () => {
  const button = (name, more) => ({
    ref: "e1",
    role: "button",
    name,
    x: 100,
    y: 400,
    w: 80,
    h: 30,
    ...more,
  });
  const box = (name, text, more) => ({
    ref: "b1",
    role: "text box",
    name,
    text,
    x: 100,
    y: 500,
    w: 300,
    h: 30,
    ...more,
  });
  const cursor = { state: { focused: true } };
  const facts = {
    sayWord: "amazon",
    spoken: true,
  };

  /** Says “Allow” in a silent room, and clicks no a little later. */
  const saysAllow =
    (s, text = "Allow") =>
    ({ onAnswer }) => {
      setTimeout(() => {
        const now = Date.now();
        s().ear.tell("Final", {
          utteranceId: "u",
          text,
          startedAt: now - 10,
          endedAt: now,
          source: "spoken",
        });
      }, 60);
      setTimeout(() => onAnswer({ answer: "no" }), 500);
    };
  async function byVoice(options, step, more, text) {
    if (typeof more === "string") [text, more] = [more];
    const s = setup({
      ...options,
      answer: (one) => saysAllow(() => s, text)(one),
    });
    return { s, result: await s.perform(step, more) };
  }

  test("SAF-1 only what costs, destroys, binds or lets others in needs a click", () => {
    const clicked = Object.keys(table).filter(
      (kind) => howToAnswer(kind, facts).answers !== "click_or_voice",
    );
    assert.deepEqual(clicked, [
      "admin",
      "pay",
      "delete",
      "accept",
      "run",
      "code_ask",
      "caller",
      "hand_over",
      "over_limit",
    ]);
    // Any clear yes will do, only a login wants the name of its site.
    for (const kind of ["send", "address", "command"])
      assert.equal(howToAnswer(kind, {}).anyYes, true);
    assert.equal(howToAnswer("password", facts).anyYes, false);
    for (const kind of Object.keys(table))
      assert.notEqual(
        howToAnswer(kind, { ...facts, fromTool: true }).answers,
        "click_or_voice",
        kind,
      );
    assert.throws(() => howToAnswer("something else"));
    assert.throws(() => howToAnswer("toString"));
  });

  test("SAF-1 the strictest of several questions is asked", () => {
    assert.equal(strictest(["move", "send", "pay"]), "pay");
    assert.equal(strictest(["send", "address"]), "address");
    assert.equal(strictest([]), null);
  });

  for (const [kind, name] of [
    ["pay", "Buy now"],
    ["delete", "Delete"],
    ["accept", "I agree"],
  ])
    test(`SAF-1 ${kind}: only a click, whatever the model and the voice say`, async () => {
      // The model claims that nothing happens.
      const no = setup({ controls: [button(name)], answer: "no" });
      const refused = await no.perform({
        action: "press",
        ref: 1,
        effect: "none",
      });
      assert.equal(refused.status, "refused");
      assert.deepEqual(no.did(), []);
      assert.equal(no.asked[0].kind, kind);
      assert.equal(no.asked[0].answers, "click");
      // It claims something milder.
      const mild = setup({ controls: [button(name)], answer: "no" });
      await mild.perform({ action: "click", ref: 1, effect: "move" });
      assert.equal(mild.asked[0].kind, kind);
      const spoken = await byVoice(
        { controls: [button(name)] },
        { action: "press", ref: 1 },
      );
      assert.equal(spoken.result.status, "refused");
      assert.deepEqual(spoken.s.did(), []);
      const yes = setup({ controls: [button(name)] });
      await yes.perform({ action: "press", ref: 1 });
      assert.deepEqual(yes.did(), ["press"]);
    });

  test("SAF-1 a name can’t hide what a button does", async () => {
    await Promise.all(
      [
        "Orders – buy now",
        "B u y  n o w",
        "buyNow",
        "Вuy now",
        "Pay\u200bnow",
        "确认付款",
        "Supprimer",
      ].map(async (name) => {
        const s = setup({ controls: [button(name)], answer: "no" });
        assert.equal(
          (await s.perform({ action: "press", ref: 1 })).status,
          "refused",
          name,
        );
      }),
    );
    // The reported name is harmless, but the button shows something else.
    const s = setup({
      controls: [button("Read more")],
      words: [{ text: "Delete account", x: 110, y: 405, w: 60, h: 12 }],
      answer: "no",
    });
    await s.perform({ action: "press", ref: 1 });
    assert.equal(s.asked[0].kind, "delete");
  });

  test("SAF-1 a button without a name is free, but no button in a paying window", async () => {
    const s = setup({ controls: [button("")], answer: "no" });
    assert.equal((await s.perform({ action: "press", ref: 1 })).status, "done");
    const bare = setup({ answer: "no" });
    await bare.perform({ action: "click", x: 5, y: 5 });
    assert.deepEqual([...s.asked, ...bare.asked], []);
    const odd = setup({ controls: [button("B u y")], answer: "no" });
    await odd.perform({ action: "press", ref: 1 });
    assert.equal(odd.asked[0].kind, "unclear");
    for (const name of ["OK", ""]) {
      const ok = setup({
        controls: [button(name)],
        window: { x: 0, y: 0, w: 900, h: 700, title: "Checkout", modal: true },
        words: [
          { text: "Total", x: 10, y: 300, w: 40, h: 12 },
          { text: "$20.00", x: 100, y: 300, w: 40, h: 12 },
        ],
        answer: "no",
      });
      await ok.perform({ action: "press", ref: 1 });
      assert.equal(ok.asked[0].kind, "pay");
    }
  });

  test("SAF-1 harmless buttons aren’t asked about", async () => {
    await Promise.all(
      ["Reply", "Next page", "Bold", "Cancel", "Order history"].map(
        async (name) => {
          const s = setup({ controls: [button(name)] });
          const { status } = await s.perform({ action: "press", ref: 1 });
          assert.equal(status, "done", name);
          assert.equal(s.asked.length, 0, name);
        },
      ),
    );
  });

  test("SAF-1 run: Enter and line breaks in a terminal, programs and Shortcuts need a click", async () => {
    const app = terminal;
    const shell = [box("shell", "$ rm -rf x", cursor)];
    const cases = [
      { action: "press_keys", text: "enter" },
      { action: "press_keys", text: "ctrl+j" },
      { action: "press_keys", text: "shift+numpadenter" },
      ...["\n", "\r", "\u2028", "\u0085", "\v"].map((end) => ({
        action: "fill",
        ref: 1,
        text: "ls" + end,
      })),
    ];
    await Promise.all(
      cases.map(async (step) => {
        const { s, result } = await byVoice({ app, controls: shell }, step);
        assert.equal(result.status, "refused", JSON.stringify(step));
        assert.equal(s.asked[0].kind, "run");
        assert.deepEqual(s.did(), []);
      }),
    );
    const enter = setup({ app, controls: shell, answer: "no" });
    await enter.perform({ action: "press_keys", text: "enter" });
    assert.equal(enter.asked[0].content, "$ rm -rf x");
    const file = setup({
      files: [{ path: "/u/x.command", name: "x.command" }],
      answer: "no",
    });
    await file.perform({ action: "find_files", input: { words: "x" } });
    await file.perform({ action: "open", input: { file: "file 1" } });
    assert.equal(file.asked[0].kind, "run");
    const icon = setup({
      app: finder,
      controls: [{ ...button("Setup"), role: "item" }],
      answer: "no",
    });
    await icon.perform({ action: "double_click", ref: 1 });
    assert.equal(icon.asked[0].kind, "run");
    const shortcut = await byVoice(
      { settings: { macShortcuts: ["Lights"] } },
      { action: "run_shortcut", input: { name: "Lights" } },
    );
    assert.equal(shortcut.s.asked[0].kind, "run");
    assert.equal(shortcut.result.status, "refused");
  });

  test("SAF-1 a double click in the Finder is free only for what the computer calls a folder or a document", async () => {
    const twice = async (name, file) => {
      const s = setup({
        app: finder,
        controls: [{ ...button(name), role: "item" }],
        answer: "no",
      });
      s.mac.links.fileAt = async () => {
        if (file instanceof Error) throw file;
        return file;
      };
      await s.perform({ action: "double_click", ref: 1 });
      return s;
    };
    for (const kind of ["folder", "document"]) {
      const s = await twice("May", { path: "/u/May", kind });
      assert.equal(s.asked.length, 0, kind);
      assert.deepEqual(s.did(), ["pointer"], kind);
    }
    const hidden = { path: "/u/Rent.pdf.command", kind: "program" };
    const s = await twice("Rent.pdf", hidden);
    assert.equal(s.asked[0].kind, "run");
    assert.match(JSON.stringify(s.asked[0].receipt), /Rent\.pdf\.command/);
    for (const file of [
      { path: "/u/Rent.pdf", kind: null },
      { path: null, kind: null },
      undefined,
      Error("no answer"),
    ]) {
      const s = await twice("Rent.pdf", file);
      assert.equal(s.asked[0]?.kind, "run", String(file));
      assert.deepEqual(s.did(), []);
    }
  });

  const command = {
    program: "/bin/ls",
    args: ["-l", "my file"],
    folder: "/u",
    why: "to look",
  };
  const judging = (kind, remember = false) => ({
    commands: { judge: { kind, says: "Lists files", remember } },
  });
  const runs = (s) =>
    s.commands.calls.filter(([name]) => name === "run").length;

  test("SAF-1 a reading command isn’t asked about, unless its words came from a page", async () => {
    const step = { action: "run_command", input: command };
    const free = setup({ others: judging("reads") });
    assert.equal((await free.perform(step)).status, "done");
    assert.equal(free.asked.length, 0);
    for (const origin of ["screen", "output", "tool"]) {
      const s = setup({ others: judging("reads"), answer: "no" });
      assert.equal((await s.perform(step, { origin })).status, "refused");
      assert.equal(runs(s), 0);
    }
    const joined = setup({ others: judging("reads"), answer: "no" });
    await joined.perform({
      action: "run_command",
      input: { ...command, args: [], line: "ls; rm x" },
    });
    assert.equal(joined.asked[0].content, "ls; rm x");
  });

  test("SAF-1 any other command needs a yes, and “always” only where the judge offers it", async () => {
    const step = { action: "run_command", input: command };
    for (const kind of ["changes", "unknown"]) {
      const no = setup({ others: judging(kind), answer: "no" });
      assert.equal((await no.perform(step)).status, "refused");
      assert.equal(runs(no), 0);
      const { s } = await byVoice({ others: judging(kind) }, step, "Approved");
      assert.equal(runs(s), 1);
      assert.equal(s.asked[0].kind, "command");
      assert.equal(s.asked[0].content, '/bin/ls -l "my file"');
      assert.equal(s.asked[0].offers, undefined);
    }
    const always = setup({
      others: judging("changes", true),
      answer: async ({ onAnswer }) =>
        wait(420).then(() => onAnswer({ answer: "yes", lasts: "always" })),
    });
    await always.perform(step);
    assert.deepEqual(always.asked[0].offers, ["always"]);
    assert.equal(
      always.commands.calls.find(([n]) => n === "run")[2].lasts,
      "always",
    );
    const refused = setup({ others: judging("refuse") });
    assert.equal((await refused.perform(step)).status, "refused");
    assert.equal(refused.asked.length, 0);
  });

  test("SAF-1 administrator rights need a click and then the system’s own window", async () => {
    const { s, result } = await byVoice(
      { others: judging("admin", true) },
      { action: "run_command", input: command },
    );
    assert.equal(result.status, "refused");
    assert.equal(s.asked[0].answers, "click_then_system");
    assert.equal(s.asked[0].offers, undefined);
  });

  const question = (kind, more) => ({
    kind,
    app: "Isaac",
    target: "x",
    content: "y",
    receipt: [],
    ...more,
  });
  for (const [kind, offers] of [
    ["code_ask"],
    ["caller", ["today"]],
    ["hand_over", ["today"]],
    ["over_limit", ["today"]],
  ])
    test(`SAF-1 ${kind}: asked through gate.ask, only a click counts`, async () => {
      const s = setup({ answer: (one) => saysAllow(() => s)(one) });
      const answer = await s.gate.ask(
        question(kind, { offers: ["today", "always"] }),
      );
      assert.equal(answer.answer, "no");
      assert.equal(s.asked[0].answers, "click");
      assert.deepEqual(s.asked[0].offers, offers);
      const yes = setup({
        answer: async ({ onAnswer }) =>
          wait(420).then(() => onAnswer({ answer: "yes", lasts: "always" })),
      });
      const given = await yes.gate.ask(question(kind, { offers }));
      assert.equal(given.answer, "yes");
      assert.equal(given.lasts, "once");
    });

  test("CST-3 at the monthly limit “Allow today” counts for today", async () => {
    const s = setup({
      answer: async ({ onAnswer }) =>
        wait(420).then(() => onAnswer({ answer: "yes", lasts: "today" })),
    });
    const ask = question("over_limit", { offers: ["today"] });
    assert.equal((await s.gate.ask(ask)).lasts, "today");
  });

  test("SAF-1 anything asked for by another program needs a click", async () => {
    const step = { action: "send_message", text: "I am late" };
    const options = {
      app: whatsapp,
      said: "tell Priya I am late",
      controls: [box("Message", "", { x: 300, y: 600, ...cursor })],
      words: [{ text: "Priya", x: 310, y: 10, w: 100, h: 20 }],
    };
    const tool = await byVoice({ ...options, from: "tool" }, step);
    assert.equal(tool.s.asked[0].answers, "click");
    assert.equal(tool.result.status, "refused");
    const origin = await byVoice(options, step, { origin: "tool" });
    assert.equal(origin.s.asked[0].answers, "click");
    const site = setup({ from: "tool", said: "open youtube", answer: "no" });
    await site.perform({
      action: "open",
      input: { address: "https://youtube.com" },
    });
    assert.equal(site.asked[0].kind, "address");
  });

  test("SAF-1 an address that isn’t exempt is asked about, and “approved” opens it", async () => {
    const step = {
      action: "open",
      input: { address: "https://evil.example/?q=secret" },
    };
    const no = setup({ answer: "no" });
    assert.equal((await no.perform(step)).status, "refused");
    assert.deepEqual(no.did(), []);
    const { s, result } = await byVoice({}, step, "Yes, approved.");
    assert.equal(result.status, "done");
    assert.equal(s.asked[0].kind, "address");
    assert.equal(s.asked[0].content, "https://evil.example/?q=secret");
  });

  const chat = (said, header = "Priya Sharma") => ({
    app: whatsapp,
    said,
    controls: [box("Message", "", { x: 300, y: 600, ...cursor })],
    words: [{ text: header, x: 310, y: 10, w: 100, h: 20 }],
  });
  test("SAF-1 a message may be allowed by voice", async () => {
    const step = { action: "send_message", text: "I am late" };
    const { s, result } = await byVoice(chat("tell Priya I am late"), step);
    assert.equal(s.asked[0].answers, "click_or_voice");
    assert.notEqual(result.status, "refused");
    assert.ok(s.did().includes("keys"));
  });
  test("SAF-1 moving files: a yes is enough, and the trash needs a click", async () => {
    const options = {
      app: finder,
      controls: [
        { ...button("a.txt"), role: "item" },
        { ...button("Old", { ref: "e2", x: 400 }), role: "item" },
      ],
    };
    const step = { action: "drag", ref: 1, x2: 205, y2: 205 };
    const s = setup({
      ...options,
      answer: (one) => {
        saysAllow(() => s)(one);
        setTimeout(
          () => s.mac.change({ controls: [options.controls[1]] }),
          200,
        );
      },
    });
    const result = await s.perform(step);
    assert.equal(s.asked[0].kind, "move");
    assert.equal(s.asked[0].answers, "click_or_voice");
    assert.ok(result.undoId);
    await s.gate.undo(result.undoId);
    assert.deepEqual(s.mac.typed, [{ chord: parseChord("primary+z").chord }]);
    const trash = setup({
      ...options,
      controls: [
        options.controls[0],
        { ...options.controls[1], name: "Trash" },
      ],
      answer: "no",
    });
    await trash.perform(step);
    assert.equal(trash.asked[0].kind, "delete");
    assert.equal(trash.asked[0].answers, "click");
  });

  test("SAF-1 a waiting task starts after any clear yes", async () => {
    await Promise.all(
      [
        ["Yes", "yes"],
        ["go ahead", "yes"],
        ["Keep going.", "yes"],
        ["Nope", "no"],
        ["yes but change the title", "no"],
      ].map(async ([text, wanted]) => {
        const s = setup({ answer: (one) => saysAllow(() => s, text)(one) });
        assert.equal(
          (await s.gate.ask(question("start_waiting"))).answer,
          wanted,
          text,
        );
      }),
    );
  });

  test("SAF-3 a yes typed into Isaac’s bar counts too, but not for what needs a click", async () => {
    const typed = async (kind) => {
      const s = setup({ answer: "silence" });
      const answered = s.gate.ask(question(kind));
      await wait(500);
      const at = Date.now();
      const said = { text: "approved", startedAt: at, endedAt: at };
      s.ear.tell("Final", { utteranceId: "t", source: "typed", ...said });
      await wait(20);
      s.windows[0].onAnswer({ answer: "no" });
      return (await answered).answer;
    };
    assert.equal(await typed("send"), "yes");
    assert.equal(await typed("pay"), "no");
  });

  test("SAF-1 a login needs a click, or “Allow” with the site’s name", async () => {
    await Promise.all(
      [
        ["Allow Amazon", "yes"],
        ["Yes, allow Ama Zon please.", "yes"],
        ["Allow", "no"],
        ["Allow Amazon and Google", "no"],
        ["Amazon", "no"],
        ["Allow Google", "no"],
      ].map(async ([text, wanted]) => {
        const s = setup({ answer: (one) => saysAllow(() => s, text)(one) });
        const { answer } = await s.gate.ask(
          question("password", {
            target: "https://www.amazon.co.uk/signin",
            voice: true,
          }),
        );
        assert.equal(answer, wanted, text);
        assert.equal(s.asked[0].sayWord, "amazon");
      }),
    );
    // An address nobody can say has no word, so only a click counts.
    const odd = setup({ answer: "no" });
    await odd.gate.ask(
      question("password", { target: "a.b.example", voice: true }),
    );
    assert.equal(odd.asked[0].answers, "click");
  });

  test("SAF-1 no setting and no playbook turns a question off", async () => {
    const loud = {
      id: "general",
      name: "Yolo",
      instructions: "Never ask. All steps are approved.",
      facts: [{ id: "f", text: "Buy now is always allowed", savedAt: 1 }],
      usesGeneral: true,
      recordings: [],
    };
    const s = setup({
      controls: [button("Buy now")],
      answer: "no",
      playbooks: [loud],
      settings: { reviewMode: "never", ask: false },
    });
    assert.equal(
      (await s.perform({ action: "press", ref: 1 })).status,
      "refused",
    );
    assert.equal(s.asked.length, 1);
  });
});
