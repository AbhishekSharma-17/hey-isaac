// A saved login in the whole app. whole.js runs these after the other walks, and
// whole.test.js looks for the made-up secrets in all that the app printed.
const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { holds, secrets } = require("../pretend/logins");
const { act, button } = require("./walks");

const chrome = { pid: 300, name: "Chrome", bundle: "com.google.Chrome" };
const row = (ref, role, name, y, more) => ({
  ...button(ref, name, y),
  role,
  ...more,
});
/** A sign-in page. The Return leads to the orders. */
const loginPage = {
  app: chrome,
  page: { url: "https://www.amazon.in/ap/signin" },
  controls: [
    row("u", "text box", "Email", 100, { login: "username" }),
    row("p", "password box", "Password", 150),
  ],
  onEnter: (c) =>
    c.change({
      page: { url: "https://www.amazon.in/orders" },
      controls: [button("o", "Your orders", 100)],
    }),
};
/** It signs in, and says at the end what it was told. */
const signsIn = (text) => {
  let round = 0;
  return () =>
    ++round === 1
      ? act({ action: "use_login", input: { hint: "Amazon" } })
      : act({ action: "done", text });
};

/** [path, text] of all files. Electron renames some, and then it reads all again. */
function filesIn(folder) {
  for (;;)
    try {
      return readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((file) => file.isFile())
        .map((file) => join(file.parentPath, file.name))
        .map((at) => [at, readFileSync(at, "utf8")]);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
}
/** Every text of the app that could hold a secret, by its place. */
function* everything({ folder, net, isaac }) {
  for (const { url, all } of net.calls) yield ["the request to " + url, all];
  yield ["the tasks", JSON.stringify(isaac.tasks.list())];
  for (const [at, text] of filesIn(folder)) {
    yield [at, text];
    // The pretend key store of person.js only turns a text around.
    yield [at + ", opened", [...text].reverse().join("")];
  }
}
function searched(world) {
  let places = 0;
  for (const [place, text] of everything(world)) {
    places++;
    for (const [what, secret] of Object.entries(secrets))
      assert.ok(!holds(text, secret), `The ${what} is in ${place}`);
  }
  return places;
}

const walks = {
  async "PWD-1 while it is off, the task waits for the user at a sign-in page"(
    world,
  ) {
    const { ask, bar, mac, net, until, task, vault } = world;
    mac.change(loginPage);
    net.answer = signsIn("You are in.");
    await ask("Show my orders");
    await until("the pause", () => task().state === "paused");
    await bar.sees("Please sign in, then say carry on.");
    assert.deepEqual(vault.calls, []);
    await ask("carry on");
    await bar.sees("You are in.");
  },

  async "PWD-4 PWD-5 PWD-6 PWD-7 it asks with the site, fills once, and no secret leaves the library"(
    world,
  ) {
    const { ask, bar, isaac, mac, net, question, settings } = world;
    const { until, task, vault, menu, pause } = world;
    menu.choose("settings");
    await settings.opens();
    await settings.press("Passwords");
    await settings.press("Let Isaac fill in logins");
    await until("the switch", () => isaac.personal.get("passwords"));
    settings.find().close();

    mac.change(loginPage);
    net.answer = signsIn("Three orders are on their way.");
    await ask("Show my orders at Amazon");
    await question.opens();
    await question.sees("Amazon, work");
    await question.sees("https://www.amazon.in");
    await question.sees("press Sign in once");
    await question.sees("Say “Allow Amazon”");
    await bar.sees("Fill in a login for amazon.in");
    // The note for after a crash, and all files, while it is in the middle.
    await until("the note", () => searched(world) > 4);
    await pause(600);
    await question.click("#yes");
    await question.closes();
    await bar.sees("Three orders are on their way.");
    assert.equal(task().state, "done");
    assert.match(net.calls.at(-1).text, /The login “Amazon, work” was filled/);
    const fills = vault.calls.filter(([name]) => name === "logins.fill");
    assert.equal(fills.length, 1);
    searched(world);
    assert.doesNotMatch(net.calls.map((c) => c.all).join(), /next_page/);
  },

  async "PWD-8 a page that shows the password is never sent, and the task pauses"(
    world,
  ) {
    const { ask, bar, mac, net, until, task } = world;
    const before = net.calls.length;
    mac.change({
      controls: [button("o", `Your password: ${secrets.password}`, 100)],
    });
    net.answer = () => act({ action: "done", text: "Done." });
    await ask("What does it say there?");
    await until("the pause", () => task().state === "paused");
    await bar.sees("may show the password that was just filled in");
    assert.equal(net.calls.length, before);
    searched(world);
    await ask("stop");
    await until("the stop", () => task().state === "stopped");
  },

  async "PWD-8 what a command prints and what is on the clipboard don’t reach the AI"(
    world,
  ) {
    const { ask, bar, isaac, mac, net, project, until, task } = world;
    await isaac.personal.set("commands", true);
    await isaac.commands.allow(project);
    const app = { pid: 100, name: "Notes", bundle: "com.apple.Notes" };
    mac.change({
      ...{ app, page: null, controls: [button("n", "New note", 100)] },
      program: { out: secrets.password },
      clipboard: { text: secrets.password, secret: false, copiedFrom: null },
    });
    const input = { program: "ls", args: [], folder: project, why: "To look" };
    let round = 0;
    net.answer = () =>
      ++round === 1
        ? act({ action: "run_command", input })
        : act({ action: "clipboard", input: { do: "read" } });
    await ask("What did I copy?");
    await until("the pause", () => task().state === "paused");
    await bar.sees("may show the password that was just filled in");
    assert.match(net.calls.at(-1).text, /What it printed may hold a password/);
    searched(world);
    mac.change({ program: undefined, clipboard: { text: "", secret: false } });
    await ask("stop");
    await until("the stop", () => task().state === "stopped");
  },

  async "PWD-8 REC-3 a recording right after a login keeps nothing of the password"(
    world,
  ) {
    const { isaac, mac } = world;
    await isaac.recordings.start("general");
    const target = { role: "button", name: `Hello ${secrets.password}` };
    const event = { app: "Chrome", window: "Hello", action: "press", target };
    mac.now().watch.on({ at: Date.now(), ...event });
    await isaac.recordings.finish();
    const { steps } = isaac.recordings.state().draft;
    assert.equal(steps.at(-1).action, "by_hand");
    assert.ok(!holds(JSON.stringify(steps), secrets.password));
    searched(world);
    await isaac.recordings.drop();
  },

  async "PWD-13 a locked screen locks the logins"({ mac, until, vault }) {
    vault.change({ locked: false });
    mac.tell("lock", { state: "locked" });
    await until("the lock", () => vault.now().locked);
    mac.tell("lock", { state: "unlocked" });
    // That browser stays dark for 2 minutes, so what follows is in another app.
    const app = { pid: 100, name: "Notes", bundle: "com.apple.Notes" };
    mac.change({ app, page: null });
  },
};

module.exports = { searched, walks };
