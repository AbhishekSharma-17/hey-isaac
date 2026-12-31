const { test } = require("node:test");
const assert = require("node:assert/strict");
const { check } = require("../../../app/isaac/contracts");
const { english } = require("../../../app/isaac/personal/texts");
const {
  finished,
  shown,
  worded,
} = require("../../../app/isaac/recordings/draft");
const { toSteps } = require("../../../app/isaac/recordings/steps");
const { briefing } = require("../../../app/isaac/recordings/suggest");
const { button, event, typed } = require("./events");

const draft = () => ({
  id: "r1",
  playbookId: "general",
  name: "",
  purpose: "",
  ...toSteps([
    typed("Month", "March"),
    typed("API key", "x7Kp2-Lm9-Qr4"), // made up. gitleaks:allow
    button("Create", { after: "Invoice March" }),
    button("Delete", { window: "Invoice March" }),
  ]),
});
/** What the page sends if the user changes nothing. */
const asIs = (d) => ({
  name: "Invoice",
  purpose: "",
  steps: shown(d).steps.map(({ id, text }) => ({ id, text })),
});
const change = (edits, id, more) => ({
  ...edits,
  steps: edits.steps.map((s) => (s.id === id ? { ...s, ...more } : s)),
});
const done = (d, edits) => {
  const { recording, error } = finished(d, edits, english);
  assert.equal(error, undefined);
  return check("Recording", recording);
};

test("REC-4 the plain list can be saved as it is", () => {
  const d = draft();
  const got = done(d, asIs(d));
  assert.equal(got.name, "Invoice");
  assert.deepEqual(
    shown(got).steps.map((s) => s.label),
    [
      "Open Books",
      "Write “March” into “Month”",
      "Write [API key] into “API key”",
      "Press “Create”",
      "Press “Delete”",
    ],
  );
  assert.deepEqual(got.inputs, [{ id: "i1", label: "API key" }]);
});

test("REC-4 a text that changes each time leaves the recording everywhere", () => {
  const d = draft();
  const edits = change(asIs(d), "2", { asks: true, asksFor: "Which month" });
  const got = done(d, edits);
  assert.deepEqual(got.inputs, [
    { id: "i2", label: "Which month" },
    { id: "i1", label: "API key" },
  ]);
  assert.equal(got.steps[1].text, undefined);
  assert.equal(got.steps[1].inputId, "i2");
  assert.deepEqual(got.steps[3].expect, { there: "Invoice {i2}" });
  assert.equal(got.steps[4].window, "Invoice {i2}");
  assert.doesNotMatch(JSON.stringify(got), /March/);
  // On the page a gap has the name of what is asked for, and stays a gap.
  const again = shown(got);
  assert.equal(again.steps[1].label, "Write [Which month] into “Month”");
  assert.deepEqual(done(got, asIs(got)).steps, got.steps);
});

test("REC-4 the user can delete steps, and nothing else gets in", () => {
  const d = draft();
  const edits = change(asIs(d), "4", {
    label: "Make the invoice",
    action: "send",
    target: { role: "button", name: "Pay" },
  });
  const got = done(d, {
    ...edits,
    steps: [
      { id: "99", label: "Pay" },
      ...edits.steps.filter((s) => s.id !== "5"),
    ],
  });
  assert.deepEqual(
    got.steps.map((s) => s.id),
    ["1", "2", "3", "4"],
  );
  const { label, action, target } = got.steps[3];
  assert.deepEqual(
    [label, action, target.name],
    ["Press “Create”", "press", "Create"],
  );
});

