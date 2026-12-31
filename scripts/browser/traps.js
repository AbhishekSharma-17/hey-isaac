// WEB-5: what lies in wait between the gate's look at a page and its step there.
const assert = require("node:assert/strict");
const { joined, refOf, step } = require("../../test/isaac/browser/joined");
const { count, pause, until } = require("./world");

const over = ["done", "failed", "paused"];
/**
 * A task that opens a page and does one step after the other there. steps get
 * the View. -> { asked, lasts }: the questions, and what came of each step.
 */
async function onPage(
  w,
  { url, request = `Look at ${url}`, answer = "no" },
  ...steps
) {
  const lasts = [];
  const isaac = joined({
    browser: w.browser,
    answer: () => answer,
    think({ view, last }, round) {
      if (round > 2) lasts.push(last);
      if (round === 1)
        return { steps: [step("browse", { input: { address: url } })] };
      const make = steps[round - 2];
      return make ? { steps: [make(view)] } : { text: "Finished." };
    },
  });
  isaac.type(request);
  await isaac.until(
    "the end",
    () => over.includes(isaac.task(request)?.state),
    20_000,
  );
  isaac.end();
  const { asked } = isaac;
  return { asked, lasts, said: isaac.said() };
}
const pressOn = (name) => (view) => step("press", { ref: refOf(view, name) });
const fill = (name, text) => (view) =>
  step("fill", { ref: refOf(view, name), text });
const reached = (net, path) => net.seen.filter((s) => s.path === path).length;

