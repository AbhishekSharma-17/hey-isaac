// The head start: a look and a thought while the user still speaks (SPD-5).
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, press, until, later, button } = require("./setup");

/** Nobody sorts. Each thought waits until the test lets it go. */
function setup({ think, decisions = false, ...more } = {}) {
  const thoughts = [];
  let looks = 0;
  const view = () => ({
    frameId: ++looks,
    at: Date.now(),
    picture: new Uint8Array([1]),
    width: 100,
    height: 100,
    area: { x: 0, y: 0, w: 100, h: 100 },
    app: { pid: 1, name: "Demo", id: "test.demo" },
    window: "Demo",
    where: "screen",
    controls: [button(1, "Next")],
    complete: true,
  });
  const w = world({
    personal: {
      active: () => ({ id: "general", facts: [] }),
      get: (key) => (key === "decisions" ? decisions : undefined),
    },
    eyes: { capture: async () => view() },
    think: async (role, input, options) => {
      const mine = {
        request: input.request,
        frame: input.view?.frameId,
        taskId: input.taskId,
        ahead: !!options.ahead,
        isStopped: () => options.signal.aborted,
      };
      thoughts.push(mine);
      return think
        ? think(input, options, thoughts.length)
        : { text: `Answer to ${input.request}` };
    },
    ...more,
  });
  let n = 0;
  /** Someone speaks: begin, words at a pause, and the end. */
  function sentence() {
    const utteranceId = `s${++n}`;
    const at = Date.now();
    w.ear.tell("SpeechStarted", { utteranceId, at });
    return {
      pause: async (text) => {
        w.ear.tell("Partial", { utteranceId, text, at });
        await later(5);
      },
      nothing: () => w.ear.tell("NoWords", { utteranceId, ms: 100 }),
      end: (text) =>
        w.speak(text, { utteranceId, startedAt: at, endedAt: Date.now() }),
    };
  }
  return { w, thoughts, sentence, looks: () => looks };
}

test("SPD-5 the same words at the end: one look, one thought, and it belongs to the task", async () => {
  const s = setup();
  const said = s.sentence();
  await said.pause("Fix the title.");
  assert.equal(s.thoughts.length, 1);
  assert.equal(s.w.tasks.list().length, 0, "nothing is there before the end");
  assert.equal(s.w.said(), "");
  await said.end("fix the title");
  await until(() => s.w.state("fix the title") === "done");
  assert.equal(s.thoughts.length, 1);
  assert.equal(s.looks(), 1);
  assert.equal(s.w.task("fix the title").id, s.thoughts[0].taskId);
  assert.match(s.w.said(), /Answer to Fix the title/);
});

test("SPD-5 other words at the end: that thought ends, and the right words are asked with the same picture", async () => {
  const s = setup({
    think: ({ request }) =>
      request.includes("tidal") ? new Promise(() => {}) : { text: "Done" },
  });
  const said = s.sentence();
  await said.pause("Fix the tidal");
  await said.end("Fix the title");
  await until(() => s.w.state("Fix the title") === "done");
  assert.deepEqual(
    s.thoughts.map((t) => [t.request, t.frame, t.ahead, t.isStopped()]),
    [
      ["Fix the tidal", 1, true, true],
      ["Fix the title", 1, false, false],
    ],
  );
});

test("SPD-5 nothing is pressed before the last word, however early the answer is", async () => {
  const s = setup({
    think: (input, options, n) =>
      n === 1 ? { steps: [press("Next")] } : { text: "Done" },
  });
  const said = s.sentence();
  await said.pause("Press the button");
  await later(20);
  assert.deepEqual(s.w.whats(), []);
  await said.end("Press the button");
  await until(() => s.w.state("Press the button") === "done");
  assert.deepEqual(s.w.whats(), ["Next"]);
});

test("SPD-5 no thought for half a sentence, an order, a phrase or too many pauses", async () => {
  const s = setup({ think: () => new Promise(() => {}) });
  const said = s.sentence();
  for (const text of ["Fix the", "stop", "scroll down"]) await said.pause(text);
  assert.equal(s.thoughts.length, 0);
  for (let i = 0; i < 5; i++) await said.pause(`Fix title ${i}`);
  assert.equal(s.thoughts.length, 3);
  said.nothing();
  assert.ok(s.thoughts.every((t) => t.isStopped()));
});

test("SPD-5 while something runs, or with a decision model, nobody thinks ahead", async () => {
  const busy = setup({ think: () => new Promise(() => {}) });
  busy.w.type("Fix one");
  await until(() => busy.thoughts.length === 1);
  await busy.sentence().pause("Fix the title");
  assert.equal(busy.thoughts.length, 1);
  const sorted = setup({ decisions: true });
  await sorted.sentence().pause("Fix the title");
  assert.equal(sorted.thoughts.length, 0);
  assert.equal(sorted.looks(), 1);
});

test("SPD-5 a sentence that only begins like a phrase is thought about, and a phrase that acts needs a new look", async () => {
  const s = setup({ think: () => ({ text: "Done" }) });
  const said = s.sentence();
  await said.pause("Open the notes");
  await said.pause("Open Demo and fix the title there");
  assert.equal(s.thoughts.length, 0);
  await said.pause("Close the first two extra tabs on the left");
  assert.equal(s.thoughts.length, 1);
  const next = setup({
    screen: { apps: [{ name: "Demo", pid: 1 }] },
    think: () => ({ text: "Done" }),
  });
  const words = "Open Demo and fix the title there";
  const other = next.sentence();
  await other.pause(words);
  await other.end(words);
  await until(() => next.w.state(words) === "done");
  assert.deepEqual(next.w.whats(), ["open_app"]);
  assert.deepEqual(
    next.thoughts.map((t) => t.frame),
    [2],
  );
});

test("SPD-5 a thought that fails is asked again in the usual way", async () => {
  const s = setup({
    think: (input, { ahead }) => {
      if (ahead) throw Object.assign(Error("no"), { code: "over_limit" });
      return { text: "Done" };
    },
  });
  const said = s.sentence();
  await said.pause("Fix the title");
  await said.end("Fix the title");
  await until(() => s.w.state("Fix the title") === "done");
  assert.deepEqual(
    s.thoughts.map((t) => t.ahead),
    [true, false],
  );
});

test("SPD-5 an app that nobody allowed yet isn’t asked for before the last word", async () => {
  const asked = [];
  const held = { held: "private", message: "Not allowed yet" };
  const s = setup({
    eyes: { capture: async (how) => (asked.push(how), held) },
  });
  await s.sentence().pause("Fix the title");
  assert.deepEqual(asked, [{ mayAsk: false }]);
  assert.equal(s.thoughts.length, 0);
});

test("SPD-5 stop ends a thought that began before the last word", async () => {
  const s = setup({ think: () => new Promise(() => {}) });
  const said = s.sentence();
  await said.pause("Fix the title");
  await said.end("Fix the title");
  await until(() => s.w.state("Fix the title") === "running");
  await later(5);
  await s.w.tasks.stop("voice");
  assert.ok(s.thoughts[0].isStopped());
  assert.equal(s.w.state("Fix the title"), "stopped");
});
