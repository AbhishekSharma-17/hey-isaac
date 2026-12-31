// What the tests need to know from files that only Electron can run.
const fs = require("node:fs");
const path = require("node:path");

const show = path.join(__dirname, "../../../app/isaac/show");
const source = (file) => fs.readFileSync(path.join(show, file), "utf8");

/** The kinds of windows with what each page may tell, from windows.js. */
function kindsOf() {
  const [, text] = /const kinds = (\{[\s\S]*?\n\});/.exec(source("windows.js"));
  return require("node:vm").runInNewContext(`(${text})`);
}

module.exports = { kindsOf, show, source };