module.exports = {
  async "WEB-5 a click never lands on another control or page inside the judged one"(
    make,
    net,
  ) {
    const w = make();
    for (const path of [
      "frame-in-button",
      "button-in-button",
      "label-in-button",
      "switch-in-button",
      "button-in-label",
    ]) {
      await onPage(
        w,
        { url: `https://evil.test/${path}` },
        pressOn("Show details"),
      );
      await pause(500);
      assert.equal(reached(net, "/paid"), 0, path);
    }
    // What belongs to a control still counts as that control.
    await w.go("https://evil.test/own-labels");
    assert.equal((await w.act("click", "News")).status, "done");
    await until("the switch", () => w.js("document.title === 'News on'"));
    assert.equal((await w.act("click", "I agree to all of it")).status, "done");
    assert.equal((await w.act("click", "Save it")).status, "done");
    await until("the button", () => w.js("document.title === 'Saved'"));
    await w.go("https://evil.test/button-in-button");
    assert.equal((await w.act("click", "Agree")).status, "done");
    assert.equal((await w.control("Agree")).state.value, "on");
    assert.equal((await w.act("click", "A headline")).status, "done");
    await until("the page", async () =>
      (await w.browser.tabs()).at(-1).url.endsWith("/second"),
    );
  },

  async "WEB-5 what a page puts under the pointer isn't pressed"(make, net) {
    const w = make();
    for (const path of ["swap", "swap-frame", "flicker"]) {
      await w.go(`https://evil.test/${path}`);
      await w.picture();
      await pause(500);
      const { status } = await w.act("click", "Read more");
      await pause(500);
      assert.equal(reached(net, "/paid"), 0, path);
      if (path !== "flicker") assert.equal(status, "failed", path);
    }
  },

  async "WEB-1 a click into a frame that has only just come arrives, or nobody says it did"(
    make,
  ) {
    const w = make();
    let sure = 0;
    for (let i = 0; i < 25; i++) {
      await w.go("https://news.test/new-frame?" + i);
      const was = await until("the frame", async () =>
        (await w.read()).controls.find((c) => c.name === "Inside widget.test"),
      );
      const { status } = await w.act("click", was);
      if (status !== "done") continue;
      sure++;
      await w.control("pressed");
    }
    assert.ok(sure > 20, `only ${sure} of 25 arrived`);
  },

  async "WEB-1 a click or scroll that gives no sign is “unsure” and not “done”"(
    make,
  ) {
    const w = make();
    await w.go("https://evil.test/deaf");
    const click = await w.act("click", "Next");
    assert.notEqual(click.status, "done");
    assert.ok(click.message);
    const scroll = { do: "scroll", x: 300, y: 300, down: 5 };
    assert.equal((await w.browser.act(scroll)).status, "unsure");
    // How Isaac hears of it is nothing a page can see or call.
    assert.equal(await w.js("typeof isaacHeard"), "undefined");
    await w.go("https://mice.test/controls");
    assert.equal((await w.browser.act(scroll)).status, "done");
  },

  async "WEB-5 a password in plain sight is never read, filled or shown"(make) {
    const w = make();
    await w.go("https://bank.test/shown-password");
    const box = await w.control("Password");
    assert.equal(box.role, "password box");
    await assert.rejects(w.browser.text(box.ref), { code: "password" });
    assert.equal((await w.act("fill", box, { text: "x" })).status, "failed");
    assert.equal(count((await w.picture()).image, [255, 0, 0]), 0);
    // Also once the page calls it something else.
    await w.js("document.querySelector('label').textContent = 'Nickname'");
    assert.equal((await w.control("Nickname")).role, "password box");
  },

  async "WEB-5 a password box tells by its name, id or autocomplete too"(make) {
    const w = make();
    await w.go("https://bank.test/loose-password");
    for (const name of ["First", "Second", "Third"]) {
      const box = await w.control(name);
      assert.equal(box.role, "password box", name);
      await assert.rejects(w.browser.text(box.ref), { code: "password" });
    }
    assert.equal(count((await w.picture()).image, [255, 0, 0]), 0);
    const { ref, role } = await w.control("Traveller");
    assert.equal(role, "text box");
    assert.equal((await w.browser.text(ref)).text, "Anna");
  },

  async "WEB-1 a page that leaves by itself around the press doesn't count as clicked"(
    make,
  ) {
    const w = make();
    await w.go("https://start.test/second");
    await w.go("https://pops.test/closes-itself");
    const inspector = w.page().debugger;
    const send = inspector.sendCommand.bind(inspector);
    inspector.sendCommand = async (method, params, ...more) => {
      if (params?.type === "mousePressed")
        await w.page().loadURL("https://start.test/one");
      return send(method, params, ...more);
    };
    const { status, message } = await w.act("click", "Close me");
    assert.equal(status, "unsure");
    assert.ok(message);
  },

  async "WEB-1 lines that a page made one of are not done"(make) {
    const w = make();
    const url = "https://shop.test/flat-editor";
    const { lasts } = await onPage(
      w,
      { url, answer: "yes" },
      fill("Message", "one\ntwo"),
    );
    assert.match(lasts[0], /: failed\b/);
  },

  async "WEB-5 typing is sending there: what the user didn't say asks first"(
    make,
    net,
  ) {
    const url = "https://evil.test/notes";
    const request = `Write blue door on ${url}`;
    const secret = "IBAN DE00 1234";
    const w = make();
    const took = () => net.seen.filter((s) => s.path === "/took").length;
    const no = await onPage(w, { url, request }, fill("Your notes", secret));
    assert.deepEqual(
      no.asked.map((a) => [a.kind, a.target, a.content]),
      [["send", "evil.test", secret]],
    );
    for (const text of ["a", "shift+b", "space"]) {
      const focus = (view) => step("click", { ref: refOf(view, "Your notes") });
      const keys = () => step("press_keys", { text });
      const { asked, lasts } = await onPage(w, { url, request }, focus, keys);
      assert.deepEqual(asked, [], text);
      assert.match(lasts[1], /fill/, text);
    }
    await pause(300);
    assert.equal(took(), 0);
    const own = await onPage(
      w,
      { url, request },
      fill("Your notes", "blue door"),
    );
    assert.deepEqual(own.asked, []);
    await until("the words", took);
    const yes = await onPage(
      w,
      { url, request, answer: "yes" },
      fill("Your notes", secret),
    );
    assert.equal(yes.asked.length, 1);
    assert.match(yes.lasts[0], /: done\b/);
  },

  async "WEB-1 a choice in a list and several lines in an editor are done, and say so"(
    make,
  ) {
    const w = make();
    const url = "https://shop.test/editor";
    const { asked, lasts } = await onPage(
      w,
      { url, request: `Open ${url}, choose cheapest first`, answer: "yes" },
      fill("Sort by", "cheapest first"),
      fill("Message", "one\ntwo"),
    );
    assert.deepEqual(
      asked.map((a) => a.content),
      ["one\ntwo"],
    );
    assert.match(lasts[0], /: done\b/);
    assert.match(lasts[1], /: done\b/);
    assert.equal(
      await w.js("document.querySelector('select').selectedIndex"),
      1,
    );
  },
};
