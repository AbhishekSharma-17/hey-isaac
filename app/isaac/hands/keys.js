// Key chords: one way to write them, and what each may do. Only chords known to
// be harmless pass without a question.
const mods = {
  cmd: "cmd command ⌘ meta super win",
  ctrl: "ctrl control ctl ⌃",
  alt: "alt option opt ⌥",
  shift: "shift ⇧",
  fn: "fn function globe",
};
const names = {
  return: "return enter ret ↩ ⏎ cr",
  keypadenter: "keypadenter numpadenter",
  escape: "escape esc",
  delete: "delete backspace bksp",
  forwarddelete: "forwarddelete fwddelete forwarddel del",
  space: "space spacebar",
  tab: "tab",
  left: "left leftarrow arrowleft",
  right: "right rightarrow arrowright",
  up: "up uparrow arrowup",
  down: "down downarrow arrowdown",
  home: "home",
  end: "end",
  pageup: "pageup pgup",
  pagedown: "pagedown pgdn",
  "-": "minus hyphen dash",
  "=": "equal equals",
  "+": "plus",
  ",": "comma",
  ".": "period dot",
  "/": "slash",
  ";": "semicolon",
  "`": "grave backtick",
  "[": "leftbracket lbracket",
  "]": "rightbracket rbracket",
};
const table = (of) =>
  new Map(
    Object.entries(of).flatMap(([to, from]) =>
      from.split(" ").map((name) => [name, to]),
    ),
  );
const modOf = table(mods);
const nameOf = table(names);
// The app itself decides which key is the main one on this computer.
const main = process.platform === "darwin" ? "cmd" : "ctrl";

/** { mods: ["cmd"], key: "a", chord: "cmd+a" }, or null for a chord nobody knows. */
function parseChord(text) {
  let parts = String(text ?? "")
    .trim()
    .toLowerCase()
    .split("+")
    .map((p) => p.trim());
  // “cmd++” means the plus key.
  if (parts.length > 1 && parts.at(-1) === "" && parts.at(-2) === "")
    parts = [...parts.slice(0, -2), "+"];
  const held = parts
    .slice(0, -1)
    .map((p) => (p === "primary" ? main : modOf.get(p)));
  const last = parts.at(-1);
  const key = nameOf.get(last) ?? (/^[!-~]$/.test(last) ? last : null);
  if (!key || held.includes(undefined)) return null;
  const order = Object.keys(mods).filter((m) => held.includes(m));
  return { mods: order, key, chord: [...order, key].join("+") };
}

/** Lets people write where a file is, in the window for choosing one. */
const goToFolder = main === "cmd" ? "cmd+shift+g" : "ctrl+l";

const moves = "left right up down home end pageup pagedown tab escape".split(
  " ",
);
const enters = ["return", "keypadenter"];
// With the main key alone: copy, undo, find, new tab, zoom and the like.
const everyday = [..."acxzfgtnlrbiupswqmhko0123456789-=+,.;`[]"];
const withShift = [..."tzng[]-=+"];

/**
 * What a chord does: "nothing" risky, "typing" one character, "space", "enter",
 * "paste", "erase", or one of the question kinds.
 */
function chordMeans({ mods: held, key }, app) {
  const only = (...wanted) =>
    held.length === wanted.length && wanted.every((m) => held.includes(m));
  if (enters.includes(key)) return "enter";
  if (app === "terminal" && key !== "v") {
    // Ctrl with J, M or O runs the line, exactly like Enter. Cmd with R or B
    // starts a program in some editors.
    if (held.includes("ctrl"))
      return only("ctrl") && [..."acelu"].includes(key) ? "nothing" : "run";
    if (/^(?:[a-z]|f\d+)$/.test(key) && held.length && !only("shift"))
      return only("cmd") && [..."acxzftnlws"].includes(key) ? "nothing" : "run";
  }
  if (key === "delete" || key === "forwarddelete") return "erase";
  if (
    app === "files" &&
    (only("cmd") || only("ctrl") || only("alt")) &&
    ["o", "down"].includes(key)
  )
    return "run"; // opens whatever is selected, a program too
  // In the Finder this takes the copied files away from where they were.
  if (app === "files" && key === "v" && only("cmd", "alt")) return "move";
  if (moves.includes(key)) return "nothing";
  if (key === "space") return held.length ? "unclear" : "space";
  if (
    key === "v" &&
    (only("cmd") ||
      only("ctrl") ||
      only("cmd", "shift") ||
      only("ctrl", "shift"))
  )
    return "paste";
  if (!held.length || only("shift")) return "typing";
  if (only("cmd") || only("ctrl"))
    return everyday.includes(key) ? "nothing" : "unclear";
  if (only("cmd", "shift") || only("ctrl", "shift")) {
    if (key === "d") return app === "mail" ? "send" : "unclear";
    return withShift.includes(key) ? "nothing" : "unclear";
  }
  return "unclear";
}

// With Cmd or Ctrl these letters stay in the browser: select all, undo, find, go to
// an address, tabs, windows, load again, paste. All others may copy, cut, print,
// save or mail what the page shows. So does Shift with Delete outside of a Mac.
const staying = [..."azfgltnrwv"];
const takesOut = ({ mods: held, key }) =>
  held.some((m) => ["cmd", "ctrl"].includes(m))
    ? /^[a-z]$/.test(key) && !staying.includes(key)
    : held.includes("shift") && key === "forwarddelete";

module.exports = { chordMeans, goToFolder, parseChord, takesOut };
