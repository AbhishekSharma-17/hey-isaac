// Pressing, filling, selecting and choosing by what an app says about itself,
// without the mouse. An error means that nothing happened. After something was
// sent, the worst answer is “unsure”.
const { isMissing, key, told } = require("./atspi");
const { pause } = require("./input");
const { createMenus } = require("./menus");
const { boxes, clean, pages, role, state } = require("./roles");
const { holds } = require("./screen");
const { fault } = require("./x11");

// GTK 3 answers nobody while a dialog is open that came up through such a request.
// So what may open one gets a real click there.
const opening = new Set(["button", "menu button", "menu item", "link"]);
const done = { status: "done", via: "accessibility" };
// What a click does has another name in every toolkit.
const pressing = [
  ...["click", "press", "jump", "toggle", "activate", "open", "dodefault"],
  ...["check", "uncheck", "switch", "select", "expand", "collapse", "cycle"],
];
const ANYWHERE = 6; // scroll only as far as needed
const slow = 1500; // ms for an app to answer that it has done something

const plain = (text) => text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
const trim = (text) => plain(text).replace(/\n+$/, "");
/** Many boxes add or drop a line break at the end. Nothing else may differ. */
const isSame = (a, b) => a != null && trim(a) === trim(b);

function createAct({
  atspi,
  things,
  reader,
  apps,
  screen,
  input,
  click,
  clipboard,
}) {
  /** Sends one request to the app. */
  async function send(call, e, face, method, types, values) {
    call.mayAct();
    call.sent = true;
    try {
      return await atspi.ask(e, face, method, types, values, slow);
    } catch (error) {
      if (!isMissing(error)) throw told(error);
      call.sent = false;
      throw fault("not_available", "the app does not offer this");
    }
  }
  async function until(call, tries, ms, isSo) {
    for (let n = 0; n < tries; n++) {
      await pause(ms);
      if (await isSo().catch(() => false)) return true;
      if (call.left() < 100) return false;
    }
    return false;
  }
  async function thing(ref) {
    const it = await things.resolve(ref);
    await apps.mayTouch(it.pid);
    return it;
  }
  const isGrey = (it) => !it.has(state.sensitive) && !it.has(state.enabled);
  const grey = () => fault("disabled", "this is greyed out");
  const now = (e) => atspi.info(e, { kids: false });

  async function press(call, ref) {
    const it = await thing(ref);
    if (isGrey(it)) throw grey();
    // “Activate” in a text box is the same as Enter.
    if (boxes.has(it.word) && it.role !== role.combo) {
      await focus(call, it);
      return done;
    }
    if (it.word === "row" && !it.web) return select(call, it);
    if (opening.has(it.word) && (await isGtk(it.e))) {
      await apps.bringForward(it.pid, call);
      return click(call, () => reader.pointOf(it));
    }
    const names = await atspi.actions(it.e);
    const index = pressing
      .map((name) => names.findIndex((n) => n.toLowerCase() === name))
      .find((n) => n >= 0);
    if (index == null)
      throw fault("not_available", "the app does not offer to press this");
    const [isDone] = await send(call, it.e, "Action", "DoAction", "i", [index]);
    if (!isDone) throw fault("failed", "the app answered no");
    return done;
  }
  async function isGtk([name]) {
    const app = [name, "/org/a11y/atspi/accessible/root"];
    const get = (what) => atspi.maybe(atspi.get(app, "Application", what));
    const [toolkit, version] = await Promise.all(
      ["ToolkitName", "Version"].map(get),
    );
    return toolkit === "gtk" && /^[23]\./.test(version);
  }
  /** Chooses a row without opening it. Its own action would open it. */
  async function select(call, it) {
    const isSelected = async () => (await now(it.e)).has(state.selected);
    if (await isSelected()) return done;
    const up = await atspi.parent(it.e);
    if (!up) throw fault("not_available", "this row belongs to no list");
    const [index] = await atspi.ask(it.e, "Accessible", "GetIndexInParent");
    const place = await atspi.maybe(
      atspi.ask(up, "Table", "GetRowAtIndex", "i", [index]),
    );
    if (place && place[0] >= 0) {
      // Only this one, like a click.
      const [rows] = await atspi.ask(up, "Table", "GetSelectedRows");
      for (const row of rows)
        await send(call, up, "Table", "RemoveRowSelection", "i", [row]);
      await send(call, up, "Table", "AddRowSelection", "i", [place[0]]);
    } else {
      await send(call, up, "Selection", "ClearSelection");
      await send(call, up, "Selection", "SelectChild", "i", [index]);
    }
    if (await until(call, 8, 25, isSelected)) return done;
    throw fault("failed", "the row did not become selected");
  }
  const isFocused = async (e) => {
    if ((await now(e)).has(state.focused)) return true;
    const last = atspi.focused(e);
    return !!last && key(last) === key(e);
  };
  async function focus(call, it) {
    if (await isFocused(it.e)) return;
    await send(call, it.e, "Component", "GrabFocus");
    if (await until(call, 10, 20, () => isFocused(it.e))) return;
    throw fault("failed", "the box did not take the cursor");
  }

  // ---- Text

  async function mayFill(it) {
    if (
      it.word === "password box" ||
      (await reader.cursorOf(it.pid)).isPassword
    )
      throw fault("password", "Isaac never types into password boxes this way");
    if (!boxes.has(it.word) || it.role === role.terminal)
      throw fault("not_available", "this is not a text box");
    if (isGrey(it)) throw grey();
  }
  async function setText(call, ref, wanted, { paste } = {}) {
    if (typeof wanted !== "string" || wanted.length > 200_000)
      throw fault("bad_request", "the text is missing or too long");
    const it = await thing(ref);
    await mayFill(it);
    const before = await atspi.text(it.e).catch((error) => {
      throw told(error);
    });
    if (isSame(before, wanted)) return done;
    const isIn = async () => isSame(await atspi.text(it.e), wanted);
    try {
      await send(call, it.e, "EditableText", "SetTextContents", "s", [wanted]);
      if (await until(call, 20, 30, isIn)) return done;
      // Only a box that still holds the same has ignored it.
      if (before == null || (await atspi.text(it.e)) !== before)
        throw fault("failed", "the box holds something else than asked");
      call.sent = false;
    } catch (error) {
      if (error.code !== "not_available") throw error;
    }
    if (!paste)
      throw fault("not_available", "the app ignored it. Try again with paste");
    await apps.bringForward(it.pid, call);
    await focus(call, it);
    // The cursor was just seen in this box, so this selects only what is in it.
    await input.press(call, "ctrl+a", it.pid);
    await pause(40);
    if (!wanted) await input.press(call, "delete", it.pid);
    else
      await clipboard.lend(call, wanted, {
        press: () => input.press(call, "ctrl+v", it.pid),
        landed: isIn,
      });
    if ((await isIn()) || (await until(call, 10, 40, isIn)))
      return { status: "done", via: "input" };
    throw fault("failed", "the text could not be read back");
  }
  async function selectText(call, ref, start, length) {
    if (
      !(Number.isInteger(start) && Number.isInteger(length)) ||
      start < 0 ||
      length < 0
    )
      throw fault("bad_request", "'start' and 'length' can't be below 0");
    const it = await thing(ref);
    if (it.word === "password box")
      throw fault("password", "password boxes are never read");
    const text = await atspi.text(it.e);
    if (text == null)
      throw fault("not_available", "the app does not give out this text");
    if (start + length > text.length)
      throw fault("bad_request", "the text is shorter than that");
    // For most apps an emoji is one character, for Firefox and JavaScript it is two.
    const isTwo = (await atspi.letters(it.e)) === text.length;
    const at = (n) => (isTwo ? n : [...text.slice(0, n)].length);
    const range = [at(start), at(start + length)];
    await focus(call, it);
    const [count] = await atspi.ask(it.e, "Text", "GetNSelections");
    if (count > 0)
      await send(call, it.e, "Text", "SetSelection", "iii", [0, ...range]);
    else await send(call, it.e, "Text", "AddSelection", "ii", range);
    const isSo = async () => {
      const got = await atspi.ask(it.e, "Text", "GetSelection", "i", [0]);
      return got[0] === range[0] && got[1] === range[1];
    };
    if (!length || (await until(call, 6, 25, isSo))) return done;
    throw fault("failed", "the selection could not be read back");
  }
  async function readText(ref, { max = 20_000 } = {}) {
    const it = await things.resolve(ref);
    await apps.mayTouch(it.pid);
    if (it.word === "password box")
      throw fault("password", "password boxes are never read");
    const text =
      (await atspi.text(it.e)) ?? (boxes.has(it.word) ? null : it.name);
    if (text == null)
      throw fault("not_available", "the app does not give out this text");
    const letters = [...text];
    return {
      text: letters.slice(0, max).join(""),
      whole: letters.length <= max,
    };
  }

  // ---- Places

  /** Whether its middle can be seen, also inside every scrolling part around it. */
  async function isVisible(it, at = it.place) {
    if (!at || at.w < 1 || at.h < 1) return false;
    const p = { x: at.x + at.w / 2, y: at.y + at.h / 2 };
    if (!(await screen.monitors()).some((m) => holds(m, p))) return false;
    const window = await reader.windowOf(it.pid).catch(() => null);
    if (window && !holds(window, p)) return false;
    let up = await atspi.parent(it.e);
    for (let n = 0; up && n < 30; n++) {
      const [r] = await atspi.ask(up, "Accessible", "GetRole");
      if (r === role.application) break;
      if ([49, 68].includes(r) || pages.has(r)) {
        const box = await atspi.place(up);
        if (box && !holds(box, p)) return false;
      }
      up = await atspi.parent(up);
    }
    return true;
  }
  async function scrollIntoView(call, ref) {
    const it = await thing(ref);
    if (await isVisible(it)) return { ...done, at: it.place };
    await send(call, it.e, "Component", "ScrollTo", "u", [ANYWHERE]);
    let at = null;
    const isIn = async () => isVisible(it, (at = await atspi.place(it.e)));
    if (await until(call, 12, 40, isIn)) return { ...done, at };
    throw fault("failed", "it is still not in view");
  }
  async function frame(ref) {
    const it = await things.resolve(ref);
    const { x = 0, y = 0, w = 0, h = 0 } = it.place ?? {};
    return { x, y, w, h, visible: await isVisible(it) };
  }

  // ---- Addresses and tabs

  async function addressAt(ref) {
    let { e: at } = await things.resolve(ref);
    for (let n = 0; at && n < 5; n++) {
      const found = await atspi.maybe(
        atspi.ask(at, "Hyperlink", "GetURI", "i", [0]),
      );
      if (found?.[0]) return found[0];
      at = await atspi.parent(at);
    }
    return null;
  }
  async function tabs(pid) {
    const window = await reader.windowOf(pid);
    await apps.mayTouch(window.pid);
    const { root } = await reader.rootOf(window);
    if (!root)
      throw fault("not_found", "the app says nothing about its window");
    const found = [];
    // A page's own tabs are not the browser's, and lists can be endless.
    const skipped = new Set([31, 55, 61, 65, 66, 82, 95, 98]);
    let level = [root.e];
    for (let seen = 0; level.length && seen < 1500;) {
      seen += level.length;
      const all = await Promise.all(level.map((e) => atspi.info(e)));
      for (const it of all)
        if (it.word === "tab")
          found.push({
            ref: things.ref(it, window.pid),
            title: it.name,
            selected: it.has(state.selected),
          });
      level = all
        .filter((it) => it.word !== "tab" && !skipped.has(it.role))
        .flatMap((it) => it.children);
    }
    return found;
  }

  const { menu } = createMenus({
    ...{ atspi, apps, reader, input, click },
    act: { grey, isGrey, isGtk, send, until },
  });
  return {
    addressAt,
    frame,
    menu,
    press,
    readText,
    scrollIntoView,
    selectText,
    setText,
    tabs,
  };
}

module.exports = { createAct, isSame };
