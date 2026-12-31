// The words of AT-SPI, the accessibility service of Linux desktops, in ours.
const { isPasswordId } = require("../eyes/private");

const state = {
  active: 1,
  busy: 3,
  checked: 4,
  defunct: 6,
  editable: 7,
  enabled: 8,
  expandable: 9,
  expanded: 10,
  focusable: 11,
  focused: 12,
  iconified: 15,
  modal: 16,
  pressed: 20,
  selectable: 22,
  selected: 23,
  sensitive: 24,
  showing: 25,
  visible: 30,
  mixed: 32,
  default: 39,
};
const role = {
  combo: 11,
  icon: 26,
  image: 27,
  listItem: 32,
  menu: 33,
  menuBar: 34,
  menuItem: 35,
  password: 40,
  terminal: 60,
  toggle: 62,
  cell: 56,
  application: 75,
};
const controls = {
  7: "checkbox",
  8: "menu item",
  9: "color",
  10: "button",
  26: "item",
  32: "row",
  33: "menu item",
  35: "menu item",
  37: "tab",
  40: "password box",
  43: "button",
  44: "radio button",
  45: "menu item",
  51: "slider",
  56: "row",
  57: "button",
  59: "menu item",
  60: "text box",
  61: "text box",
  62: "switch",
  77: "text box",
  79: "text box",
  88: "link",
  90: "row",
  91: "row",
  129: "menu button",
  130: "switch",
};
const boxes = new Set(["text box", "search box", "combo box", "password box"]);
const windows = new Set([2, 9, 16, 19, 22, 23, 69]);
const pages = new Set([82, 92, 93, 94, 95, 96]);
const words = new Set([29, 73, 81, 83, 105, 116]);
// Scroll bars, rulers and lines between things.
const skipped = new Set([48, 50, 74]);
// In a page these only hold other things, unless they react to a click.
const plain = new Set([20, 25, 27, 39, 56, 73, 83, 85, 99, 110, 116]);

/** What people call this, or "" for things that are no controls. */
function wordFor({ role: r, has, attributes = {}, web }) {
  const kind = attributes["text-input-type"];
  if (r === role.password || kind === "password") return "password box";
  // A page can dress a password box up as a button. That it can be written in
  // is all that is left of it then.
  if (web && has(state.editable) && ["button", "switch"].includes(controls[r]))
    return "password box";
  if (r === role.combo)
    return has(state.editable) ? "combo box" : "menu button";
  if (r === 52) return has(state.editable) ? "text box" : "stepper";
  // A cell of a page is a row of nothing.
  if (
    web &&
    (r === role.cell || (r === role.listItem && !has(state.selectable)))
  )
    return "";
  const word = controls[r] ?? "";
  const isSearch =
    kind === "search" || /\bsearchbox\b/.test(attributes["xml-roles"] ?? "");
  const { id, "html-input-name": name } = attributes;
  if (boxes.has(word) && [id, name].some(isPasswordId)) return "password box";
  return word === "text box" && isSearch ? "search box" : word;
}

/** One line, without the signs that only draw something. */
function clean(text, most = 96) {
  const one = String(text ?? "")
    .replace(/[\u{E000}-\u{F8FF}\u200B\uFFFC]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const letters = [...one];
  return letters.length > most
    ? letters.slice(0, most - 1).join("") + "…"
    : one;
}

module.exports = {
  boxes,
  clean,
  pages,
  plain,
  role,
  skipped,
  state,
  windows,
  wordFor,
  words,
};
