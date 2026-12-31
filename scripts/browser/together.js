// The whole way: a request, Tasks, Eyes, the gate and the real browser. Only the
// AI's answers are written down here.
const assert = require("node:assert/strict");
const { joined, refOf, step } = require("../../test/isaac/browser/joined");
const { pause, until } = require("./world");

const read = (input) => JSON.stringify([input.read, input.results, input.last]);

module.exports = {
  async "WEB-1 WEB-2 “Compare these two mice” goes from the search to the answer"(
    make,
  ) {
    const w = make();
    const seen = [];
    const isaac = joined({
      browser: w.browser,
      think(input, round) {
        const { view } = input;
        seen.push([view?.where, view?.page]);
        const does = [
          () => step("browse", { input: { address: "quiet wireless mouse" } }),
          () => step("press", { ref: refOf(view, /^Mouse One/) }),
          () => step("read_window"),
          () => step("browser_tab", { input: { do: "back" } }),
          () => step("press", { ref: refOf(view, /^Mouse Two/) }),
          () => step("read_window"),
        ][round - 1];
        if (does) return { steps: [does()] };
        assert.match(read(input), /60 grams/);
        return { text: "Mouse Two is lighter." };
      },
    });
    isaac.type("Compare these two mice: quiet wireless mouse One and Two");
    await isaac.until("the answer", () => isaac.said().includes("lighter"));
    assert.deepEqual(isaac.asked, []);
    assert.equal(w.window().isVisible(), false);
    assert.equal(seen[0][0], "screen");
    assert.ok(seen.slice(1).every(([where]) => where === "browser"));
    assert.ok(seen.some(([, page]) => page === "https://shop.test/one"));
    // Nothing was done on the user's screen.
    assert.doesNotMatch(
      isaac.mac.calls.map(([name]) => name).join(),
      /(?:^|,)(?:pointer|press|keys|type|setText|apps|tabs)\b/,
    );
    isaac.end();
  },

  async "WEB-5 the gate asks before a page buys, with the real address"(make) {
    const w = make();
    const isaac = joined({
      browser: w.browser,
      answer: () => "no",
      think: ({ view }, round) =>
        round === 1
          ? {
              steps: [
                step("browse", { input: { address: "https://shop.test/one" } }),
              ],
            }
          : round === 2
            ? { steps: [step("press", { ref: refOf(view, "Buy now") })] }
            : { text: "Not bought." },
    });
    isaac.type("Look at https://shop.test/one");
    await isaac.until("the end", () => isaac.task("shop")?.state === "failed");
    assert.equal(isaac.asked.length, 1);
    assert.equal(isaac.asked[0].kind, "pay");
    assert.match(JSON.stringify(isaac.asked[0]), /shop\.test/);
    assert.doesNotMatch(await w.js("document.title"), /bought/i);
    isaac.end();
  },

  async "WEB-6 a download asks once, with name, size and address"(make) {
    for (const answer of ["yes", "no"]) {
      const w = make();
      let last;
      const isaac = joined({
        browser: w.browser,
        answer: () => answer,
        think(input, round) {
          last = input.last;
          const { view } = input;
          if (round === 1) {
            const address = "https://files.test/files";
            return { steps: [step("browse", { input: { address } })] };
          }
          if (round > 2) return { text: "Finished." };
          return { steps: [step("press", { ref: refOf(view, "The report") })] };
        },
      });
      isaac.type("Get the report from https://files.test/files");
      const end = answer === "yes" ? "Finished" : "wasn’t downloaded";
      await isaac.until("the end", () => isaac.said().includes(end));
      const [asked, ...more] = isaac.asked;
      assert.deepEqual(more, []);
      assert.equal(asked.kind, "download");
      assert.equal(asked.content, "report.pdf");
      assert.equal(asked.target, "files.test");
      assert.match(JSON.stringify(asked.receipt), /20 KB.*files\.test\/report/);
      assert.deepEqual(w.downloads(), answer === "yes" ? ["report.pdf"] : []);
      if (answer === "yes") assert.match(last, /in Downloads/);
      isaac.end();
      await w.close();
    }
  },

  async "WEB-7 a click of the user pauses the task that uses the page"(make) {
    const w = make();
    const isaac = joined({
      browser: w.browser,
      think: (_input, round) => ({
        steps: [
          round === 1
            ? step("browse", {
                input: { address: "https://mice.test/controls" },
              })
            : step("scroll", { input: { down: 1 } }),
        ],
      }),
    });
    isaac.type("Read https://mice.test/controls");
    await isaac.until("the page", () => isaac.rounds.length > 2);
    assert.equal(isaac.task("Read").state, "running");
    await w.browser.show(true);
    const at = { x: 300, y: 300, button: "left", clickCount: 1 };
    w.input({ type: "mouseDown", ...at }, { type: "mouseUp", ...at });
    await isaac.until("the pause", () => isaac.task("Read").state === "paused");
    assert.doesNotMatch(isaac.said(), /failed/);
    const rounds = isaac.rounds.length;
    await pause(1500);
    assert.ok(isaac.rounds.length <= rounds + 1);
    isaac.end();
  },

  async "WEB-4 Google's sign-in sends the task to the user's own browser"(
    make,
  ) {
    const w = make();
    let news;
    const isaac = joined({
      browser: w.browser,
      think(input, round) {
        if (round === 1)
          return {
            steps: [
              step("browse", {
                input: { address: "https://accounts.google.com/v3/signin" },
              }),
            ],
          };
        news = input;
        return { text: "Over to you." };
      },
    });
    isaac.type("Open https://accounts.google.com/v3/signin");
    await isaac.until("the end", () => isaac.said().includes("Over to you"));
    assert.equal(news.view.where, "screen");
    assert.match(JSON.stringify(news), /Google doesn’t allow/);
    isaac.end();
  },

  async "WEB-5 for a sign-in the task waits, and carries on when the user says so"(
    make,
  ) {
    const w = make();
    const isaac = joined({
      browser: w.browser,
      think: (_input, round) =>
        round === 1
          ? {
              steps: [
                step("browse", {
                  input: { address: "https://bank.test/passwords" },
                }),
              ],
            }
          : round === 2
            ? { steps: [step("use_login")] }
            : { text: "Signed in." },
    });
    isaac.type("Open https://bank.test/passwords");
    await isaac.until("the wait", () => isaac.task("bank")?.state === "paused");
    await until("the window", () => w.window().isVisible());
    await until("the note", () =>
      w.bar("document.querySelector('#note').innerText.includes('sign in')"),
    );
    isaac.tasks.resume("test", isaac.task("bank").id);
    await isaac.until("the end", () => isaac.said().includes("Signed in"));
    isaac.end();
  },
};
