// The whole loop with the real Brains. Only the network is pretend: it gives
// recorded answers in the form of the service.
const test = require("node:test");
const assert = require("node:assert/strict");
const { brainsWith } = require("../brains/services");
const { world, actions, until } = require("./setup");

const act = (...steps) => ({ calls: { act: { steps } } });
const step = (action, more) => ({ action, effect: "none", ...more });
const textOf = ({ messages }) => {
  const parts = messages.flatMap((m) => m.content);
  return parts.map((p) => p.text ?? "").join("\n");
};

test("ASK-4 with the real Brains: from the request over a plan to the answer", async () => {
  const rounds = [];
  const { brains } = await brainsWith(
    (body) => {
      const said = textOf(body);
      if (said.includes("QUESTIONS"))
        return { text: JSON.stringify({ worked: true }) };
      rounds.push(said);
      if (/STEP {2}\S+ of 2: Open the list/.test(said))
        return act(step("press", { ref: 1, expect: "The list is open" }));
      if (/STEP {2}\S+ of 2: Read it out/.test(said))
        return act(step("done", { text: "There are three." }));
      return {
        calls: {
          plan: {
            steps: [
              { goal: "Open the list", expect: "It is open", who: "decide" },
              { goal: "Read it out", expect: "", who: "you" },
            ].map((s) => ({ ...s, approval: false })),
          },
        },
      };
    },
    { actions },
  );
  const w = world({ brains });
  w.type("Open the list and tell me how many there are");
  await until(() => ["done", "failed", "paused"].includes(w.state("Open")));
  assert.equal(w.state("Open"), "done", w.states.at(-1).text);
  assert.deepEqual(
    w.task("Open").steps.map((s) => [s.label, s.status]),
    [
      ["Open the list", "done"],
      ["Read it out", "done"],
    ],
  );
  assert.deepEqual(
    w.did.map((d) => [d.step.action, d.step.ref]),
    [["press", 1]],
  );
  assert.match(w.said(), /There are three\./);
  assert.match(rounds.at(-1), /LAST {2}Already done: press “Next”/);
});

test("CTL-5 with the real Brains: a correction ends the request to the service", async () => {
  const signals = [];
  const { brains } = await brainsWith(
    async (body, url, { signal }) => {
      const said = textOf(body);
      if (said.includes("QUESTIONS"))
        return { text: JSON.stringify({ worked: true }) };
      signals.push(signal);
      if (!/THEN THEY SAID {2}In blue/.test(said))
        return new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        });
      return act(step("done", { text: "Blue it is." }));
    },
    { actions },
  );
  const w = world({ brains });
  w.type("Paint it");
  await until(() => signals.length);
  await w.tasks.resume("In blue");
  await until(() => w.state("Paint") === "done");
  assert.equal(signals[0].aborted, true);
  assert.equal(w.did.length, 0);
});
