const test = require("node:test");
const assert = require("node:assert/strict");
const { control } = require("../../../app/isaac/tasks/control");
const { isAnswer } = require("../../../app/isaac/yes-and-no");
const said = require("./fixtures/said.json");

test("CTL-3 the local rule decides all 40 control sentences without a model", () => {
  for (const { id, text, control: wanted, also = [] } of said.controls)
    assert.ok(
      [wanted, ...also].includes(control(text)),
      `${id} “${text}”: ${control(text)}`,
    );
});

test("CTL-3 no other sentence of the test set is taken for a control word", () => {
  // Ending a task on "Stop the video" would be as wrong as missing "Stop".
  for (const text of said.sentences) assert.equal(control(text), null, text);
});

test("CTL-3 stop wins over pause, and a sentence that takes it back decides nothing", () => {
  assert.equal(control("wait, stop!"), "stop");
  assert.equal(control("stop. No, carry on"), null);
  assert.equal(control("ruko"), "pause");
  assert.equal(control("रुको!"), "pause");
  for (const nothing of ["", "  ", "…", "okay", "no", null, undefined])
    assert.equal(control(nothing), null);
});

test("only a bare yes or no belongs to an open question", () => {
  for (const text of [
    "Yes",
    "no.",
    "Allow!",
    "Yes please",
    "Go ahead",
    "Don’t",
    "Don't do it.",
    "Nope",
    "Isaac, yes",
    "Approved, Isec",
    "No, Isaac",
  ])
    assert.equal(isAnswer(text), true, text);
  for (const text of ["Yes, but change the title", "Allow Amazon", "now"])
    assert.equal(isAnswer(text), false, text);
});