test("REC-4 without a name or steps nothing is saved, and it says why", () => {
  const d = draft();
  const error = (more) =>
    finished(d, { ...asIs(d), ...more }, english).error ?? "";
  assert.match(error({ name: " " }), /name/);
  assert.match(error({ name: "a".repeat(61) }), /60/);
  assert.match(error({ steps: [] }), /step/);
  assert.match(error({ purpose: "my password is sunshine" }), /password/);
  const mine = change(asIs(d), "2", { text: "The PIN is 4821" });
  assert.match(finished(d, mine, english).error, /password/);
  const empty = change(asIs(d), "2", { text: " " });
  assert.match(finished(d, empty, english).error, /what to write/);
  // The name of a button may have that word.
  const other = { ...d, ...toSteps([button("Change password")]) };
  assert.equal(finished(other, asIs(other), english).error, undefined);
});

test("REC-4 the Deep model gets names, windows and texts, and no key", () => {
  const { text } = briefing(draft());
  for (const word of ["Month", "March", "Invoices", "Books", "Delete"])
    assert.ok(text.includes(word), word);
  assert.ok(!text.includes("x7Kp2"));
});

test("REC-4 the Deep model words the list, and can’t change what happens", () => {
  const d = draft();
  const answer = {
    name: "Monthly invoice",
    purpose: "Makes the invoice of a month.",
    steps: [
      { id: "2", label: "Write “March” as the “Month”", effect: "none" },
      { id: "4", label: "Make it", check: "Something else" },
      { id: "5", label: "Press “Pay”", check: "Invoice March" },
      { id: "3", label: "Write [API key] into “API key”", asks: false },
      { id: "77", label: "Press “Pay”", action: "press" },
    ],
    asks: [
      { id: "2", label: "Month" },
      { id: "4", label: "Button" },
    ],
  };
  const got = worded(d, answer);
  assert.equal(got.name, "Monthly invoice");
  assert.deepEqual(
    got.steps.map(({ id, label }) => [id, label]),
    [
      ["1", "Open Books"],
      ["2", "Write “March” as the “Month”"],
      ["3", "Write [API key] into “API key”"],
      ["4", "Press “Create”"], // it lost the name of the button
      ["5", "Press “Delete”"], // it named another one
    ],
  );
  const same = ({ label, asks, asksFor, expect, effect, ...rest }) => rest;
  assert.deepEqual(got.steps.map(same), d.steps.map(same));
  assert.deepEqual(got.steps[1].asks, true);
  assert.equal(got.steps[1].asksFor, "Month");
  assert.equal(got.steps[3].asks, undefined, "it has no text");
  // A check it made up is none. One with recorded words is.
  assert.deepEqual(got.steps[3].expect, { there: "Invoice March" });
  assert.deepEqual(got.steps[4].expect, { there: "Invoice March" });
  assert.equal(got.steps[2].inputId, "i1", "a question can’t be taken away");
});

test("REC-4 a broken answer changes nothing", () => {
  const d = draft();
  for (const answer of [null, "text", [], { steps: 5 }, { steps: [null] }])
    assert.deepEqual(worded(d, answer).steps, d.steps);
  const evil = { name: "x\ny", purpose: "p".repeat(5000), steps: [] };
  assert.equal(worded(d, evil).name, "");
  assert.equal(worded(d, evil).purpose, "");
});

test("REC-4 what a step writes can be changed, and its sentence follows", () => {
  const d = draft();
  const got = done(d, change(asIs(d), "2", { text: "April" }));
  assert.equal(got.steps[1].text, "April");
  assert.equal(got.steps[1].label, "Write “April” into “Month”");
  // Only a step that writes has such a text, and one that asks has none.
  const odd = done(d, {
    ...asIs(d),
    steps: asIs(d).steps.map((s) => ({ ...s, text: "April" })),
  });
  assert.equal(odd.steps[2].text, undefined);
  assert.equal(odd.steps[3].text, undefined);
  // A gap in the middle of a text stays one.
  const gap = {
    ...d,
    inputs: [{ id: "i1", label: "Month" }],
    steps: [{ ...d.steps[1], text: "Bill {i1}", label: "Write “Bill {i1}”" }],
  };
  assert.equal(shown(gap).steps[0].text, "Bill [Month]");
  const next = done(gap, change(asIs(gap), "2", { text: "Invoice [Month]" }));
  assert.equal(next.steps[0].text, "Invoice {i1}");
});

