// The talk key, shortcuts, and that the user takes over. The X server tells of
// every key and click, also while an app has the keyboard for itself. What Isaac
// sends is noted before, so anything else is the user. `raw` is a connection of its
// own for these events, because the server leaves out the end of a shortcut for
// the one that asked for the shortcut.
const { fault, request } = require("./x11");
const { parse } = require("./keyboard");

const RAW = [13, 14, 15, 16, 17]; // key down, up, button down, up, moved
const [KEY_DOWN, KEY_UP, BUTTON_DOWN, BUTTON_UP] = RAW;
const locks = [0, 2, 16, 18]; // Caps Lock and Num Lock don't matter
const seldom = 100; // ms between two events of a kind
const alone = {
  0xffe3: ["ctrl", 4],
  0xffe4: ["ctrl", 4],
  0xffe1: ["shift", 1],
  0xffe2: ["shift", 1],
  0xffe9: ["leftOption", 8],
  0xffea: ["rightOption", 8],
  0xfe03: ["rightOption", 0], // Alt Gr
  0xffeb: ["cmd", 64],
  0xffec: ["cmd", 64],
};
const mouse = { 2: "mouse2", 8: "mouse3", 9: "mouse4" };

async function createNoticing(x, { raw, keyboard, screen, apps, halt, emit }) {
  const { major } = await raw.extension("XInputExtension");
  await raw.ask(request(major, 47, "2 2", 2, 2));
  const own = []; // what Isaac sent and the server has not told yet
  const down = new Map(); // key -> what it is called and does
  const only = new Map(); // the keys that count when pressed alone
  const last = {};
  const hotkeys = new Map(); // id -> { key, mask, halts, isDown }
  let isListening = false;
  let isOn = false;

  /** Asks the server for the raw events, or no longer. */
  async function follow() {
    const wanted = isListening || hotkeys.size > 0;
    if (wanted === isOn) return;
    isOn = wanted;
    await keyboard.load();
    const mask = wanted ? RAW.reduce((sum, n) => sum | (1 << n), 0) : 0;
    down.clear();
    only.clear();
    own.length = 0;
    await raw.check(request(major, 46, "4 2 x x 2 2 4", x.root, 1, 1, 1, mask));
  }
  /** Isaac's own key or click, just before it is sent. */
  function mine(type, detail) {
    // The numbers of plain events, as raw ones.
    const kind = { 2: 13, 3: 14, 4: 15, 5: 16, 6: 17 }[type];
    if (isOn) own.push({ kind, detail, until: Date.now() + 1000 });
  }
  function isMine(kind, detail) {
    const now = Date.now();
    while (own.length && own[0].until < now) own.shift();
    const at = own.findIndex((o) => o.kind === kind && o.detail === detail);
    if (at < 0) return false;
    own.splice(at, 1);
    return true;
  }

  const other = () => {
    for (const key of only.keys()) only.set(key, false);
  };
  /** A key that can be a shortcut on its own. Never which letter was typed. */
  function single(id, name, isDown, at) {
    if (!isDown) {
      emit("key", { key: name, down: false, at, alone: !!only.get(id) });
      only.delete(id);
      return;
    }
    const first = only.size === 0;
    other();
    only.set(id, first);
    emit("key", { key: name, down: true, at });
  }
  function user(what, at) {
    if (at - (last[what] ?? 0) < seldom) return;
    last[what] = at;
    const whose = async () => {
      if (what === "move") return null;
      if (what === "key") return apps.about(await screen.keyboard());
      const top = await screen.at(await keyboard.modifiers());
      return top?.pid ? apps.about(top.pid, top) : null;
    };
    void whose()
      .catch(() => null)
      .then((app) => emit("user", { what, app, at }));
  }

  function shortcuts(key, isDown, at) {
    const mask = [...down.values()].reduce((sum, bit) => sum | bit, 0);
    let isTaken = false;
    for (const [id, hotkey] of hotkeys) {
      if (hotkey.key !== key) continue;
      if (isDown ? hotkey.mask !== mask : !hotkey.isDown) continue;
      hotkey.isDown = isDown;
      isTaken = true;
      if (isDown && hotkey.halts) halt();
      emit("hotkey", { id, phase: isDown ? "down" : "up", at });
    }
    return isTaken;
  }
  raw.on((event) => {
    if ((event[0] & 127) !== 35 || event[1] !== major) return;
    const kind = event.readUInt16LE(8);
    if (!RAW.includes(kind)) return;
    const detail = event.readUInt32LE(16);
    if (isMine(kind, detail)) return;
    const at = Date.now();
    if (kind === KEY_DOWN || kind === KEY_UP) {
      const isDown = kind === KEY_DOWN;
      if (isDown && down.has(detail)) return; // it repeats
      const symbol = keyboard.symbolsOf(detail)[0];
      const [name, bit = 0] = alone[symbol] ?? [];
      // A shortcut counts the keys that were down before its own.
      const isTaken = shortcuts(detail, isDown, at);
      if (isDown) down.set(detail, bit);
      else down.delete(detail);
      if (!isListening) return;
      if (name) return single(detail, name, isDown, at);
      if (!isDown) return;
      other();
      if (!isTaken) user("key", at);
    } else if (!isListening) return;
    else if (kind === BUTTON_DOWN || kind === BUTTON_UP) {
      const isDown = kind === BUTTON_DOWN;
      if (mouse[detail])
        return single(1000 + detail, mouse[detail], isDown, at);
      if (!isDown) return;
      other();
      user(detail >= 4 && detail <= 7 ? "scroll" : "click", at);
    } else user("move", at);
  });

  // ---- Shortcuts

  const grab = (code, key, mask) =>
    locks.map((lock) =>
      code === 33
        ? request(33, 1, "4 2 1 1 1", x.root, mask | lock, key, 1, 1)
        : request(34, key, "4 2", x.root, mask | lock),
    );
  async function register(id, chord, { halts = false } = {}) {
    const { mods, key: name } = parse(chord);
    if (!mods.length && !/^(?:f\d+|escape|esc)$/.test(name))
      throw fault("bad_request", "a shortcut needs Ctrl, Alt or Super");
    const { key, mask } = await keyboard.chord(chord);
    await release(id);
    try {
      await Promise.all(grab(33, key, mask).map((r) => x.check(r)));
    } catch (error) {
      for (const r of grab(34, key, mask)) x.send(r);
      if (error.number === 10)
        throw fault("taken", `'${chord}' is already used by another app`);
      throw error;
    }
    hotkeys.set(id, { key, mask, halts, isDown: false });
    await follow();
    return {};
  }
  async function release(id) {
    const hotkey = hotkeys.get(id);
    if (!hotkey) return false;
    hotkeys.delete(id);
    for (const r of grab(34, hotkey.key, hotkey.mask)) x.send(r);
    await follow();
    return true;
  }
  /**
   * Isaac's own Esc is meant for the app. While the user's stop key is Esc too,
   * the server would keep it from the app.
   */
  async function letThrough({ key, mask }, work) {
    const mine = [...hotkeys.values()].filter(
      (h) => h.key === key && h.mask === mask,
    );
    const all = (code) =>
      mine.flatMap((h) => grab(code, h.key, h.mask)).forEach((r) => x.send(r));
    all(34);
    try {
      return await work();
    } finally {
      // Only what is still wanted by now.
      for (const h of mine)
        if ([...hotkeys.values()].includes(h))
          grab(33, h.key, h.mask).forEach((r) => x.send(r));
    }
  }

  return {
    letThrough,
    mine,
    register,
    release,
    async listen(on) {
      isListening = on;
      await follow();
      return {};
    },
  };
}

module.exports = { createNoticing };
