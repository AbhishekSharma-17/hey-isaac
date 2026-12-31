// Another program that uses the accessibility bus of the desktop, as a screen
// reader does. It presses a button without a mouse and without a key.
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { app } = require("electron");
const run = promisify(execFile);

const call = async (bus, [to, at], method, ...args) => {
  const where = ["--dest", to, "--object-path", at, "--method", method];
  return (await run("gdbus", ["call", ...bus, ...where, ...args])).stdout;
};

/** Isaac's buttons: [{ name, press }]. */
async function buttons() {
  const main = ["org.a11y.Bus", "/org/a11y/bus"];
  const at = await call(["--session"], main, "org.a11y.Bus.GetAddress");
  const bus = ["--address", at.match(/'(.*)'/)[1]];
  const ask = (e, method, ...args) =>
    call(bus, e, "org.a11y.atspi." + method, ...args);
  const nameOf = async (e) => {
    const get = "org.freedesktop.DBus.Properties.Get";
    const text = await call(bus, e, get, "org.a11y.atspi.Accessible", "Name");
    return text.match(/<['"](.*)['"]>/)?.[1];
  };
  const inside = async (e) =>
    [
      ...(await ask(e, "Accessible.GetChildren")).matchAll(
        /\('([^']+)', (?:objectpath )?'([^']+)'\)/g,
      ),
    ].map(([, to, path]) => [to, path]);
  const isIsaac = async ([to]) => {
    const about = ["org.freedesktop.DBus", "/org/freedesktop/DBus"];
    const get = "org.freedesktop.DBus.GetConnectionUnixProcessID";
    return (await call(bus, about, get, to)).includes(` ${process.pid},`);
  };
  const found = [];
  const look = async (e) => {
    for (const child of await inside(e)) {
      const role = await ask(child, "Accessible.GetRoleName");
      if (!/button/.test(role)) await look(child);
      else
        found.push({
          name: await nameOf(child),
          press: () => ask(child, "Action.DoAction", "0"),
        });
    }
  };
  const all = ["org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root"];
  for (const one of await inside(all)) if (await isIsaac(one)) await look(one);
  return found;
}

const presses = {
  async "SAF-2 PLT-2 another program’s press allows nothing, on any button"({
    clickIn,
    isaac,
    page,
    pause,
  }) {
    const question = page("question.html");
    const questions = [
      ["over_limit", ["today"], ["Allow once", "Allow today"]],
      ["command", ["always"], ["Always allow in this folder"]],
      ["share_pictures", [], ["Allow for this app"]],
    ];
    const about = { app: "Shop", target: "this", content: "", receipt: [] };
    app.setAccessibilitySupportEnabled(true);
    // With and without the keyboard in the window, whatever Electron says.
    for (const value of [true, false]) {
      Object.defineProperty(app, "accessibilitySupportEnabled", {
        configurable: true,
        value,
      });
      for (const [kind, offers, allowing] of questions) {
        const ask = () => isaac.gate.ask({ ...about, kind, offers });
        const refused = ask();
        await question.opens();
        await pause(600); // now they can be pressed
        const all = await buttons();
        const press = async (name) => {
          const found = all.filter((b) => b.name === name);
          assert.equal(found.length, 1, name);
          await found[0].press();
        };
        for (const name of allowing) {
          await press(name);
          await pause(200);
          assert.ok(question.isThere(), `“${name}” answered`);
        }
        // Such a press does arrive, for it can say no.
        await press("Don’t allow");
        assert.equal((await refused).answer, "no");
        await question.closes();
        const allowed = ask();
        await clickIn("question.html", "#yes");
        assert.equal((await allowed).answer, "yes");
        await question.closes();
      }
    }
  },
};

module.exports = { presses };
