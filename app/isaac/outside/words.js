// What never goes back to another program (OUT-10), whatever the user clicked:
// passwords, keys, phone numbers and pictures.
const { blackOut } = require("../commands/secrets"); // built with this part

const gone = "[left out]";
// Letters that nobody can see in a question.
const hidden = /[^\P{Cc}\n\t\r]|[^\P{Cf}\u200c\u200d]/u;
const picture = /data:image\/[^\s"')]*|[\w+/]{200,}={0,2}/g;
// Seven digits or more, with the usual signs between them.
const number =
  /(?<!\w)(?<!\d[.:])[+(]{0,2}\d(?:[\s().\u2010-\u2015\u00a0/-]{0,3}\d){6,14}(?![\w:])/g;
const date =
  /^(?:\d{4}([-/.])\d{1,2}\1\d{1,2}|\d{1,2}([-/.])\d{1,2}\2\d{4})(?:\s\d{1,2})?$/;

const clean = (text) =>
  blackOut(text)
    .replace(picture, gone)
    .replace(number, (all) => (date.test(all) ? all : gone))
    .trim();

module.exports = { clean, hidden };
