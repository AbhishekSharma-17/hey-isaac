const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  actions,
  brainsWith,
  calm,
  control,
  decided,
  input,
  json,
  later,
  spec,
  view,
} = require("./services");

const haiku = "claude-haiku-5-5";
const press = (ref) => ({
  calls: { act: { steps: [{ action: "press", ref, effect: "none" }] } },
});
const handOver = {
  calls: {
    act: { steps: [{ action: "hand_over", text: "Too big.", effect: "none" }] },
  },
};
const isDecision = (url) => url.endsWith("/decisions");
const both = {
  keys: ["anthropic", "google"],
  settings: { decisionModels: ["gemini-decision-2"] },
};
const sure = decided;
const plan = [
  {
    id: "1",
    needs: [],
    goal: "Search for a mouse",
    text: "wireless mouse",
    expect: "Results",
    who: "decide",
    approval: false,
  },
  {
    id: "2",
    needs: ["1"],
    goal: "Choose one",
    expect: "Its page",
    who: "you",
    approval: false,
  },
  {
    id: "3",
    needs: ["2"],
    goal: "Order it",
    expect: "Confirmation",
    who: "decide",
    approval: true,
  },
];

test("BRN-5 gives the decision model the picture, the list and only what is possible now", async () => {
  const { brains, calls } = await brainsWith(
    (body, url) =>
      isDecision(url)
        ? sure({
            ...calm,
            action: "press",
            press_target: "e03",
            text_target: "other",
          })
        : later(300).then(() => press(1)),
    both,
  );
  const reply = await brains.think("fast", input());
  assert.deepEqual(reply.steps, [{ action: "press", ref: 3, effect: "none" }]);
  assert.equal(reply.usage.role, "decide");
  const { body, headers, url } = calls.find((c) => isDecision(c.url));
  assert.equal(
    url,
    "https://generativelanguage.googleapis.com/v1beta/decisions",
  );
  assert.equal(headers["x-goog-api-key"], "google-key");
  const [text, image] = body.input;
  assert.match(text.text, /3 button, "Search", top left/);
  // Exactly the picture that Eyes gave, which is already masked.
  assert.equal(image.data, Buffer.from(view().picture).toString("base64"));
  assert.deepEqual(Object.keys(body.questions.action.criteria), [
    "open_app",
    "press",
    "fill",
    "scroll_down",
    "scroll_up",
    "media_play",
    "media_pause",
    "needs_writing",
    "ask_user",
    "done",
    "other",
  ]);
  assert.deepEqual(Object.keys(body.questions.press_target.criteria), [
    "e01",
    "e03",
    "other",
  ]);
  assert.deepEqual(Object.keys(body.questions.text_target.criteria), [
    "e02",
    "other",
  ]);
});

test("BRN-6 a decision model that hasn't passed is only compared, and only if asked to", async () => {
  const seen = [];
  const handler = (body, url) =>
    isDecision(url)
      ? sure({
          ...calm,
          action: "press",
          press_target: "e03",
          text_target: "other",
        })
      : press(1);
  const keys = ["anthropic", "google"];
  const plain = await brainsWith(handler, { keys });
  await plain.brains.think("fast", input());
  assert.ok(!plain.calls.some((c) => isDecision(c.url)));

  const compare = (both) => seen.push(both);
  const { brains } = await brainsWith(handler, { keys, compare });
  const reply = await brains.think("fast", input());
  assert.equal(reply.steps[0].ref, 1);
  await later(20);
  assert.equal(seen[0].decide.steps[0].ref, 3);
  assert.equal(seen[0].reply.steps[0].ref, 1);
  assert.equal(seen[0].frameId, view().frameId);
});

test("BRN-5 asks nothing about boxes or texts that aren't there", async () => {
  const { brains, calls } = await brainsWith(
    (body, url) =>
      isDecision(url)
        ? sure({ ...calm, action: ["other", 1], press_target: "other" })
        : press(1),
    { ...both, actions: [spec("press", { ref: {} })] },
  );
  const controls = [
    control(1, "button", "Yes"),
    control(2, "button", "No", { state: { disabled: true } }),
  ];
  await brains.think(
    "fast",
    input({ request: "Yes please", view: view({ controls }) }),
  );
  const { questions } = calls.find((c) => isDecision(c.url)).body;
  assert.deepEqual(Object.keys(questions), [
    "action",
    "press_target",
    "blocked",
    "risky",
    "size",
  ]);
  assert.deepEqual(Object.keys(questions.press_target.criteria), [
    "e01",
    "other",
  ]);
});

