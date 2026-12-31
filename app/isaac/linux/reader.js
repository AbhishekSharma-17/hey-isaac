// Reading a window: its controls with name, state and place. Never what is in a
// text box, only whether it is filled. What an app keeps to itself is told as
// unknown, because the parts above decide by it whether a picture is safe.
const { key, told } = require("./atspi");
const { isYoung } = require("./family");
const { pause } = require("./input");
const { clean, pages, role, state, windows, words } = require("./roles");
const { overlap, shared } = require("./screen");
const { createWalk, isShown } = require("./walk");
const { fault } = require("./x11");

const patient = 1500; // ms for the first answer of an app that opens something
const asking = new Set([2, 19]); // an alert, and a window that picks a file

const brief = { web: true, kids: false };

function createReader({ screen, apps, atspi, things }) {
  /** The X window in front, or the one of this app. */
  async function windowOf(pid) {
    const front = await screen.front();
    if (front && (pid == null ? !front.isOurs : front.pid === pid))
      return front;
    const all = await screen.windows();
    if (pid == null) {
      // After typing to Isaac, the keyboard takes a moment to get back to the app.
      const behind = all.find((w) => !w.isOurs && w.layer === 0 && !w.clear);
      if (front && behind) return behind;
      throw fault("not_found", "no app is in front");
    }
    const own = all.filter((w) => w.pid === pid && w.layer >= 0);
    const window = own.find((w) => w.layer === 0) ?? own[0];
    if (!window) throw fault("not_found", "the app has no open window");
    return window;
  }
  /** What the app says about this X window, or null if it says nothing. */
  async function rootOf(window) {
    const all = await atspi.appsOf(window.pid);
    const tops = (
      await Promise.all(all.map((a) => atspi.children(a, patient)))
    ).flat();
    const about = await Promise.all(
      tops.map((e) => atspi.info(e, { kids: false }).catch(() => null)),
    );
    const candidates = about.filter((it) => it && windows.has(it.role));
    const isSilent = about.includes(null); // one of them didn't answer
    const fits = (it) =>
      it.name === clean(window.title) &&
      isShown(it.place) &&
      shared(it.place, window) > 0;
    const named = candidates.filter(fits);
    const fitting = named.length ? named : candidates;
    const active = fitting.filter((it) => it.has(state.active));
    const shown = fitting.filter((it) => it.has(state.showing));
    const root = [named, active, shown].find((l) => l.length === 1)?.[0];
    const isSure = !!named.length || (candidates.length === 1 && !isSilent);
    return { apps: all, root: root ?? null, isSure, tops: candidates };
  }

  /** The same. An app that has just started may take a moment to say something. */
  async function firstOf(window) {
    const end = performance.now() + 1200;
    for (;;) {
      const said = await rootOf(window);
      if (said.root || performance.now() > end || !isYoung(window.pid))
        return said;
      await pause(80);
    }
  }

  /**
   * Whether a password box has the cursor. true, false, or null if nobody knows.
   * `focus`: the element that says it has the cursor, if one was seen.
   * `isWhole`: everything was read, so “nothing has the cursor” counts.
   */
  async function passwordIn(app, { focus, isWhole }) {
    // The page around a box can say the same, and the box was not reached.
    if (focus && (isWhole || focus.word)) return focus.word === "password box";
    const last = atspi.focused(app);
    if (last) {
      const it = await atspi.info(last, brief).catch(() => null);
      if (it?.word === "password box") return true;
      if (it?.has(state.focused)) return false;
    }
    return isWhole ? false : null;
  }

  function dropWrappers(list) {
    const at = ({ place: p }) => `${p?.x},${p?.y},${p?.w},${p?.h}`;
    const real = new Set(
      list.filter((c) => c.web && !["item", "row"].includes(c.word)).map(at),
    );
    return list.filter((c) => !(c.web && c.word === "item" && real.has(at(c))));
  }
  /** The closest words left of or above a control without a name, or with a shared one. */
  function nameByNeighbours(list, texts) {
    const count = new Map();
    for (const c of list)
      count.set(c.word + c.name, (count.get(c.word + c.name) ?? 0) + 1);
    for (const c of list) {
      if ((c.name && count.get(c.word + c.name) === 1) || c.word === "row")
        continue;
      const p = c.place;
      let best = 260;
      for (const t of texts) {
        if (t.text === c.name) continue;
        const [left, up] = [p.x - t.x - t.w, p.y - t.y - t.h];
        const middle = t.y + t.h / 2;
        const isBeside =
          middle > p.y - 6 && middle < p.y + p.h + 6 && left > -4;
        const isAbove = !c.row && t.x < p.x + p.w && t.x + t.w > p.x && up > -4;
        const far = isBeside
          ? Math.max(0, left)
          : isAbove
            ? Math.max(0, up) + 8
            : Infinity;
        if (far < best) [best, c.near] = [far, clean(t.text, 60)];
      }
    }
  }

  function outcome(c, ref, covered) {
    const { has, word, value, place: p } = c;
    const now = {
      ...(!(has(state.sensitive) || has(state.enabled)) && { disabled: true }),
      ...(has(state.focused) && { focused: true }),
      ...(has(state.selected) && { selected: true }),
      ...(has(state.expandable) && { open: has(state.expanded) }),
      ...(value != null && { value }),
    };
    return {
      ref,
      role: word,
      name: c.name,
      ...p,
      ...(c.filled != null && { filled: c.filled }),
      ...(c.near && { near: c.near }),
      ...(covered != null && { covered }),
      ...(has(state.default) && { default: true }),
      ...(c.role === role.terminal && { terminal: true }),
      ...(Object.keys(now).length && { state: now }),
    };
  }

  /** Whether the app itself says where its window is, and the same as the screen does. */
  async function isInPlace(root, window) {
    if (!isShown(root.place)) return false;
    const inner = await screen.place(window.id);
    const near = (a, b, by) =>
      Math.abs(a.x - b.x) <= by &&
      Math.abs(a.y - b.y) <= by &&
      Math.abs(a.w - b.w) <= by &&
      Math.abs(a.h - b.h) <= by;
    return [inner, window, window.full].some(
      (p) => p && near(root.place, p, 3),
    );
  }

  async function read(
    pid,
    { max = 150, budgetMs = 250, texts = false, covered } = {},
    call,
  ) {
    const began = performance.now();
    const window = await windowOf(pid);
    await apps.mayTouch(window.pid);
    const [app, engine] = await Promise.all([
      apps.about(window.pid, window),
      apps.engine(window.pid),
    ]);
    const said = await firstOf(window).catch((error) => {
      throw told(error);
    });
    const { id, title, x, y, w, h } = window;
    const about = { id, title: clean(title, 200), x, y, w, h };
    if (!said.root) {
      // A browser that says nothing may show anything, so it isn't “no page”.
      // Neither is an app that talks, but not about this window, or one in a
      // sandbox, from which it may not reach us.
      const isKnown = engine || said.apps.length;
      if (!isKnown && !(await apps.isSandboxed(window.pid)))
        throw fault("not_found", "the app says nothing about its window");
      return {
        app: { ...app, pid: window.pid },
        window: { ...about, modal: null },
        controls: [],
        complete: false,
        why: "silent",
        elements: 0,
        ms: Math.round(performance.now() - began),
        waited: false,
        web: engine ? "empty" : null,
        webAreas: [],
        passwordActive: null,
        ...(texts && { texts: [] }),
      };
    }
    const { root, tops } = said;
    const end = Math.min(
      performance.now() + budgetMs,
      performance.now() + call.left() - 300,
    );
    const { k, visit } = createWalk({ atspi, window, end, max, engine });
    // An open menu is a window of its own.
    const menus = tops.filter(
      (t) => t.role === 69 && t.has(state.showing) && key(t.e) !== key(root.e),
    );
    const parts = await Promise.all([
      ...menus.map((m) => visit(m.e, { isMenu: true })),
      visit(root.e),
    ]);
    const all = parts.flat();
    if (!(await isInPlace(root, window))) k.missed ??= "place";
    if (!said.isSure) k.missed ??= "window";
    if (k.pages.some((p) => p.isBusy || !p.url)) k.missed ??= "loading";
    if (k.seen <= 1 && k.slow)
      throw fault("timeout", "the app stopped answering");
    const lines = all.filter((one) => one.text);
    const list = dropWrappers(all.flatMap((one) => one.control ?? []));
    nameByNeighbours(list, lines);
    const isWhole = k.full && !k.missed;
    const shows = k.pages.filter((p) => p.isIn);
    const web = shows.some((p) => p.empty)
      ? "empty"
      : k.pages.length
        ? "read"
        : engine
          ? "empty"
          : null;
    const isActive = (await screen.keyboard()) === window.pid;
    const active = await passwordIn(root.e, {
      focus: k.focus,
      // A page can hide the box that has the cursor. Then none has it.
      isWhole: isWhole && !(engine && isActive),
    });
    const refs = list.map((c) => things.ref(c, window.pid, c.row));
    const answers = covered
      ? await coveredOf(list, refs, covered, { window, root, engine })
      : {};
    return {
      app: { ...app, pid: window.pid },
      window: {
        ...about,
        modal: root.has(state.modal) || asking.has(root.role),
      },
      controls: list.map((c, i) => outcome(c, refs[i], answers[refs[i]])),
      complete: isWhole,
      ...(!isWhole && { why: k.why ?? k.missed }),
      elements: k.seen,
      ms: Math.round(performance.now() - began),
      waited: false,
      web,
      webAreas: k.pages.map(({ url, empty, x, y, w, h }) => ({
        url,
        empty,
        x,
        y,
        w,
        h,
      })),
      passwordActive: active === false && web === "empty" ? null : active,
      ...(texts && { texts: lines }),
    };
  }

  /** For a few controls: true or false, and nothing if nobody knows. */
  async function coveredOf(list, refs, wanted, about) {
    const answers = {};
    await Promise.all(
      wanted.slice(0, 20).map(async (ref) => {
        const it = list[refs.indexOf(ref)];
        if (!it) return;
        const answer = await isCovered(it, middleOf(it.place, about.window), {
          ...about,
        }).catch(() => null);
        if (answer != null) answers[ref] = answer;
      }),
    );
    return answers;
  }
  /** Whether something else of the same app lies over it at this point. null: unknown. */
  async function isCovered(it, point, { window, root, engine }) {
    const top = await screen.at(point);
    if (top?.pid === window.pid && top.id !== window.id) return true;
    const within = async (inner, outer, steps) => {
      let at = inner;
      for (let i = 0; at && i < steps; i++) {
        if (key(at) === key(outer)) return true;
        at = await atspi.parent(at).catch(() => null);
      }
      return false;
    };
    const hit = async () => {
      let at = root.e;
      for (let i = 0; i < 40; i++) {
        const reply = await atspi.maybe(
          atspi.ask(at, "Component", "GetAccessibleAtPoint", "iiu", [
            point.x,
            point.y,
            0,
          ]),
        );
        const next = reply?.[0];
        if (!next || next[1].endsWith("/null") || key(next) === key(at)) break;
        at = next;
        if (key(at) === key(it.e)) break;
      }
      return at;
    };
    // A browser's first answer can be a guess. The exact one follows shortly.
    let found = await hit();
    if (engine) {
      await new Promise((go) => setTimeout(go, 40));
      found = await hit();
    }
    if (await within(found, it.e, 40)) return false;
    // Other toolkits also name what is hidden, so there only a “no” is sure.
    if (!it.web || (await within(it.e, found, 40))) return null;
    return true;
  }

  /**
   * Where the cursor of this app is: { isPassword, e }. isPassword is null if
   * nobody can say, also for an app that says nothing at all. `e` is the element
   * that has it, if one says so.
   */
  async function cursorOf(pid) {
    const window = await windowOf(pid);
    const { root, isSure } = await rootOf(window).catch((error) => {
      throw told(error);
    });
    if (!root) return { isPassword: null, e: null };
    const last = atspi.focused(root.e);
    const it = last && (await atspi.info(last, brief).catch(() => null));
    if (it?.has(state.focused))
      return { isPassword: it.word === "password box", e: it.e };
    const engine = await apps.engine(pid);
    const end = performance.now() + 1500;
    const { k, visit } = createWalk({ atspi, window, end, max: 5000, engine });
    await visit(root.e);
    if (k.slow)
      throw fault("timeout", "the app did not say where the cursor is");
    const isPassword = await passwordIn(root.e, {
      focus: k.focus,
      isWhole: isSure && k.full && !k.missed && !engine,
    });
    return {
      isPassword,
      e: isPassword === false ? (k.focus?.e ?? null) : null,
    };
  }

  /** { p, pid }: the middle of a control, if the control is really what is there. */
  async function pointOf(it) {
    await apps.mayTouch(it.pid);
    if (!isShown(it.place))
      throw fault("not_available", "this has no place on the screen");
    const window = await windowOf(it.pid);
    const { root } = await rootOf(window);
    const engine = await apps.engine(it.pid);
    // An open menu lies outside of its window.
    const isIn = shared(it.place, window) > 0;
    const p = middleOf(it.place, isIn ? window : it.place);
    if (root && (await isCovered(it, p, { window, root, engine })))
      throw fault("covered", "something else in the same app is on top of it");
    return { p, pid: it.pid };
  }
  /** { url, app } of the page in the window in front, or null. */
  async function pageOf(pid) {
    const window = await windowOf(pid);
    await apps.mayTouch(window.pid);
    const { root, apps: said } = await rootOf(window);
    const engine = await apps.engine(window.pid);
    const unknown = () =>
      fault("timeout", "the app does not say which page it shows");
    if (!root && (engine || said.length)) throw unknown();
    if (!root) return null;
    let level = [root.e];
    for (let seen = 0; level.length && seen < 1500;) {
      seen += level.length;
      const all = await Promise.all(level.map((e) => atspi.info(e)));
      const page = all.find(
        (it) => pages.has(it.role) && it.has(state.showing),
      );
      if (page) {
        const url = await atspi.address(page.e);
        if (!url) throw unknown();
        return { url, app: await apps.about(window.pid, window) };
      }
      level = all
        .filter((it) => !engine || it.has(state.showing) || it.role === 0)
        .flatMap((it) => it.children);
    }
    if (level.length) throw unknown(); // too much to look at all of it
    return null;
  }

  return { cursorOf, isCovered, pageOf, pointOf, read, rootOf, windowOf };
}

/** The middle of what can be seen of it. */
function middleOf(place, window) {
  const { x, y, w, h } = overlap(place, window);
  if (w < 1 || h < 1)
    throw fault("not_available", "this has no place on the screen");
  return { x: Math.round(x + w / 2), y: Math.round(y + h / 2) };
}

module.exports = { createReader, middleOf };
