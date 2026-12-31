const { test } = require("node:test");
const assert = require("node:assert/strict");
const { english } = require("../../../app/isaac/personal/texts");
const { updated } = require("../../../app/isaac/recordings/update");
const { pressed, recorded } = require("./stage");

/** What the update is after the AI did these things in the place of step 2. */
const after = (old, entries, values = {}) =>
  updated(
    recorded([pressed("Create", old)], {
      inputs: [{ id: "i1", label: "Title" }],
    }),
    {
      entries: entries.map((e) => ({ effect: "none", ...e, stepId: "2" })),
      replay: { changed: ["2"], values },
    },
    english,
  );

test("REC-7 an update keeps the stricter effect of old and new", () => {
  const effect = (old, now) =>
    after({ effect: old }, [pressed("Make", { effect: now })]).recording
      .steps[1].effect;
  assert.equal(effect("send", "none"), "send");
  assert.equal(effect("none", "pay"), "pay");
  assert.equal(effect("none", "none"), "none");
  assert.equal(effect(undefined, "none"), undefined, "nobody knew it");
});

test("REC-6 an update is offered only if it is clear which press took the place", () => {
  const { recording, lines } = after({}, [
    pressed("Later", { window: "Update" }),
    pressed("Make"),
  ]);
  assert.equal(recording.steps[1].target.name, "Make");
  assert.deepEqual(lines, ["Step 2: Press “Create” → Press “Make”"]);
  assert.equal(after({}, [pressed("Make"), pressed("Print")]), null);
  const closed = pressed("Close", { window: "Done" });
  assert.equal(after({}, [pressed("Make"), closed]), null);
  assert.equal(after({}, []), null);
});

test("REC-9 a word of this run becomes a gap only where words are", () => {
  for (const word of ["Books", "press", "button"]) {
    const { steps } = after({}, [pressed("Make")], { i1: word }).recording;
    const { app, action, target } = steps[1];
    assert.deepEqual([app, action, target.role], ["Books", "press", "button"]);
  }
  const { steps } = after({}, [pressed("Make May")], { i1: "May" }).recording;
  assert.equal(steps[1].target.name, "Make {i1}");
});

test("REC-6 another website is said in the offer", () => {
  const { lines, recording } = after({ site: "https://a.example" }, [
    pressed("Create", { site: "https://b.example" }),
  ]);
  assert.equal(recording.steps[1].site, "https://b.example");
  assert.match(lines[0], /a\.example.*→.*b\.example/);
});