test("BRN-7 the decision model carries out a step of a plan alone, with its text", async () => {
  const { brains, calls } = await brainsWith(
    () =>
      sure({
        ...calm,
        action: "fill",
        press_target: "e03",
        text_target: "e02",
        value: "v01",
      }),
    both,
  );
  const reply = await brains.think("fast", input({ plan, stepId: "1" }));
  assert.deepEqual(reply.steps, [
    {
      action: "fill",
      ref: 2,
      text: "wireless mouse",
      effect: "none",
      expect: "Results",
    },
  ]);
  assert.equal(calls.length, 1);
  assert.match(
    calls[0].body.input[0].text,
    /STEP {2}1 of 3: Search for a mouse/,
  );
});

test("BRN-7 fills in what a plain action takes, and ends a step of a plan", async () => {
  const answers = [
    { action: "open_app", value: "v01" },
    { action: "scroll_down" },
    { action: "done" },
  ];
  const { brains } = await brainsWith(
    (body, url) =>
      isDecision(url)
        ? sure({
            ...calm,
            value: "v01",
            press_target: "other",
            text_target: "other",
            ...answers.shift(),
          })
        : later(100).then(() => press(1)),
    both,
  );
  const next = async (frameId, more) =>
    (
      await brains.think(
        "fast",
        input({ request: "Open Music", view: view({ frameId }), ...more }),
      )
    ).steps;
  const step = { plan, stepId: "1" };
  assert.deepEqual((await next(1))[0].input, { app: "Music" });
  assert.deepEqual((await next(2, step))[0].input, { down: 15 });
  assert.equal((await next(3, step))[0].action, "done");
});

test("BRN-7 hands up when the decision model is unsure, slow, offline or wrong", async () => {
  const good = {
    ...calm,
    action: "press",
    press_target: "e01",
    text_target: "other",
  };
  for (const [why, answer] of [
    ["unsure what", () => sure({ ...good, action: ["press", 0.6] })],
    ["unsure where", () => sure({ ...good, press_target: ["e01", 0.5] })],
    ["nothing fits", () => sure({ ...good, press_target: "other" })],
    ["words needed", () => sure({ ...good, action: "needs_writing" })],
    ["risky", () => sure({ ...good, risky: true })],
    ["maybe risky", () => sure({ ...good, risky: [false, 0.6] })],
    ["blocked", () => sure({ ...good, blocked: true })],
    ["slow", (options) => later(5000, options.signal)],
    ["offline", () => Promise.reject(TypeError("fetch failed"))],
    ["broken", () => sure({ ...good, action: "invented" })],
    ["down", () => json({ error: {} }, 503)],
  ]) {
    const { brains } = await brainsWith(
      (body, url, options) =>
        isDecision(url) ? answer(options) : later(30).then(() => press(3)),
      both,
    );
    const reply = await brains.think("fast", input());
    assert.deepEqual([reply.usage.model, reply.steps[0].ref], [haiku, 3], why);
  }
});

test("BRN-7 hands Fast up to Deep when it gives up, fails, is slow, or a step has failed once", async () => {
  const deep = (body) => body.model.includes("sonnet");
  for (const [why, answer, more] of [
    ["gives up", () => handOver],
    ["down", () => json({}, 503)],
    ["offline", () => Promise.reject(TypeError("fetch failed"))],
    ["refuses", () => ({ stop: "refusal" })],
    [
      "failed once",
      () => assert.fail("Fast is not asked again"),
      { failed: "fast" },
    ],
    [
      "a step for the planner",
      () => assert.fail("not for Fast"),
      { plan, stepId: "2" },
    ],
  ]) {
    const { brains } = await brainsWith((body) =>
      deep(body) ? press(3) : answer(),
    );
    const reply = await brains.think("fast", input(more));
    assert.deepEqual([reply.usage.role, reply.steps[0].ref], ["deep", 3], why);
  }
});

test("BRN-7 a slow Fast is given up after ten seconds of silence", async (t) => {
  const { brains } = await brainsWith((body, url, { signal }) =>
    body.model === haiku ? later(60_000, signal) : press(3),
  );
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const reply = brains.think("fast", input());
  for (let i = 0; i < 20; i++) {
    await new Promise(setImmediate);
    t.mock.timers.tick(1000);
  }
  assert.equal((await reply).usage.role, "deep");
});

