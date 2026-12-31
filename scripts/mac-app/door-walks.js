// Requests from other programs with the real door and the real hey-isaac. run.sh makes the calls, from outside.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { done, hold, plays, press } = require("./walks");

const line = (text) => text.replace(/\s*\n\s*/g, " | ");
/** The door is open and the demo window in front. */
async function ready({ isaac, demo, mac, pause }, on = true) {
  await mac.releaseAll();
  await isaac.personal.set("outside", false);
  await isaac.personal.set("outside", on);
  await mac.apps.toFront(demo.pid);
  await pause(500);
}
/** Answers the open question with a real click. Gives what it said. */
async function answers({ question, pause }, button) {
  await question.opens();
  await question.sees(button === "#no" ? "Don’t allow" : "Allow");
  const text = line(await question.text());
  await pause(900); // the first moment doesn't count
  await question.click(button);
  await question.closes();
  return text;
}

const walks = {
  async "door: the switch in Settings opens it, and a call asks for the program and for the words"(
    world,
  ) {
    const { call, demo, isaac, menu, out, settings, tray, until } = world;
    await ready(world, false);
    const shut = await call("Press Count up").ends();
    out(`      switched off: ${line(shut.says)}, code ${shut.code}`);
    assert.equal(shut.code, 1);
    tray().emit("click");
    await menu.opens();
    await menu.press("Settings…");
    await settings.opens();
    await settings.press("Commands");
    await settings.sees("Let other programs ask Isaac");
    await settings.click("#use-outside");
    await settings.sees("In Terminal and scripts");
    assert.equal(isaac.personal.get("outside"), true);
    settings.find().close();
    await world.mac.apps.toFront(demo.pid);

    const from = demo.seen.length;
    plays(world, press("Count up"), done("It counts."));
    const going = call("Press Count up");
    out(`      asks: ${await answers(world, "#yes")}`);
    await until("the press", () =>
      demo.seen.slice(from).some((x) => x.counter),
    );
    assert.equal(going.isOver(), false); // the words need a click of their own
    const words = await answers(world, "#yes");
    out(`      asks: ${words}`);
    assert.match(words, /It counts\./);
    const { code, says } = await going.ends();
    assert.deepEqual([code, says], [0, "Done.\nIt counts."]);
  },

  async "door: for today only a signed app, and a no is a no"(world) {
    const { call, question, out } = world;
    await ready(world);
    plays(world, done("Here."));
    const no = call("Say something");
    await answers(world, "#no");
    assert.equal((await no.ends()).code, 3);

    const today = call("Say something");
    const text = await answers(world, "#offers button");
    assert.match(text, /today/i);
    await answers(world, "#no"); // the words stay here
    assert.deepEqual(await today.ends(), { code: 0, says: "Done." });

    const again = call("Say something");
    const second = await answers(world, "#no");
    out(`      the second time only: ${second}`);
    assert.match(second, /Here\./);
    assert.equal((await again.ends()).code, 0);

    const script = call("Say something", "script");
    await question.opens();
    await question.sees("Allow");
    const asked = line(await question.text());
    out(`      a script: ${asked}`);
    assert.doesNotMatch(asked, /today/i);
    await answers(world, "#no");
    assert.equal((await script.ends()).code, 3);
  },

  async "door: one question at a time, and it goes with its program"(world) {
    const { call, question, out, pause } = world;
    await ready(world);
    const first = call("The first");
    await question.opens();
    const second = await call("The second", "script").ends();
    out(`      the second: ${line(second.says)}, code ${second.code}`);
    assert.equal(second.code, 3);
    assert.match(await question.text(), /The first/);
    first.leave();
    await question.closes();
    await pause(300);
    assert.equal(question.isThere(), false);
  },

  async "door: an AI tool gets the three tools over MCP"(world) {
    await ready(world);
    const { says } = await world
      .call('{"jsonrpc":"2.0","id":1,"method":"tools/list"}', "mcp")
      .ends();
    const { id, result } = JSON.parse(says);
    const names = result.tools.map((t) => t.name);
    assert.deepEqual(
      [id, names],
      [1, ["isaac_do", "isaac_status", "isaac_stop"]],
    );
  },

  async "door: what Isaac itself started is refused without a question"(world) {
    const { question } = world;
    await ready(world);
    const p = spawn(path.join(process.resourcesPath, "hey-isaac"), ["Hello"]);
    let says = "";
    p.stdout.on("data", (d) => (says += d));
    const code = await new Promise((resolve) => p.on("close", resolve));
    assert.deepEqual([code, says], [3, "Refused.\n"]);
    assert.equal(question.isThere(), false);
  },

  async "door: switched off during a call, the question goes and the task stops"(
    world,
  ) {
    const { call, isaac, question, out, until } = world;
    await ready(world);
    const asking = call("Never answered");
    await question.opens();
    await isaac.personal.set("outside", false);
    await question.closes();
    const cut = await asking.ends();
    out(`      while it asks: ${line(cut.says)}, code ${cut.code}`);
    assert.equal(cut.code, 1);

    await ready(world);
    const ai = plays(world, hold(done("Too late.")));
    const running = call("A long task");
    await answers(world, "#yes");
    await until("the AI", () => ai.at.length);
    await isaac.personal.set("outside", false);
    assert.equal((await running.ends()).code, 1);
    await until("the stop", () => world.task().state === "stopped");
    ai.release();
    assert.equal(question.isThere(), false);
  },
};

module.exports = { walks };
