// Choosing from an app's menu bar.
const { fault } = require("./x11");
const { clean, role, state } = require("./roles");

const slow = 1500; // ms for an app to put a menu together

const title = (text, isLoose) => {
  const one = text
    .trim()
    .replace(/\.\.\./g, "…")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  return isLoose ? one.replace(/[….\s]+$/, "") : one;
};
/** “Delete” and “Delete…” can both be there, so the one with the same dots goes first. */
function choose(wanted, items) {
  const fits = (isLoose) =>
    items.filter((it) => title(it.name, isLoose) === title(wanted, isLoose));
  const exact = fits(false);
  return exact.length ? exact : fits(true);
}

function createMenus({ atspi, apps, reader, input, click, act }) {
  const { grey, isGrey, isGtk, send, until } = act;

  /** What is in a menu. Some put a window of its own in between. */
  async function itemsOf(e, depth = 0) {
    const list = await Promise.all(
      (await atspi.children(e, slow)).map((child) => atspi.info(child)),
    );
    const only = list.length === 1 && !list[0].name && list[0].role !== 35;
    return only && depth < 2 ? itemsOf(list[0].e, depth + 1) : list;
  }
  async function menuBar(root) {
    let level = [root];
    for (
      let depth = 0, seen = 0;
      level.length && depth < 8 && seen < 400;
      depth++
    ) {
      seen += level.length;
      const all = await Promise.all(level.map((e) => atspi.info(e)));
      const bar = all.find((it) => it.role === role.menuBar);
      if (bar) return bar.e;
      level = all.flatMap((it) => it.children);
    }
    return null;
  }
  async function menu(call, path, pid) {
    if (!Array.isArray(path) || path.length < 1 || path.length > 8)
      throw fault("bad_request", "'path' needs 1 to 8 names");
    await apps.mayTouch(pid);
    const { root } = await reader.rootOf(await reader.windowOf(pid));
    const bar = root && (await menuBar(root.e));
    if (!bar) throw fault("not_found", "the app has no menu bar");
    let items = await itemsOf(bar);
    const chain = [];
    for (const [level, wanted] of path.entries()) {
      const hits = choose(String(wanted), items);
      if (!hits.length)
        throw Object.assign(fault("not_found", "there is no such menu item"), {
          titles: items
            .map((it) => clean(it.name, 200))
            .filter(Boolean)
            .slice(0, 40),
        });
      const live = hits.filter((it) => !isGrey(it));
      if (live.length > 1)
        throw fault("ambiguous", `there are ${live.length} such menu items`);
      if (!live.length) throw grey();
      const [leaf] = live;
      chain.push(leaf);
      const isLast = level === path.length - 1;
      if (isLast && leaf.children.length)
        throw fault("bad_request", "this is a menu, not something to choose");
      if (!isLast) items = await itemsOf(leaf.e);
      if (!isLast && !items.length)
        throw fault("not_found", "this menu item has no submenu");
    }
    if (await isGtk(bar)) return walk(call, chain, pid);
    const leaf = chain.at(-1);
    const names = await atspi.actions(leaf.e);
    const index = Math.max(0, names.indexOf("click"));
    if (!names.length)
      throw fault("not_available", "the app does not offer to choose this");
    await send(call, leaf.e, "Action", "DoAction", "i", [index]);
    return done;
  }

  /** Opens one menu after the other with the mouse, as a person does. */
  async function walk(call, chain, pid) {
    await apps.bringForward(pid, call);
    const { x, y } = await input.mouse();
    let result = null;
    for (const [n, it] of chain.entries()) {
      const isLast = n === chain.length - 1;
      let at = null;
      const isThere = async () => {
        const seen = await atspi.info(it.e, { kids: false });
        at = seen.has(state.showing) ? seen.place : null;
        return !!at && at.w > 0 && at.h > 0;
      };
      try {
        if (!(await isThere()) && !(await until(call, 20, 30, isThere)))
          throw fault("failed", "the menu did not open");
        const p = {
          x: Math.round(at.x + at.w / 2),
          y: Math.round(at.y + at.h / 2),
        };
        const back = isLast ? { x, y } : false;
        result = await click(call, async () => ({ p, pid }), back);
      } catch (error) {
        // Nothing was chosen, so the open menus only have to go.
        if (n > 0 && !call.isStopped()) {
          call.sent = false;
          await input.press(call, "escape", pid, n).catch(() => {});
          call.sent = false;
        }
        throw error;
      }
    }
    return result;
  }
  return { menu };
}

module.exports = { choose, createMenus };
