// Which key makes which letter on the keyboard in use. A letter that isn't on it
// gets a spare key for a moment. Those are given out and taken back here.
const { fault, request } = require("./x11");

const mods = {
  ctrl: [0xffe3, 4],
  alt: [0xffe9, 8],
  shift: [0xffe1, 1],
  cmd: [0xffeb, 64], // the Super key
};
const order = Object.keys(mods);
const held = 1 | 4 | 8 | 64 | 128; // what would change the meaning of a key
const LOCK = 2;
const named = {
  return: 0xff0d,
  enter: 0xff0d,
  keypadenter: 0xff8d,
  tab: 0xff09,
  space: 0x20,
  delete: 0xff08,
  backspace: 0xff08,
  escape: 0xff1b,
  esc: 0xff1b,
  forwarddelete: 0xffff,
  home: 0xff50,
  end: 0xff57,
  pageup: 0xff55,
  pagedown: 0xff56,
  left: 0xff51,
  up: 0xff52,
  right: 0xff53,
  down: 0xff54,
  insert: 0xff63,
  capslock: 0xffe5,
};
for (let n = 1; n <= 20; n++) named[`f${n}`] = 0xffbd + n;

const symbolOf = (character) => {
  if (character === "\n" || character === "\r") return named.return;
  if (character === "\t") return named.tab;
  const point = character.codePointAt(0);
  return point < 0x100 ? point : 0x1000000 + point;
};
const isLetter = (c) => c.toLowerCase() !== c.toUpperCase();

/** { mods: ["ctrl"], key: "a" } of “ctrl+a”. */
function parse(chord) {
  const text = String(chord).trim().toLowerCase();
  const parts = text.endsWith("++")
    ? [...text.slice(0, -2).split("+"), "+"]
    : text === "+"
      ? ["+"]
      : text.split("+").map((part) => part.trim());
  const key = parts.pop();
  if (parts.some((part) => !Object.hasOwn(mods, part)))
    throw fault("bad_request", `unknown key in '${chord}'`);
  if (!Object.hasOwn(named, key) && [...key].length !== 1)
    throw fault("bad_request", `unknown key '${key}'`);
  return { mods: order.filter((m) => parts.includes(m)), key };
}

function createKeyboard(x, { settle = 30, rest = 1000 } = {}) {
  let known = new Map(); // key -> its symbols
  let isKnown = false;
  const given = new Map(); // symbol -> the spare key it has for now
  let timer = null;
  x.on((event) => {
    if ((event[0] & 127) === 34) isKnown = false; // another keyboard or layout
  });

  async function read() {
    const [first, last] = x.keys;
    const count = last - first + 1;
    const reply = await x.ask(request(101, 0, "1 1 x x", first, count));
    const each = reply[1];
    const all = new Map();
    for (let key = 0; key < count; key++)
      all.set(
        first + key,
        Array.from({ length: each }, (_, i) =>
          reply.readUInt32LE(32 + (key * each + i) * 4),
        ),
      );
    return all;
  }
  async function load() {
    if (isKnown) return;
    isKnown = true;
    const now = await read().catch((error) => {
      isKnown = false;
      throw error;
    });
    // Of our own only what is still there.
    for (const [symbol, key] of given)
      if (now.get(key)?.[0] !== symbol) given.delete(symbol);
    known = now;
  }
  function find(symbol, group) {
    if (group > 1) return null; // the plain list has only two layouts in it
    for (const level of [0, 1])
      for (const [key, symbols] of known) {
        const mine = symbols[group * 2] ? group * 2 : 0;
        if (symbols[mine + level] === symbol)
          return { key, shift: level === 1 };
      }
    return null;
  }
  const codeOf = (symbol) => {
    const at = find(symbol, 0);
    if (at) return at.key;
    throw fault("not_available", "this keyboard lacks a key that is needed");
  };

  // Twice the same, so that Shift can't change it.
  function give(key, symbol) {
    x.send(request(100, 1, "1 1 x x 4 4", key, 2, symbol, symbol));
    known.set(key, [symbol, symbol]);
  }
  /** Gives every character that has no key a spare one. */
  async function prepare(text) {
    clearTimeout(timer);
    await load();
    const { group } = await modifiers();
    const wanted = new Set([...text].map(symbolOf));
    let count = 0;
    for (const symbol of wanted) {
      if (find(symbol, group) || given.has(symbol)) continue;
      let key = [...known].find(([, held]) => held.every((s) => !s))?.[0];
      if (key == null) {
        const old = [...given.keys()].find((s) => !wanted.has(s));
        if (old == null) break; // the rest gets its turn later
        key = given.get(old);
        given.delete(old);
      }
      give(key, symbol);
      given.set(symbol, key);
      count++;
    }
    if (!count) return;
    await x.done();
    // The app has to read the new keys before the first one arrives.
    await new Promise((resolve) => setTimeout(resolve, settle));
  }
  /** Takes the spare keys back once the app has had time to read the last one. */
  function finish() {
    clearTimeout(timer);
    if (given.size) timer = setTimeout(() => void takeBack(), rest);
  }
  async function takeBack() {
    if (!given.size || !x.isOpen()) return;
    // Somebody may have changed the keyboard since. Only our own go.
    const now = await read().catch(() => new Map());
    for (const [symbol, key] of given)
      if (now.get(key)?.[0] === symbol) give(key, 0);
    given.clear();
    await x.done().catch(() => {});
  }

  /** What is held right now, and which layout is on. */
  async function modifiers() {
    const reply = await x.ask(request(38, 0, "4", x.root));
    const mask = reply.readUInt16LE(24);
    return {
      held: mask & held,
      isLocked: (mask & LOCK) !== 0,
      group: (mask >> 13) & 3,
      x: reply.readInt16LE(16),
      y: reply.readInt16LE(18),
    };
  }

  /** The key for one character of a text: { key, shift }. */
  function keyFor(character, { group, isLocked }) {
    const symbol = symbolOf(character);
    const spare = given.get(symbol);
    if (spare != null) return { key: spare, shift: false };
    const at = find(symbol, group);
    if (!at) return null;
    // Caps Lock turns the letters around, and Shift turns them back.
    const turn = isLocked && isLetter(character);
    return { key: at.key, shift: turn ? !at.shift : at.shift };
  }
  /** The keys of a chord: { mods: [codes], key }. */
  async function chord(text) {
    const { mods: wanted, key } = parse(text);
    await load();
    const { group } = await modifiers();
    const symbol = named[key] ?? symbolOf(key);
    // Shortcuts keep their place when a layout has no Latin letters.
    const at = find(symbol, group) ?? find(symbol, 0);
    if (!at) throw fault("bad_request", `'${key}' is not on this keyboard`);
    const all =
      at.shift && !wanted.includes("shift") ? [...wanted, "shift"] : wanted;
    return {
      mods: order.filter((m) => all.includes(m)).map((m) => codeOf(mods[m][0])),
      mask: all.reduce((sum, m) => sum | mods[m][1], 0),
      key: at.key,
    };
  }

  return {
    chord,
    finish,
    keyFor,
    load,
    modifiers,
    prepare,
    shift: () => codeOf(mods.shift[0]),
    symbolsOf: (key) => known.get(key) ?? [],
    takeBack,
  };
}

module.exports = { createKeyboard, mods, parse };
