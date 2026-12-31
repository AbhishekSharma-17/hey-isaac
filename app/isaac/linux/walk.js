// The way through everything in a window, many elements at the same time.
const { key, told } = require("./atspi");
const {
  boxes,
  clean,
  pages,
  plain,
  role,
  skipped,
  state,
  words,
} = require("./roles");
const { overlap, shared } = require("./screen");

const together = 24; // elements that are asked about at the same time
const longList = 300;
const isBoxed = (it) => boxes.has(it.word);
const isShown = (at) => !!at && at.w >= 1 && at.h >= 1;

/** At most `count` of these at once. */
function limiter(count) {
  const queue = [];
  let free = count;
  return async (work) => {
    if (free > 0) free--;
    else await new Promise((go) => queue.push(go));
    try {
      return await work();
    } finally {
      if (queue.length) queue.shift()();
      else free++;
    }
  };
}

/** Goes through a window. `k` tells what it found and why it isn't everything. */
function createWalk({ atspi, window, end, max, engine }) {
  const known = new Set();
  const slot = limiter(together);
  const k = {
    found: 0,
    seen: 0,
    slow: 0,
    full: true,
    why: null,
    missed: null,
    pages: [],
    focus: null,
  };
  const stop = (why) => {
    k.full = false;
    k.why ??= why;
  };
  const miss = (error) => {
    const isSlow = error?.code === "timeout" || error?.code === "gone";
    if (isSlow) k.slow++;
    k.missed = isSlow ? "slow" : (k.missed ?? "gone");
    if (k.slow >= 3) stop("slow");
  };
  const isOver = () => {
    if (k.full && performance.now() > end) stop("time");
    else if (k.full && k.found >= max) stop("many");
    return !k.full;
  };

  /**
   * Of an app's list with thousands of entries only those that can be seen. Not
   * in a page, where anything can lie over the list.
   */
  async function inside(it) {
    if (engine || it.children.length <= longList || !isShown(it.place))
      return it.children;
    const x = Math.max(it.place.x, window.x) + 4;
    const top = Math.max(it.place.y, window.y);
    const low = Math.min(it.place.y + it.place.h, window.y + window.h);
    const places = Array.from({ length: 12 }, (_, i) =>
      Math.round(top + 3 + ((low - top - 6) * i) / 11),
    );
    const order = new Map(it.children.map((e, i) => [key(e), i]));
    const hits = await Promise.all(
      places.map((y) =>
        atspi
          .maybe(
            atspi.ask(it.e, "Component", "GetAccessibleAtPoint", "iiu", [
              x,
              y,
              0,
            ]),
          )
          .then((r) => (r ? order.get(key(r[0])) : undefined)),
      ),
    );
    const at = hits.filter((n) => n != null);
    const some = it.children.slice(Math.min(...at), Math.max(...at) + 1);
    const seen = at.length < 2 ? [] : some.slice(0, max);
    if (seen.length < it.children.length) k.missed ??= "many";
    return seen;
  }

  /** What stands in a page, where a browser keeps words apart from names. */
  async function wordsOf(it) {
    if (words.has(it.role) && it.name) return it.name;
    if (!it.web || engine !== "gecko" || it.word) return "";
    return clean(await atspi.text(it.e), 300);
  }

  async function control(it, row, isMenu) {
    const { has, e, word } = it;
    const c = { ...it, row, web: it.web };
    if (!c.name) c.name = await atspi.nameOf(it);
    if (!c.name && !boxes.has(word)) c.name = await textIn(it.children, 5);
    c.near = null;
    // Some rows are named by their explanation, not by the words that are seen.
    if (word === "row") c.near = (await textIn(it.children, 5)) || null;
    if (c.near === c.name) c.near = null;
    if (boxes.has(word)) {
      const count = word === "password box" ? null : await atspi.letters(e);
      if (count != null) c.filled = count > 0;
    } else c.value = await valueOf(it, isMenu);
    return c;
  }
  async function valueOf({ e, has, word, role: r }) {
    if (
      ["checkbox", "switch", "radio button"].includes(word) ||
      r === 8 ||
      r === 45
    ) {
      if (has(state.mixed)) return "mixed";
      const on = has(state.checked) || has(state.pressed);
      return word === "menu item" ? (on ? "on" : null) : on ? "on" : "off";
    }
    if (word === "tab") return has(state.selected) ? "on" : "off";
    if (word === "slider" || word === "stepper") {
      const now = await atspi.maybe(atspi.get(e, "Value", "CurrentValue"));
      return now == null ? null : String(Math.round(now * 100) / 100);
    }
    return null;
  }
  /** The visible words inside a button or a row, never the contents of a box. */
  async function textIn(list, left) {
    const all = [];
    for (const e of list.slice(0, left)) {
      const it = await atspi.info(e, { web: !!engine }).catch(() => null);
      if (!it || boxes.has(it.word) || !it.has(state.showing)) continue;
      all.push(it.name || (await textIn(it.children, left - 1)));
    }
    return clean([...new Set(all.filter(Boolean))].join(" "));
  }

  /**
   * Everything in this element in the order of the window:
   * { control } and { text, …place }.
   */
  async function visit(
    e,
    {
      row = null,
      inPage = false,
      inBox = false,
      isMenu = false,
      depth = 0,
      // The part of the window that it can be seen in.
      clip = window,
    } = {},
  ) {
    if (isOver() || known.has(key(e))) return [];
    known.add(key(e));
    if (depth > 80) {
      stop("deep");
      return [];
    }
    try {
      return await look(e, { row, inPage, inBox, isMenu, depth, clip });
    } catch (error) {
      miss(told(error));
      return [];
    }
  }
  async function look(e, { row, inPage, inBox, isMenu, depth, clip }) {
    const it = await slot(() =>
      isOver() ? null : atspi.info(e, { web: inPage }),
    );
    if (!it) return [];
    k.seen++;
    if (it.gaps) k.missed ??= "gaps";
    const isSecret = it.word === "password box";
    if (
      it.has(state.focused) &&
      (!k.focus || isSecret || (boxes.has(it.word) && !isBoxed(k.focus)))
    )
      k.focus = it;
    if (skipped.has(it.role) && !inPage) return [];
    const isPage = pages.has(it.role);
    // Something that can be seen, but nobody says where.
    if (!it.place && it.has(state.showing) && (isPage || isSecret))
      k.missed ??= "place";
    const isIn = isShown(it.place) && shared(it.place, clip) > 0;
    if (isPage) {
      // Another tab. But a frame in a page that is shown should be shown too.
      if (!it.has(state.showing) && inPage && isIn) k.missed ??= "frame";
      if (!it.has(state.showing) || !isShown(it.place)) return [];
      k.pages.push({
        url: await atspi.address(e),
        empty: it.children.length === 0,
        isIn,
        isBusy: it.has(state.busy),
        ...it.place,
      });
    }
    const web = inPage || isPage;
    // What an app keeps on another tab of its own can't be seen. Firefox says
    // that also about what lies around its page.
    const isHidden = !web && !isMenu && depth > 0 && !it.has(state.showing);
    if (isHidden && (engine !== "gecko" || it.word)) return [];
    const isBar = it.role === role.menuBar;
    const isOpen = isMenu || isBar;
    const item = it.word === "menu item";
    // A picture inside a row or a button only decorates it.
    if (it.role === role.icon && !it.name && !it.children.length) return [];
    if (item && !it.has(state.showing) && !web) return [];
    const out = [];
    let next = row;
    // What is inside a box is its contents, but a page can put a secret there.
    if (inBox && !isSecret) {
      // Nothing of it is told.
    } else if (
      it.word &&
      (isIn || (item && it.has(state.showing) && isShown(it.place)))
    ) {
      const c = await control(it, row, isMenu);
      if (!(item && !c.name)) {
        k.found++;
        out.push({ control: c });
      }
      if (it.word === "row") next = { e, name: c.name };
    } else if (!it.word && isIn) {
      const text = await wordsOf(it);
      if (text) out.push({ text, ...it.place });
      if (web && plain.has(it.role) && (await isClickable(it))) {
        k.found++;
        const c = await control({ ...it, word: "item" }, row, false);
        if (!c.name) c.name = clean(text);
        out.push({ control: c });
      }
    }
    const isBox = inBox || (boxes.has(it.word) && it.role !== role.combo);
    if (isBox && !web) return out;
    const inner = await inside(it);
    const more = await Promise.all(
      inner.map((c) =>
        visit(c, {
          row: next,
          inPage: web,
          inBox: isBox,
          isMenu: isOpen,
          depth: depth + 1,
          clip: isPage ? overlap(it.place, clip) : clip,
        }),
      ),
    );
    return [...out, ...more.flat()];
  }
  const isClickable = async (it) =>
    it.role !== 116 &&
    (await atspi.actions(it.e)).some((name) =>
      /^(?:click|press|jump)$/i.test(name),
    );
  return { k, visit };
}

module.exports = { createWalk, isShown, limiter };
