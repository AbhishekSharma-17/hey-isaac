// Everything at once: Pause, Stop, "wait", coughs, "carry on", "do it again",
// corrections, new sentences and clicks at random moments, some of the words
// handed over late, with jobs beside the task, while every part answers late,
// breaks or stays silent, and a model that always wants to do all of it again,
// often in other words.
// RUNS=2000 FROM=4000 does the runs 4001 to 6000, so parts can go side by side.
const test = require("node:test");
const assert = require("node:assert/strict");
const { world, send, planned, spoken, later } = require("./setup");

/** The same numbers for the same seed, so that a failure can be repeated. */
function dice(seed) {
  let n = seed * 2654435761;
  const roll = () => {
    n = (n + 0x6d2b79f5) | 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { roll, upTo: (k) => Math.floor(roll() * k) };
}

const kinds = ["correct", "add", "queue", "first", "replace", "unsure"];
const question = /: (?:Send|Volume) (.+?)!*\. Say “do/;
const without = (text) => text.replace(/!+$/, "");

async function play(seed) {
  const { roll, upTo } = dice(seed);
  const slow = () => later(upTo(5));
  const said = [];
  const offers = [];
  const passed = new Set(); // words that were for someone else
  const wrong = []; // an error in here would only look like a broken gate
  const replies = {}; // what the user wanted again, and how often
  let isCalm = false; // at the end nothing breaks any more
  let halted = false;
  let lastHalt = 0;
  let lastGo = 0;
  let inside = 0;
  let questions = 0; // since the user said something
  let most = 0;
  const w = world({
    think: async (
      role,
      { step, request, view, taskId, epoch, corrections },
    ) => {
      await slow();
      if (!isCalm) {
        if (roll() < 0.05) throw Object.assign(Error("x"), { code: "offline" });
        if (roll() < 0.05) return { epoch: 9999, steps: [send("Old")] };
      }
      // Other words after every halt and every correction
      const mark = "!".repeat((epoch + corrections.length) % 3);
      const act = (goal) => ({
        ...send(goal.replace(/ now$/, "") + mark),
        ...(!view && { action: "volume" }),
      });
      if (step) return { steps: [act(step.goal)] };
      const name = request.startsWith("Task") ? request.split(" ")[0] : taskId;
      const now = corrections.length % 2 ? " now" : "";
      const goals = [1, 2, 3].map((n) => `${name} sends ${n}${now}`);
      return roll() < 0.3
        ? { steps: goals.map(act) }
        : { plan: goals.map((goal, i) => planned(`${i}`, [], { goal })) };
    },
    sorts: async () => {
      await slow();
      if (roll() < 0.1) return new Promise(() => {});
      return {
        kind: roll() < 0.05 ? "not_for_me" : kinds[upTo(kinds.length)],
        task: `${upTo(3)}`,
        drops: roll() < 0.8,
        place: roll() < 0.3 ? "none" : "screen",
        sure: roll() < 0.1 ? 0.5 : 0.9,
      };
    },
    asks: () => !isCalm && roll() < 0.3,
    perform: async ({ step }) => {
      if (halted) wrong.push("a step after a halt");
      const isScreen = step.action === "send"; // jobs are beside it
      if (isScreen && ++inside > 1) wrong.push("two steps at once");
      await slow();
      if (isScreen) inside--;
      if (isCalm) return {};
      if (roll() < 0.1) throw Error("broken");
      return roll() < 0.1 ? { status: "unsure", message: "" } : {};
    },
    limits: { sort: 12, settle: 40, job: 40, hold: 20, tries: 2 },
  });
  w.slow = 1;

  // ---- What the user means, and when

  const halt = (at = Date.now()) => {
    lastHalt = Math.max(lastHalt, at);
    halted = at >= lastGo;
  };
  const go = (at = Date.now()) => {
    lastGo = Math.max(lastGo, at);
    if (at >= lastHalt) halted = false;
  };
  const isRunning = () =>
    w.tasks
      .list()
      .some((t) => t.state === "running" || t.reason === "approval");
  const shown = () => question.exec(w.states.at(-1)?.text ?? "")?.[1];
  let last;
  w.tasks.on("change", () =>
    queueMicrotask(() => {
      const { text } = w.states.at(-1) ?? {};
      if (text !== last && shown()) most = Math.max(most, ++questions);
      last = text;
    }),
  );
  /** Ear hands the words over at once, or a moment after they began. */
  const speak = (text, before) => {
    const final = spoken(text);
    const { utteranceId, startedAt } = final;
    const offer = () => {
      before(startedAt);
      return w.tasks.offer({ ...final, endedAt: Date.now() });
    };
    if (roll() < 0.5) return offer();
    w.ear.tell("SpeechStarted", { utteranceId, at: startedAt });
    return later(1 + upTo(8)).then(offer);
  };
  const say = () => {
    const text = `Task${said.length + 1} please`;
    said.push(text);
    const isTyped = roll() < 0.5;
    const start = (at) => {
      questions = 0;
      go(at);
    };
    if (isTyped) start();
    const offer = isTyped ? w.type(text) : speak(text, start);
    offers.push(offer.then((r) => r === "pass" && passed.add(text)));
  };
  /** "Do it again" is a reply to what was shown when the user began. */
  const again = () => {
    const wanted = shown();
    const reply = (at) => {
      questions = 0;
      if (wanted && wanted === shown() && at >= lastHalt)
        replies[wanted] = (replies[wanted] ?? 0) + 1;
      go(at);
    };
    if (roll() < 0.6) return offers.push(speak("do it again", reply));
    reply(Date.now());
    offers.push(w.type("do it again"));
  };
  const cough = () => {
    const utteranceId = `sound${said.length}-${upTo(1e6)}`;
    const ms = [60, 300, 900][upTo(3)];
    w.ear.tell("SpeechStarted", { utteranceId, at: Date.now() });
    setTimeout(() => w.ear.tell("NoWords", { utteranceId, ms }), 3);
  };

  const moves = [
    () => (halt(), w.tasks.pause("button")),
    () => (halt(), w.tasks.stop("button")),
    () => (halt(), w.tasks.stop("bar")),
    () => (halt(), w.tasks.pause(), w.tasks.stop(), w.tasks.stop()),
    () => offers.push(speak(roll() < 0.7 ? "wait" : "stop", halt)),
    cough,
    () => (go(), w.tasks.resume()),
    () => (go(), w.tasks.resume()),
    () => {}, // time to work
    () => {},
    () => {},
    () => (halt(), w.tasks.pause(), go(), w.tasks.resume()),
    () => offers.push(speak("carry on", go)),
    again,
    () => shown() && again(),
    () => shown() && again(),
    () => w.open.size && !halted && w.click("yes"),
    () => w.open.size && w.click("no"),
    say,
    say,
    () => (say(), say()),
  ];

  say();
  for (let i = 0; i < 25; i++) {
    await later(upTo([6, 25, 60][seed % 3]));
    moves[upTo(moves.length)]();
  }
  await Promise.all(offers);

  // "Carry on" alone always comes to an end.
  isCalm = true;
  const limit = 3 * w.tasks.list().length + 3;
  questions = 0;
  go();
  w.tasks.resume();
  for (let i = 0; i <= limit; i++) {
    await later(20);
    if (!shown()) break;
    w.tasks.resume();
  }
  if (shown() || most > limit) wrong.push("it asks for ever");

  halt();
  w.tasks.stop();
  await later(30); // whatever is still on its way
  assert.deepEqual(wrong, []);
  const all = w.whats();
  const times = {};
  for (const text of all.map(without)) times[text] = (times[text] ?? 0) + 1;
  for (const [text, n] of Object.entries(times))
    assert.ok(n <= 1 + (replies[text] ?? 0), `${n} times: ${text}`);
  assert.ok(!all.includes("Old"), "an old answer was used");
  const kept = JSON.stringify(w.tasks.list()) + w.said();
  for (const text of said)
    assert.ok(passed.has(text) || kept.includes(text), `lost: ${text}`);
  for (const t of w.tasks.list())
    assert.ok(t.state !== "running", `still running: ${t.request}`);
  const repeated = Object.values(times).filter((n) => n > 1).length;
  return { steps: all.length, repeated };
}

test("no step after a halt, nothing twice without its own reply, no endless questions and no lost words, in 300 random runs", async (t) => {
  const alive = setInterval(() => {}, 1000); // like the app itself
  t.after(() => clearInterval(alive));
  const count = Number(process.env.RUNS ?? 300);
  const from = Number(process.env.FROM ?? 0);
  const seeds = Array.from({ length: count }, (_, i) => i + 1 + from);
  let steps = 0;
  let repeated = 0;
  while (seeds.length)
    await Promise.all(
      seeds.splice(0, 60).map(async (seed) => {
        try {
          const got = await play(seed);
          steps += got.steps;
          repeated += got.repeated;
        } catch (error) {
          error.message = `Run ${seed}: ${error.message}`;
          throw error;
        }
      }),
    );
  t.diagnostic(`${steps} steps, ${repeated} of them wanted again`);
  assert.ok(steps > count, `only ${steps} steps: this tests nothing`);
  assert.ok(count < 300 || repeated, "nobody ever wanted anything again");
});
