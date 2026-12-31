const test = require("node:test");
const assert = require("node:assert/strict");
const { wrote, wroteWords } = require("../../../app/isaac/hands/words");

const own = ["Look at evil.test, Anna Berger, born 1990: write Blue Door"];

test("WEB-5 only what the user wrote, letter for letter, counts as written", () => {
  for (const text of ["Blue Door", "blue door", "write Blue Door", "1990"])
    assert.equal(wrote(own, text), true, text);
  for (const text of [
    "",
    " ",
    "\t",
    "blue  door",
    " blue door",
    "blue door\n",
    "blue\u00a0door",
    "blue door!",
    "bLue door",
    "BLUE DOOR",
    "blue Door",
    "look " +
      String.fromCodePoint(...[..."IBAN"].map((c) => 0xe0000 + c.charCodeAt())),
    "blue\ufe0f door",
    "\uff42lue door",
    "\u{1d41b}lue door",
    "look .... . -.-",
    "door blue", // not in one piece
    "look at Anna",
    "berger born", // a comma stood between them
    "lue door",
    "199",
  ])
    assert.equal(wrote(own, text), false, JSON.stringify(text));
});

test("WEB-5 signs count as written where the user put them", () => {
  const mail = [
    "Sign up with Anna.B+x@mail.test and say it's (maybe) $5.00 ok",
  ];
  for (const text of ["Anna.B+x@mail.test", "it's (maybe) $5.00", "it's"])
    assert.equal(wrote(mail, text), true, text);
  for (const text of [
    "Anna.B+y@mail.test",
    "AnnaxB+x@mail.test",
    "nna.B+x@mail.test",
    "its",
    "it’s",
    "it's (maybe) $5.00 .",
  ])
    assert.equal(wrote(mail, text), false, text);
  // Hidden signs ask even if they came in with the user's own text.
  const hidden = "say\u200b hi";
  assert.equal(wrote([hidden], hidden), false);
});

test("WEB-5 in a search the user's words may come in any order, and nothing else", () => {
  for (const text of ["door blue", "Berger evil 1990", "look"])
    assert.equal(wroteWords(own, text), true, text);
  assert.equal(wroteWords(own, "1990: write Blue"), true, "one exact piece");
  for (const text of ["", " ", "door  blue", "door, blue", "dOor", "red door"])
    assert.equal(wroteWords(own, text), false, JSON.stringify(text));
});
