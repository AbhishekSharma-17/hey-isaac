// CTL-1 in the browser: after Pause and Stop nothing more gets to a page, also
// in the middle of a step. The times are measured in the page itself.
const assert = require("node:assert/strict");
const { joined, refOf, step } = require("../../test/isaac/browser/joined");
const { pause, until } = require("./world");

const big = "https://big.test/big";
/** Does one step on the big page and pauses `after` ms into it, or never. */
async function halted(w, what, make, after) {
  let isaac;
  let at = null;
  let running = null;
  const act = (given, ...more) => {
    const result = w.browser.act(given, ...more);
    if (given.do === what) {
      running = result;
      if (after != null)
        setTimeout(() => {
          at = Date.now();
          isaac.tasks.pause("button");
        }, after);
    }
    return result;
  };
  isaac = joined({
    browser: { ...w.browser, act },
    think({ view }, round) {
      if (round === 1)
        return { steps: [step("browse", { input: { address: big } })] };
      return round === 2 ? { steps: [make(view)] } : { text: "Finished." };
    },
  });
  isaac.type(`Open ${big} and write blue door`);
  await isaac.until("the step", () => running && (after == null || at), 15_000);
  await running.catch(() => {});
  await pause(300);
  const events = await w.js("events");
  const { state } = isaac.task(big);
  isaac.end();
  return { at, events, state };
}
/** Pauses at several moments. Nothing may get there more than 0.1 s later. */
async function never(make, what, type, does) {
  const whole = await halted(make(), what, does, null);
  assert.ok(
    whole.events.some((e) => e[0] === type),
    "it works without a pause",
  );
  const late = [];
  for (const after of [50, 500, 1000]) {
    const { at, events, state } = await halted(make(), what, does, after);
    assert.ok(["paused", "done"].includes(state), state);
    late.push(...events.map((e) => e[1] - at));
  }
  assert.ok(
    Math.max(0, ...late) <= 100,
    `the last came after ${Math.max(...late)} ms`,
  );
}

module.exports = {
  "CTL-1 WEB-7 Pause in the middle of a click: no press comes later": (make) =>
    never(make, "click", "click", (view) =>
      step("press", { ref: refOf(view, "Go") }),
    ),
  "CTL-1 WEB-7 Pause in the middle of writing: no letter comes later": (make) =>
    never(make, "fill", "input", (view) =>
      step("fill", { ref: refOf(view, "Box"), text: "blue door" }),
    ),
  "CTL-1 WEB-7 Pause between twenty keys ends the row": (make) =>
    never(make, "keys", "keydown", () =>
      step("press_keys", { text: "tab", input: { times: 20 } }),
    ),

  async "CTL-1 the release of a click never waits for a page that is busy"(
    make,
  ) {
    const w = make();
    await w.go("https://big.test/busy");
    const inspector = w.page().debugger;
    const send = inspector.sendCommand.bind(inspector);
    let at;
    inspector.sendCommand = (method, params, ...more) => {
      if (params?.type === "mousePressed") at = Date.now();
      return send(method, params, ...more);
    };
    assert.equal((await w.act("click", "Go")).status, "done");
    const up = await until("the release", () => w.js("window.up"));
    assert.ok(up - at <= 100, `it came after ${Math.round(up - at)} ms`);
  },

  async "CTL-1 Stop while a page opens keeps the late page away"(make, net) {
    const w = make();
    await w.go("https://start.test/second");
    const url = "https://slow.test/slow-page";
    const isaac = joined({
      browser: w.browser,
      think: () => ({ steps: [step("browse", { input: { address: url } })] }),
    });
    isaac.type(`Open ${url}`);
    await until("the request", () =>
      net.seen.some((s) => s.path === "/slow-page"),
    );
    await isaac.tasks.stop("button");
    const at = Date.now();
    await until("the end of loading", async () => !w.page().isLoading());
    assert.ok(Date.now() - at < 300);
    await pause(3000);
    for (const tab of await w.browser.tabs())
      assert.doesNotMatch(`${tab.url} ${tab.title}`, /slow/i);
    isaac.end();
  },

  async "CTL-1 Stop ends a download that is under way"(make) {
    const w = make();
    await w.go("https://files.test/slow-links");
    await w.act("click", "A stalled file");
    const { id } = await until("the file", () => w.told.Download[0]);
    let isOver = false;
    const saving = w.browser
      .act({ do: "save", id }, { may: () => true, isOver: () => isOver })
      .catch((error) => error);
    await pause(300);
    isOver = true;
    const at = Date.now();
    await saving;
    assert.ok(Date.now() - at < 300);
    assert.deepEqual(w.downloads(), []);
  },
};
