const test = require("node:test");
const assert = require("node:assert/strict");
const { createAwake } = require("../../../app/isaac/awake");

test("LGT-1 Isaac stays awake only while it works, with one hold at a time", () => {
  const did = [];
  const keep = createAwake({
    start: (kind) => did.push(kind) - 1, // the first number is 0
    stop: (id) => did.push(id),
  });
  for (const isBusy of [false, true, true, false, false, true]) keep(isBusy);
  assert.deepEqual(did, [
    "prevent-app-suspension",
    0,
    "prevent-app-suspension",
  ]);
});
