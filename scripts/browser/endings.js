// Pages, tabs and files that end by themselves, or never begin.
const assert = require("node:assert/strict");
const { joined, refOf, step } = require("../../test/isaac/browser/joined");
const { pause, until } = require("./world");

module.exports = {
  async "WEB-1 a page that closes itself takes only its tab with it"(make) {
    const w = make();
    await w.go("https://start.test/second");
    await w.go("https://pops.test/closes-itself");
    assert.equal((await w.act("click", "Close me")).status, "done");
    await until("one tab", async () => (await w.browser.tabs()).length === 1);
    assert.equal((await w.browser.tabs())[0].isActive, true);
    assert.equal((await w.picture()).page, "https://start.test/second");
    assert.equal((await w.go("https://start.test/one")).status, "done");
    assert.deepEqual(w.told.UserTookOver, []);
    const { ref } = (await w.read()).controls[0] ?? {};
    await w.close();
    // Reading what is gone doesn't open a new browser.
    await assert.rejects(w.browser.text(ref ?? "t1.1.page.1"));
    assert.equal(w.isOpen(), false);

    // Often the page is gone before it is known that the event got there.
    const many = make();
    await many.go("https://start.test/second");
    for (let i = 0; i < 12; i++) {
      await many.go("https://pops.test/closes-itself" + (i % 2 ? "?down" : ""));
      assert.equal((await many.act("click", "Close me")).status, "done");
    }
    await many.close();

    // The last one. The picture that is on its way then is of a new browser.
    const last = make();
    await last.go("https://pops.test/closes-itself?soon");
    for (let i = 0; i < 6; i++) {
      const view = await last.browser.capture();
      assert.equal(view.held, undefined, view.message);
    }
    assert.equal((await last.go("https://start.test/second")).status, "done");
    assert.deepEqual(last.told.UserTookOver, []);
  },

  async "WEB-1 a page that crashes leaves, and the browser goes on"(make) {
    const w = make();
    await w.go("https://start.test/second");
    await w.go("https://news.test/one"); // pages of one site would crash together
    w.page().forcefullyCrashRenderer();
    await until("one tab", async () => (await w.browser.tabs()).length === 1);
    const at = Date.now();
    assert.equal((await w.picture()).page, "https://start.test/second");
    assert.ok(Date.now() - at < 5000);
    w.page().forcefullyCrashRenderer();
    await until("the end", () => !w.isOpen());
    assert.equal((await w.go("https://start.test/one")).status, "done");
    assert.deepEqual(w.told.UserTookOver, []);
  },

  async "WEB-1 a page that never opened isn't called open"(make) {
    const w = make();
    for (const path of ["nothing", "to-mail"]) {
      const first = await w.go("https://start.test/" + path);
      assert.deepEqual([first.status, first.data], ["failed", undefined], path);
      assert.match(first.message, /didn’t open/);
    }
    await w.go("https://start.test/second");
    const why = await w.go("https://start.test/nothing?private=words");
    assert.equal(why.status, "failed");
    assert.doesNotMatch(why.message, /private|start\.test/); // it goes to a model
    // A file is no page, but it did begin.
    const { status, data } = await w.go("https://files.test/report");
    assert.deepEqual([status, data], ["done", undefined]);
    await until("the question", () => w.told.Download.length === 1);
  },

  async "WEB-6 a download that stalls ends as failed"(make) {
    const w = make({ stall: 800 });
    await w.go("https://files.test/slow-links");
    await w.act("click", "A stalled file");
    const { id } = await until("the file", () => w.told.Download[0]);
    const at = Date.now();
    await assert.rejects(async () => {
      const { status } = await w.browser.act({ do: "save", id });
      if (status !== "done") throw Error(status);
    });
    assert.ok(Date.now() - at < 3000);
    assert.deepEqual(w.downloads(), []);
  },

  async "WEB-6 a file that comes late still belongs to the step that asked for it"(
    make,
  ) {
    const w = make();
    const url = "https://files.test/slow-links";
    let last;
    const isaac = joined({
      browser: w.browser,
      think(input, round) {
        last = input.last;
        if (round === 1)
          return { steps: [step("browse", { input: { address: url } })] };
        if (round > 2) return { text: "Finished." };
        return {
          steps: [step("press", { ref: refOf(input.view, "A slow file") })],
        };
      },
    });
    isaac.type(`Get the slow file from ${url}`);
    await isaac.until(
      "the end",
      () => isaac.said().includes("Finished"),
      15_000,
    );
    assert.equal(isaac.asked.length, 1);
    assert.equal(isaac.asked[0].taskId, isaac.task("slow file").id);
    assert.match(last, /big\.zip” is in Downloads/);
    isaac.end();
  },

  async "WEB-6 Enter on a link waits for its late file too"(make) {
    const w = make();
    const page = "https://files.test/slow-links";
    await w.go(page);
    const keys = { do: "keys", times: 1, page };
    await w.browser.act({ ...keys, chord: "tab" });
    const { ref } = await w.control("A slow file");
    await w.browser.act({ ...keys, chord: "enter", focused: ref });
    assert.equal(w.told.Download.length, 1);
  },

  async "WEB-6 of two files at once the second isn't lost without a word"(
    make,
  ) {
    const w = make();
    await w.go("https://files.test/slow-links");
    await w.act("click", "Two files");
    const { id } = await until("the file", () => w.told.Download[0]);
    await pause(500);
    const { message } = await w.browser.act({ do: "save", id });
    assert.equal(w.told.Download.length, 1);
    assert.match(message, /is in Downloads.*only this one/);
  },

  async "WEB-7 closing by itself isn't the user, a click on its close button is"(
    make,
  ) {
    const idle = make({ idle: 500 });
    await idle.go("https://start.test/second");
    await until("the end", () => !idle.isOpen());
    assert.deepEqual(idle.told.UserTookOver, []);

    const w = make();
    await w.go("https://start.test/second");
    const wrong = await w.browser.act({ do: "close", tab: "gone" });
    assert.equal(wrong.status, "failed");
    w.window().close();
    await until("the message", () => w.told.UserTookOver.length === 1);
  },

  async "WEB-5 “Please sign in” goes away once the user is somewhere else"(
    make,
  ) {
    const w = make();
    await w.go("https://bank.test/passwords");
    await w.browser.act({ do: "signIn" });
    const isShown = () => w.bar("!document.querySelector('#note').hidden");
    await until("the note", isShown);
    await w.js("location.href = '/second'");
    await until("no note", async () => !(await isShown()));
  },

  async "WEB-6 no word list is fetched for spelling"(make, net) {
    const w = make();
    await w.go("https://mice.test/controls");
    await w.act("fill", "Long text", { text: "speling misteak" });
    await pause(1500);
    const hosts = net.seen.map((s) => s.host).filter((h) => /gvt1/.test(h));
    assert.deepEqual(hosts, []);
  },
};
