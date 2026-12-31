// What a person does with the whole app, one after the other. Each builds on the
// ones before it.
const assert = require("node:assert/strict");

const act = (...steps) => ({
  calls: { act: { steps: steps.map((s) => ({ effect: "none", ...s })) } },
});
const button = (ref, name, y, does) => ({
  ref,
  role: "button",
  name,
  x: 100,
  y,
  w: 100,
  h: 30,
  does,
});

const walks = {
  async "SET-1 the first start opens the setup, and a key is enough"({
    setup,
    isaac,
    until,
  }) {
    await setup.opens();
    await setup.sees("Connect an AI");
    await setup.press("Anthropic");
    await setup.js(`document.querySelector("#key").value = "sk-ant-pretend"`);
    await setup.press("Connect");
    await until("the key", async () =>
      (await isaac.brains.connections()).some((c) => c.ready),
    );
    await setup.press("Continue");
    await setup.sees("How Isaac hears you");
    await setup.press("Continue");
    if (process.platform === "linux") {
      await setup.sees("What is different on Linux");
      await setup.press("Continue");
    }
    await setup.sees("Isaac is ready");
    await setup.press("Start");
    await setup.closes();
    assert.equal(isaac.personal.get("isSetUp"), true);
  },

  async "SET-1 CAL-6 after the setup the bar is open, listens, and takes what is typed"({
    bar,
    isaac,
    isListening,
    until,
    shortcut,
  }) {
    await bar.opens();
    await until("the keyboard", () =>
      bar.js("document.hasFocus() && document.activeElement?.id === 'text'"),
    );
    await until("the microphone", isListening);
    await bar.js(`document.querySelector("#text").value = "half a sent"`);
    shortcut();
    await bar.closes();
    await until("the microphone to go off", () => !isListening());
    // The other walks turn the microphone on themselves.
    await isaac.personal.set("whenOpened", "type");
    shortcut();
    await bar.opens();
    assert.equal(
      await bar.js(`document.querySelector("#text").value`),
      "half a sent",
    );
    await bar.js(`document.querySelector("#text").value = ""`);
  },

  async "a typed request leads to steps, and the answer appears"({
    ask,
    bar,
    mac,
    net,
    until,
    task,
  }) {
    const pressed = [];
    mac.change({
      controls: [button("new", "New note", 100, () => pressed.push("new"))],
    });
    let round = 0;
    net.answer = () =>
      ++round === 1
        ? act({ action: "press", ref: 1 })
        : act({ action: "done", text: "The note is there." });
    await ask("Make a new note");
    await bar.sees("The note is there.");
    assert.deepEqual(pressed, ["new"]);
    await until("the end of the task", () => task().state === "done");
    assert.match(net.calls.at(-1).text, /Make a new note/);
  },

  async "CTL-1 Pause stops the next step, and a click on it goes on"(world) {
    const { ask, bar, mac, net, until, task, pause } = world;
    const pressed = await twoButtons(world);
    await ask("Press both buttons");
    await until("the first step", () => pressed.length === 1);
    await bar.click("Pause");
    await until("the pause", () => task().state === "paused");
    net.release();
    await pause(700); // longer than a double click, and time for a wrong step
    assert.deepEqual(pressed, ["one"]);
    await bar.click("Go on");
    await bar.sees("Both are pressed.");
    assert.deepEqual(pressed, ["one", "two"]);
  },

  async "CTL-1 Esc pauses too, and Stop ends the task"(world) {
    const { ask, mac, net, until, task, pause } = world;
    const pressed = await twoButtons(world);
    await ask("Press both buttons again");
    await until("the first step", () => pressed.length === 1);
    const [, id] = mac.calls.findLast(([name]) => name === "hotkeys.register");
    mac.tell("hotkey", { id, phase: "down" });
    await until("the pause", () => task().state === "paused");
    await bar.click("Stop");
    await until("the stop", () => task().state === "stopped");
    net.release();
    await pause(300);
    assert.deepEqual(pressed, ["one"]);
    await until(
      "Esc to be free again",
      () =>
        mac.calls.findLast(([name]) => name.startsWith("hotkeys."))[0] ===
        "hotkeys.release",
    );
  },

  async "TSK-4 a correction reaches the AI before the next step"(world) {
    const { ask, bar, net, until, task } = world;
    const pressed = await twoButtons(world);
    await ask("Press these two buttons");
    await until("the first step", () => pressed.length === 1);
    net.answer = (text) =>
      act({
        action: "done",
        text: text.includes("only the first one")
          ? "Only the first one, as you said."
          : "I didn’t hear that.",
      });
    await ask("only the first one");
    net.release();
    await bar.sees("Only the first one, as you said.");
    assert.deepEqual(pressed, ["one"]);
    assert.deepEqual(task().corrections, ["only the first one"]);
  },

  async "ACT-1 “find the invoice and open it” works with the ids the AI is shown"({
    ask,
    bar,
    mac,
    net,
  }) {
    mac.change({
      files: [
        { path: "/u/old/invoice-april.pdf", name: "invoice-april.pdf" },
        { path: "/u/invoice-may.pdf", name: "invoice-may.pdf" },
      ],
    });
    let round = 0;
    net.answer = (text) => {
      if (++round === 1)
        return act({ action: "find_files", input: { words: "invoice" } });
      if (round > 2) return act({ action: "done", text: "May is open." });
      // It knows only what it is shown, and copies that.
      const shown = JSON.parse(text).at(-1).content.at(-1).text;
      const file = shown.match(/(file \d+), "invoice-may\.pdf"/)?.[1];
      return act({ action: "open", input: { file } });
    };
    await ask("Find the invoice for May and open it");
    await bar.sees("May is open.");
    const opened = mac.calls.filter(([name]) => name === "files.open");
    assert.deepEqual(opened, [["files.open", "/u/invoice-may.pdf"]]);
    const all = net.calls.map((c) => c.text).join();
    assert.doesNotMatch(all, /\/u\//, "folders stay here");
  },

  async "SHW-11 “sketch” draws the points of the AI at their place on the screen"({
    ask,
    bar,
    isaac,
    mac,
    net,
    page,
    until,
  }) {
    mac.change({ controls: [button("a", "Harbour", 100)] });
    const points = [
      { x: 100, y: 50 },
      { x: 200, y: 150 },
      { x: 300, y: 50 },
    ];
    net.answer = () => ({
      text: "This way.",
      calls: { mark: { marks: [{ tool: "freehand", points }] } },
    });
    const paths = `[...document.querySelectorAll(".freehand path.ink")].map((p) => { const { x, y, width, height } = p.getBoundingClientRect(); return [x + scrollX, y, width, height].map(Math.round); })`;
    const marks = page("marks.html");
    await ask("Draw an arrow to the harbour");
    await bar.sees("This way.");
    assert.doesNotMatch(net.calls.at(-1).all, /freehand/);
    assert.equal(
      (await marks.js(paths))?.length ?? 0,
      0,
      "nobody asked for it",
    );

    await ask("Sketch the way to the harbour");
    const [drawn] = await until("the sketch", async () => {
      const all = await marks.js(paths).catch(() => null);
      return all?.length && all;
    });
    assert.match(net.calls.at(-1).all, /freehand/);
    const { area, width, height } = isaac.eyes.latest();
    const { x, y } = await marks.find().getBounds();
    const [across, down] = [area.w / width, area.h / height];
    assert.deepEqual(
      drawn,
      [
        area.x + 100 * across - x,
        area.y + 50 * down - y,
        200 * across,
        100 * down,
      ].map(Math.round),
    );
    mac.change({ controls: [button("b", "Other", 300)] });
    await until(
      "the sketch to go",
      async () => !(await marks.js(paths)).length,
    );
  },

  async "SAF-1 it asks before it sends, and only a real click allows it"(
    world,
  ) {
    const { ask, bar, mac, net, question, until, pause, task } = world;
    const pressed = [];
    const send = () => {
      const does = ({ change }) => {
        pressed.push("send");
        change({ controls: [button("n", "Sent", 100)] }); // or it isn't sure
      };
      mac.change({ controls: [button("s", "Send", 100, does)] });
      let round = 0;
      net.answer = () =>
        ++round === 1
          ? act({ action: "press", ref: 1, effect: "send" })
          : act({ action: "done", text: "It is sent." });
    };
    send();
    await ask("Press the button there");
    await question.opens();
    await question.sees("Send");
    await pause(600);
    await question.js(`document.querySelector("#yes").click()`);
    await pause(200);
    assert.deepEqual(pressed, [], "a click by a program allows nothing");
    await question.click("#yes");
    await question.closes();
    await bar.sees("It is sent.");
    assert.deepEqual(pressed, ["send"]);

    send();
    await ask("Press that button once more");
    await question.opens();
    await question.click("#no");
    await question.closes();
    await until("the task to rest", () => task().state !== "running");
    assert.deepEqual(pressed, ["send"]);

    send();
    await ask("And press it again");
    await question.opens();
    await ask("yes");
    await bar.sees("didn’t know what to do with this");
    assert.ok(question.isThere(), "typing allows nothing");
    await ask("no");
    await question.closes();
    await until("the task to rest", () => task().state !== "running");
    assert.deepEqual(pressed, ["send"]);
  },

  async "MEM-1 “run” starts a playbook with its instructions, then General is back"(
    world,
  ) {
    const { ask, bar, isaac, mac, net, until, task } = world;
    const { playbook } = await isaac.personal.save({
      id: "new",
      name: "Weekly invoices",
      instructions: "Goal: put all invoices in one list",
      usesGeneral: true,
      facts: [],
      recordings: [],
    });
    net.answer = () => act({ action: "done", text: "The list is ready." });
    await ask("run Weekly invoices");
    await bar.sees("The list is ready.");
    assert.equal(task().playbookId, playbook.id);
    assert.match(net.calls.at(-1).all, /put all invoices in one list/);
    await until("General", () => isaac.personal.active().id === "general");
    // The same with its own shortcut, which only opens it.
    const keys = "ctrl+alt+w";
    await isaac.personal.set("shortcuts", [
      { action: "playbook", keys, playbookId: playbook.id },
    ]);
    const id = await until(
      "the shortcut",
      () =>
        mac.calls.find(
          ([name, , chord]) => name === "hotkeys.register" && chord === keys,
        )?.[1],
    );
    mac.tell("hotkey", { id, phase: "down" });
    await bar.sees("You are in “Weekly invoices” now.");
    assert.equal(isaac.personal.active().id, playbook.id);
    await isaac.personal.open("general");
  },

  async "MEM-5 “remember…” is saved by the click on Save, and the AI is told"({
    ask,
    bar,
    isaac,
    net,
    until,
  }) {
    const facts = () => isaac.personal.playbooks()[0].facts;
    await ask("remember that my printer is called Bruno");
    await bar.sees("My printer is called Bruno");
    assert.equal(facts().length, 0);
    await bar.press("Save");
    await until("the fact", () => facts().length === 1);
    await bar.sees("Saved.");
    net.answer = () => ({ text: "Bruno." });
    await ask("What is my printer called?");
    await bar.sees("Bruno.");
    assert.match(net.calls.at(-1).all, /My printer is called Bruno/);
  },

  async "CMD-1 a command that changes something is asked about, one that reads isn’t"({
    ask,
    bar,
    project,
    isaac,
    mac,
    net,
    question,
    until,
  }) {
    await isaac.personal.set("commands", true);
    await isaac.commands.allow(project);
    const run = (program, ...args) => {
      let round = 0;
      const input = { program, args, folder: project, why: "To see the files" };
      net.answer = () =>
        ++round === 1
          ? act({ action: "run_command", input })
          : act({ action: "done", text: `${program} is over.` });
    };
    const started = () =>
      mac.calls.filter(
        ([name, how]) =>
          name === "program.start" &&
          JSON.stringify(how).includes("notes-from-the-test"),
      ).length;
    run("ls", "-l", "notes-from-the-test");
    await ask("List the notes");
    await bar.sees("ls is over.");
    assert.equal(started(), 1);
    assert.ok(!question.isThere());
    run("mkdir", "notes-from-the-test");
    await ask("Make a folder for the notes");
    await question.opens();
    await question.sees("mkdir notes-from-the-test");
    assert.equal(started(), 1);
    await question.click("#yes");
    await bar.sees("mkdir is over.");
    assert.equal(started(), 2);

    // A program that goes on after Stop is something to know about.
    let end;
    const done = new Promise((resolve) => (end = resolve));
    mac.change({ program: { done } });
    run("ls", "notes-from-the-test");
    await ask("List the notes for ever");
    await until("the program", () => started() === 3);
    mac.next("program.stop", { answer: { status: "unsure" } });
    await bar.click("Stop");
    await bar.sees("Part of it may still be running.");
    mac.change({ program: undefined });
    end({ code: 1 });
  },

  async "MIC-3 CTL-3 spoken words lead to steps, and “stop” ends them"(world) {
    const { bar, isListening, menu, net, say, task, until } = world;
    const pressed = await twoButtons(world);
    menu.choose("listen");
    await until("the microphone", isListening);
    await say("hey isaac press them both");
    await until("the first step", () => pressed.length === 1);
    assert.match(task().request, /press them both/);
    await say("stop");
    await until("the stop", () => task().state === "stopped");
    net.release();
    assert.deepEqual(pressed, ["one"]);
    menu.choose("stop"); // nothing runs, so it means the microphone
    await until("the microphone to go off", () => !isListening());
    assert.ok(bar.find());
  },

  async "CST-3 MIC-4 at the monthly limit no sound leaves before the user allows it"({
    bar,
    isaac,
    isListening,
    menu,
    net,
    question,
    say,
    until,
    task,
  }) {
    const { brains, personal } = isaac;
    const there = () => net.sounds.filter((url) => /elevenlabs/.test(url));
    await brains.connect({ id: "elevenlabs", key: "pretend" });
    const speech = { connection: "elevenlabs", model: "scribe_v3" };
    await personal.set("models", { ...personal.get("models"), speech });
    const one = { ...speech, role: "speech", newIn: 0, out: 0 };
    await brains.book({ ...one, cacheRead: 0, cacheWrite: 0, audioSec: 3600 });
    await personal.set("monthlyLimit", 0.1);
    menu.choose("listen");
    await until("the microphone", isListening);
    await say("open the first letter");
    await question.opens();
    await question.sees("Isaac now reads your voice on this computer");
    await question.sees("Send what you say next to ElevenLabs again?");
    await until("the words from here", () =>
      /first letter/.test(task().request),
    );
    assert.deepEqual(there(), []);
    await question.click("#offers button");
    // The task costs money too, and asks for itself.
    await question.opens();
    await question.sees("Go on with this task?");
    await question.click("#no");
    await until("the pause", () => task().state === "paused");
    await isaac.tasks.stop("button");
    await say("open the second letter");
    await until("the service", () => there().length === 1);
    await isaac.tasks.stop("button");
    menu.choose("stop");
    await until("the microphone to go off", () => !isListening());
    await personal.set("monthlyLimit", null);
    await brains.disconnect("elevenlabs");
    const { speech: _, ...others } = personal.get("models");
    await personal.set("models", others);
  },

  async "SAF-1 “go ahead” starts the waiting task and says nothing else to it"(
    world,
  ) {
    const { ask, isaac, isListening, mac, menu, net, pause } = world;
    const { question, say, task, until } = world;
    const over = Promise.withResolvers();
    mac.change({ controls: [button("n", "New", 100)] });
    net.answer = async () => {
      await over.promise;
      return act({ action: "done", text: "Fine." });
    };
    await ask("The first job");
    await until("the first job", () => task().state === "running");
    await isaac.tasks.start("The second job");
    await isaac.tasks.stop("button");
    await question.opens();
    menu.choose("listen");
    await until("the microphone", isListening);
    await say("go ahead");
    await until("the second job", () => task().state === "running");
    await pause(2500); // so long as sorting other words takes
    assert.equal(task().request, "The second job");
    assert.deepEqual([task().state, task().corrections], ["running", []]);
    over.resolve();
    await until("the end", () => task().state === "done");
    menu.choose("stop");
    await until("the microphone to go off", () => !isListening());
  },

  async "OUT-8 OUT-10 another program gets in only while the switch is on, and gets words only after a click"({
    menu,
    settings,
    isaac,
    mac,
    net,
    question,
    until,
  }) {
    const caller = {
      app: "Demo Editor",
      path: "/Applications/Demo Editor.app",
      signedBy: "TEAM1",
      pid: 4242,
      parents: [{ pid: 1, path: "/sbin/launchd" }],
      runner: false,
    };
    const call = (door) => {
      let out = "";
      const code = new Promise((end) =>
        door({
          ...{ caller, args: ["What is open?"], end },
          write: (text) => (out += text),
          onText() {},
          onEnd() {},
        }),
      );
      return { code, out: () => out };
    };
    assert.ok(!mac.now().call, "off at the start");
    menu.choose("settings");
    await settings.opens();
    await settings.press("Commands");
    await settings.click("#use-outside");
    const door = await until("the door", () => mac.now().call);
    net.answer = () => act({ action: "done", text: "Notes is open." });
    const first = call(door);
    await question.opens();
    await question.sees("Demo Editor");
    await question.sees("What is open?");
    assert.equal(first.out(), "");
    await question.click("#yes");
    // Its words come in a second question.
    await question.sees("Notes is open.");
    assert.equal(first.out(), "");
    await question.click("#yes");
    assert.equal(await first.code, 0);
    assert.match(first.out(), /Notes is open\./);
    assert.equal(isaac.tasks.list().at(-1).caller, "Demo Editor");

    const count = isaac.tasks.list().length;
    // Still on that page: opening it again would redraw it under the click.
    await settings.click("#use-outside");
    await until("the door to close", () => !mac.now().call);
    assert.equal(await call(door).code, 3);
    assert.ok(!question.isThere());
    assert.equal(isaac.tasks.list().length, count);
    settings.find().close();
    await settings.closes();
  },

  async "SET-2 the settings open and save"({ menu, settings, isaac, until }) {
    menu.choose("settings");
    await settings.opens();
    await settings.press("Look");
    await settings.sees("Brightness");
    await settings.press("Dark");
    await until("the setting", () => isaac.personal.get("mode") === "dark");
    settings.find().close();
    await settings.closes();
    menu.choose("settings");
    await settings.opens();
    settings.find().close();
  },
};

/** Two buttons to press, and an AI that waits between them for net.release(). */
async function twoButtons({ mac, net }) {
  const pressed = [];
  mac.change({
    controls: [
      button("one", "First", 100, () => pressed.push("one")),
      button("two", "Second", 200, () => pressed.push("two")),
    ],
  });
  let round = 0;
  const free = new Promise((resolve) => (net.release = resolve));
  net.answer = async () => {
    const n = ++round;
    if (n > 1) await free;
    if (pressed.includes("two"))
      return act({ action: "done", text: "Both are pressed." });
    return act({ action: "press", ref: pressed.length ? 2 : 1 });
  };
  return pressed;
}

const QUIT = "quitting stops what runs";

module.exports = { QUIT, act, button, twoButtons, walks };