test("BRN-7 a big job gets a plan from Deep, and then goes back down", async () => {
  const { brains, calls } = await brainsWith((body, url) => {
    if (isDecision(url))
      return sure({
        ...calm,
        size: "several",
        action: "other",
        press_target: "other",
        text_target: "other",
        value: "other",
      });
    if (body.model === haiku) return later(200).then(() => press(1));
    return {
      calls: {
        plan: {
          steps: [
            {
              goal: "Search",
              text: "mouse",
              expect: "Results",
              who: "decide",
              approval: false,
            },
          ],
        },
        act: {
          steps: [
            { action: "open_app", input: { name: "Safari" }, effect: "none" },
          ],
        },
      },
    };
  }, both);
  const reply = await brains.think(
    "fast",
    input({ request: "Find a mouse and buy it" }),
  );
  assert.equal(reply.handOver, "smaller");
  assert.equal(reply.plan[0].text, "mouse");
  assert.equal(reply.steps[0].action, "open_app");
  // The next round of that plan starts at the bottom again.
  const before = calls.length;
  await brains.think(
    "fast",
    input({ plan: reply.plan, stepId: "1", view: view({ frameId: 2 }) }),
  );
  assert.ok(isDecision(calls[before].url));
});

test("BRN-7 Deep thinks longer after its own failure, and nobody is left after it", async () => {
  const { brains, calls } = await brainsWith((body) =>
    body.output_config?.effort === "medium" ? handOver : press(1),
  );
  await brains.think("deep", input());
  const last = await brains.think(
    "fast",
    input({ failed: "deep", view: view({ frameId: 2 }) }),
  );
  assert.deepEqual(
    calls.map((c) => c.body.output_config.effort),
    ["low", "medium"],
  );
  assert.deepEqual(
    [last.handOver, last.text, last.steps],
    ["unsure", "Too big.", undefined],
  );
});

test("BRN-7 the decision model is not asked without a list, for a step that needs approval, or after its own failure", async () => {
  for (const more of [
    { view: view({ controls: [] }) },
    { view: null, held: "Isaac can’t check this window." },
    { failed: "decide" },
    { plan, stepId: "3" },
  ]) {
    const { brains, calls } = await brainsWith(() => ({ text: "Fine." }), both);
    await brains.think("fast", input(more));
    assert.deepEqual(
      calls.map((c) => c.body.model),
      [haiku],
    );
  }
});

test("BRN-7 the decision model rests for five minutes after three failures in one", async () => {
  let now = Date.parse("2026-12-26T10:00:00Z");
  const { brains, calls } = await brainsWith(
    (body, url) => (isDecision(url) ? json({}, 500) : press(1)),
    { ...both, now: () => now },
  );
  let frameId = 0;
  const asked = async () => {
    const before = calls.length;
    await brains.think("fast", input({ view: view({ frameId: ++frameId }) }));
    return calls.slice(before).some((c) => isDecision(c.url));
  };
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(await asked());
  assert.deepEqual(seen, [true, true, true, false]);
  assert.deepEqual(await brains.decide([], { text: "" }), { failed: "none" });
  now += 5 * 60_000;
  assert.equal(await asked(), true);
});

test("a decision model that hasn't passed yet answers nothing", async () => {
  const { brains, calls } = await brainsWith(() => press(1), {
    ...both,
    settings: {},
  });
  await brains.think("fast", input());
  assert.deepEqual(
    calls.map((c) => c.body.model),
    [haiku],
  );
});

test("BRN-7 texts from the request are offered whole", async () => {
  for (const [request, ...wanted] of [
    ["Type 49.99 into the amount box", "49.99"],
    ["Go to example.com, please.", "example.com"],
    ["Enter anna@example.com.", "anna@example.com"],
    ["Search for 3.5 mm cable", "3.5 mm cable"],
    ["Search for a mouse in Safari!", "a mouse in Safari", "a mouse"],
    ['Type "Hello, you." and press Search', "Hello, you."],
  ]) {
    const { brains, calls } = await brainsWith(
      (body, url) => (isDecision(url) ? json({}, 500) : press(1)),
      both,
    );
    await brains.think("fast", input({ request }));
    const { criteria } = calls.find((c) => isDecision(c.url)).body.questions
      .value;
    const offered = Object.values(criteria);
    for (const text of wanted) assert.ok(offered.includes(text), request);
    if (request.startsWith("Type 49"))
      assert.ok(!offered.includes("49"), "never half a number");
  }
});

test("CST-3 the decision model costs money too, so it asks for it", async () => {
  const { brains, gate, calls } = await brainsWith(() => press(1), {
    ...both,
    settings: { ...both.settings, monthlyLimit: 0 },
  });
  gate.next("ask", { fails: Error("asked") });
  await assert.rejects(brains.think("fast", input()));
  assert.equal(calls.length, 0);
});
