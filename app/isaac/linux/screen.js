// The windows on the screen, from the X server itself. No app is asked, so an app
// that hangs or lies about itself changes nothing here.
const { bytes, pack, request } = require("./x11");

const EVENT_MASK = 0x180000; // what window managers listen to
const above = {
  _NET_WM_WINDOW_TYPE_DOCK: 25,
  _NET_WM_WINDOW_TYPE_NOTIFICATION: 25,
  _NET_WM_WINDOW_TYPE_TOOLTIP: 25,
  _NET_WM_WINDOW_TYPE_MENU: 25,
  _NET_WM_WINDOW_TYPE_DROPDOWN_MENU: 25,
  _NET_WM_WINDOW_TYPE_POPUP_MENU: 25,
  _NET_WM_WINDOW_TYPE_COMBO: 25,
  _NET_WM_WINDOW_TYPE_SPLASH: 3,
  _NET_WM_WINDOW_TYPE_DESKTOP: -1,
};
const holds = (r, p) =>
  p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
/** What two places have in common. */
function overlap(a, b) {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return { x, y, w: Math.max(0, w), h: Math.max(0, h) };
}
const shared = (a, b) => {
  const { w, h } = overlap(a, b);
  return w * h;
};

async function createScreen(x, { own = process.pid } = {}) {
  const [resources, shape, randr] = await Promise.all(
    ["X-Resource", "SHAPE", "RANDR"].map((name) => x.extension(name)),
  );
  await Promise.all([
    x.ask(request(resources.major, 0, "1 1 2", 1, 2, 0)),
    x.ask(request(randr.major, 0, "4 4", 1, 5)),
  ]);

  /** The process that opened this window's connection. A window could name any. */
  async function pidOf(window) {
    const reply = await x.ask(
      request(resources.major, 4, "4 4 4", 1, window, 2),
    );
    if (!reply.readUInt32LE(8) || reply.length < 48) return 0;
    return reply.readUInt32LE(44);
  }
  async function children(window) {
    const reply = await x.ask(request(15, 0, "4", window));
    return Array.from({ length: reply.readUInt16LE(16) }, (_, i) =>
      reply.readUInt32LE(32 + i * 4),
    );
  }
  async function geometry(window) {
    const reply = await x.ask(request(14, 0, "4", window));
    const border = reply.readUInt16LE(20);
    return {
      depth: reply[1],
      x: reply.readInt16LE(12),
      y: reply.readInt16LE(14),
      w: reply.readUInt16LE(16) + 2 * border,
      h: reply.readUInt16LE(18) + 2 * border,
    };
  }
  /** Where this window is, in points of the whole screen. */
  async function place(window) {
    const [{ w, h }, at] = await Promise.all([
      geometry(window),
      x.ask(request(40, 0, "4 4 2 2", window, x.root, 0, 0)),
    ]);
    return { x: at.readInt16LE(12), y: at.readInt16LE(14), w, h };
  }
  /** Window managers put the app's window into one of their own. */
  async function clientIn(window, depth = 0) {
    if (await x.property(window, "WM_STATE")) return window;
    if (depth === 3) return null;
    const inner = await Promise.all(
      (await children(window)).map((w) => clientIn(w, depth + 1)),
    );
    return inner.find(Boolean) ?? null;
  }
  const namesOf = async (window, property) =>
    Promise.all((await x.numbers(window, property)).map(x.nameOf));

  async function about(window) {
    const [wm, classes, types, states] = await Promise.all([
      x.text(window, "_NET_WM_NAME"),
      x.text(window, "WM_CLASS"),
      namesOf(window, "_NET_WM_WINDOW_TYPE"),
      namesOf(window, "_NET_WM_STATE"),
    ]);
    const title = wm ?? (await x.text(window, "WM_NAME")) ?? "";
    const [instance = "", group = ""] = (classes ?? "").split("\0");
    return { title, group: group || instance, instance, types, states };
  }
  /** What belongs to the window but isn't seen as part of it: a shadow. */
  async function trimmed(area, client) {
    const [l = 0, r = 0, t = 0, b = 0] = await x.numbers(
      client,
      "_GTK_FRAME_EXTENTS",
    );
    return {
      x: area.x + l,
      y: area.y + t,
      w: area.w - l - r,
      h: area.h - t - b,
    };
  }

  async function look(id) {
    try {
      const attributes = await x.ask(request(3, 0, "4", id));
      const isShown = attributes[26] === 2;
      if (!isShown || attributes.readUInt16LE(12) === 2) return null;
      const [outer, client] = await Promise.all([geometry(id), clientIn(id)]);
      const window = client ?? id;
      const [pid, more, seen] = await Promise.all([
        pidOf(window),
        about(window),
        client ? trimmed(outer, client) : outer,
      ]);
      const isFree = attributes[27] === 1; // no window manager moves it
      const type = more.types.find((name) => Object.hasOwn(above, name));
      const isAbove = more.states.includes("_NET_WM_STATE_ABOVE");
      return {
        id: window,
        outer: id,
        full: outer, // with its shadow, as it is drawn
        depth: outer.depth,
        pid,
        ...{ x: seen.x, y: seen.y, w: seen.w, h: seen.h },
        layer: type ? above[type] : isFree ? 25 : isAbove ? 3 : 0,
        ...more,
        isOurs: pid === own,
      };
    } catch (error) {
      if (error.code === "x11") return null; // it closed in the meantime
      throw error;
    }
  }

  /** The program that draws the desktop keeps a see-through window over all of it. */
  async function isGlass(w) {
    if (w.w < x.width || w.h < x.height || !w.pid) return false;
    const [manager] = await x.numbers(x.root, "_NET_SUPPORTING_WM_CHECK");
    return !!manager && (await pidOf(manager).catch(() => 0)) === w.pid;
  }

  /** All windows that can be seen, front to back. */
  async function windows() {
    const all = (await children(x.root)).toReversed();
    const shown = (await Promise.all(all.map(look))).filter(Boolean);
    return Promise.all(
      shown.map(async (w) =>
        w.id === w.outer && (await isGlass(w)) ? { ...w, clear: true } : w,
      ),
    );
  }

  /** Whether a click there reaches the window. Some let clicks through. */
  async function takes(w, p) {
    if (!holds(w.full, p)) return false;
    const reply = await x.ask(request(shape.major, 8, "4 1 x x x", w.outer, 2));
    return Array.from({ length: reply.readUInt32LE(8) }, (_, i) => ({
      x: w.full.x + reply.readInt16LE(32 + i * 8),
      y: w.full.y + reply.readInt16LE(34 + i * 8),
      w: reply.readUInt16LE(36 + i * 8),
      h: reply.readUInt16LE(38 + i * 8),
    })).some((part) => holds(part, p));
  }
  /** The window that a click at this point would reach. */
  async function at(p) {
    for (const w of await windows()) if (await takes(w, p)) return w;
    return null;
  }

  /** The window of the app in front, or null. */
  async function front() {
    const [active] = await x.numbers(x.root, "_NET_ACTIVE_WINDOW");
    if (!active) return null;
    return (await windows()).find((w) => w.id === active) ?? null;
  }
  /** Which process gets the keys right now. A panel can have them too. */
  async function keyboard() {
    const focus = (await x.ask(request(43, 0))).readUInt32LE(8);
    return focus > 1 ? pidOf(focus).catch(() => 0) : 0;
  }

  // ---- Changing windows, by asking the window manager

  async function tell(window, name, values) {
    const event = Buffer.alloc(32);
    event[0] = 33;
    event[1] = 32;
    event.writeUInt32LE(window, 4);
    event.writeUInt32LE(await x.atom(name), 8);
    values.forEach((v, i) => event.writeUInt32LE(v >>> 0, 12 + i * 4));
    await x.check(pack(25, 0, bytes("4 4", x.root, EVENT_MASK), event));
  }
  const toFront = (window) => tell(window, "_NET_ACTIVE_WINDOW", [2, 0, 0]);
  const close = (window) => tell(window, "_NET_CLOSE_WINDOW", [0, 2]);
  const minimize = (window) => tell(window, "WM_CHANGE_STATE", [3]);
  async function unlock(window) {
    const all = await Promise.all(
      ["_NET_WM_STATE_MAXIMIZED_VERT", "_NET_WM_STATE_MAXIMIZED_HORZ"].map(
        x.atom,
      ),
    );
    await tell(window, "_NET_WM_STATE", [0, ...all, 2]);
  }
  /** Moves the window so that what people see of it fills this area. */
  async function move(window, area) {
    const [[l = 0, r = 0, t = 0, b = 0], [sl = 0, sr = 0, st = 0, sb = 0]] =
      await Promise.all([
        x.numbers(window, "_NET_FRAME_EXTENTS"),
        x.numbers(window, "_GTK_FRAME_EXTENTS"),
      ]);
    const flags = 0x2f00 | 1; // all four values, from a tool, by the top left
    await tell(window, "_NET_MOVERESIZE_WINDOW", [
      flags,
      area.x - sl,
      area.y - st,
      Math.max(1, area.w - l - r + sl + sr),
      Math.max(1, area.h - t - b + st + sb),
    ]);
  }

  /** The windows of an app, also those that are minimised. */
  async function windowsOf(pid) {
    const [listed, [active]] = await Promise.all([
      x.numbers(x.root, "_NET_CLIENT_LIST"),
      x.numbers(x.root, "_NET_ACTIVE_WINDOW"),
    ]);
    const shown = await windows();
    const all = await Promise.all(
      listed.map(async (id) => {
        try {
          if ((await pidOf(id)) !== pid) return null;
          const seen = shown.find((w) => w.id === id);
          if (seen) return { ...seen, main: id === active };
          const hidden = await about(id);
          const isDown = hidden.states.includes("_NET_WM_STATE_HIDDEN");
          return {
            id,
            pid,
            ...hidden,
            ...(await place(id)),
            minimized: isDown,
          };
        } catch (error) {
          if (error.code === "x11") return null;
          throw error;
        }
      }),
    );
    return all.filter(Boolean);
  }

  async function monitors() {
    const reply = await x.ask(request(randr.major, 42, "4 1 x x x", x.root, 1));
    const all = [];
    let from = 32;
    for (let n = reply.readUInt32LE(12); n > 0; n--) {
      all.push({
        x: reply.readInt16LE(from + 8),
        y: reply.readInt16LE(from + 10),
        w: reply.readUInt16LE(from + 12),
        h: reply.readUInt16LE(from + 14),
      });
      from += 24 + reply.readUInt16LE(from + 6) * 4;
    }
    return all.length ? all : [{ x: 0, y: 0, w: x.width, h: x.height }];
  }
  /** The part of each display that panels leave free. */
  async function workAreas() {
    const [all, [desk = 0], areas] = await Promise.all([
      monitors(),
      x.numbers(x.root, "_NET_CURRENT_DESKTOP"),
      x.numbers(x.root, "_NET_WORKAREA"),
    ]);
    const [ax, ay, aw, ah] = areas.slice(desk * 4);
    if (!aw) return all;
    // One area for all displays together. Of each display, what lies in it.
    return all.map((m) => {
      const left = Math.max(m.x, ax);
      const top = Math.max(m.y, ay);
      const part = {
        x: left,
        y: top,
        w: Math.min(m.x + m.w, ax + aw) - left,
        h: Math.min(m.y + m.h, ay + ah) - top,
      };
      return part.w > 0 && part.h > 0 ? part : m;
    });
  }

  return {
    at,
    front,
    keyboard,
    close,
    minimize,
    monitors,
    move,
    pidOf,
    place,
    toFront,
    unlock,
    windows,
    windowsOf,
    workAreas,
  };
}

module.exports = { createScreen, holds, overlap, shared };
