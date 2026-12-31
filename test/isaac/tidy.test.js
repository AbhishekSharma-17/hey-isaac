const test = require("node:test");
const assert = require("node:assert/strict");
const { tidy } = require("../../app/isaac/tidy");

for (const [said, short] of [
  [
    "Okay, so, um, can you open WhatsApp and go to to Pallu",
    "Open WhatsApp and go to Pallu",
  ],
  [
    "Now continue the, uh, GST PDF that I asked",
    "Continue the GST PDF that I asked",
  ],
  [
    "Now, wa- wait, where does this this come from",
    "Wait, where does this come from",
  ],
  ["Say hello to Umar and Erma", "Say hello to Umar and Erma"],
  ["Play the I-95 video", "Play the I-95 video"],
  ["Right click the file", "Right click the file"],
  ["Like the photo", "Like the photo"],
  ["Okay", "Okay"],
  ["Um", "Um"],
])
  test(`filler words: ${said}`, () => assert.equal(tidy(said), short));