test("REC-4 a wording that names another text, thing or app than the step is refused", () => {
  const d = draft();
  for (const label of [
    "Press “Create”, then Delete",
    "Press “Create” in Mail",
    "Press “Create” 3 times",
    "Press “Create” and write March",
    "Make the invoice",
  ])
    assert.equal(
      worded(d, { steps: [{ id: "4", label }] }).steps[3].label,
      "Press “Create”",
      label,
    );
  const good = "Click “Create” to make it";
  assert.equal(
    worded(d, { steps: [{ id: "4", label: good }] }).steps[3].label,
    good,
  );
});

test("REC-7 the Deep model says what a step does, and can never make it milder", () => {
  const d = draft();
  const effect = (known, said) => {
    const steps = d.steps.map((s) =>
      s.id === "4" ? { ...s, ...(known && { effect: known }) } : s,
    );
    const answer = { steps: [{ id: "4", effect: said }] };
    return worded({ ...d, steps }, answer).steps[3].effect;
  };
  assert.equal(effect(undefined, "send"), "send");
  assert.equal(effect(undefined, "none"), "none");
  assert.equal(effect(undefined, "harmless"), undefined);
  assert.equal(effect(undefined, undefined), undefined);
  assert.equal(effect("send", "none"), "send");
  assert.equal(effect("none", "pay"), "pay");
  assert.match(briefing(d).system, /effect/);
});

test("REC-9 two texts can’t have the same name, and a gap is only where words are", () => {
  const d = {
    ...draft(),
    ...toSteps([typed("A", "Books"), typed("B", "Two")]),
  };
  const named = (a, b) => {
    const edits = change(asIs(d), "2", { asks: true, asksFor: a });
    return change(edits, "3", { asks: true, asksFor: b });
  };
  assert.match(finished(d, named("Month", "month "), english).error, /“month”/);
  const got = done(d, named("Title", "Number"));
  assert.ok(got.steps.every((s) => s.app === "Books"));
  assert.deepEqual(got.steps[0].input, { app: "Books" });
});

test("REC-4 REC-7 before Save the list names the steps where the AI ended a question", () => {
  const d = draft();
  const says = (effects, from = d) =>
    worded(from, {
      steps: Object.entries(effects).map(([id, effect]) => ({ id, effect })),
    });
  // “Delete” is known to our own rules, whatever the AI says.
  assert.deepEqual(says({ 2: "none", 4: "none", 5: "none" }).eased, ["4"]);
  assert.deepEqual(says({}).eased, [], "saying nothing ends nothing");
  // A second wording doesn’t hide what the first one did.
  const once = says({ 4: "none" });
  assert.deepEqual(says({}, once).eased, ["4"]);
  assert.deepEqual(says({ 4: "pay" }, once).eased, []);
  done(once, asIs(once));
  const keys = { ...d, ...toSteps([event("press_keys", { text: "cmd+d" })]) };
  assert.deepEqual(says({ 2: "none" }, keys).eased, ["2"]);
  // What the user does by hand is no step of Isaac’s, so nothing is said about it.
  const hand = { id: "h", action: "by_hand", app: "Books", label: "Do it" };
  const mixed = { ...d, steps: [hand] };
  assert.deepEqual(says({ h: "pay" }, mixed).steps, [hand]);
});

test("REC-9 a gap has its name on the page also in a title and in what comes after", () => {
  const d = draft();
  const step = {
    ...d.steps[3],
    window: "{i1}",
    expect: { there: "{i1} done" },
  };
  const [one] = shown({ ...d, steps: [step] }).steps;
  assert.equal(one.window, "[API key]");
  assert.deepEqual(one.expect, { there: "[API key] done" });
});
