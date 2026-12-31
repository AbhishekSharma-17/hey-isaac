// Clicks, keys and text for one tab. They are the page's own input events and
// never the real mouse or keyboard, so the user goes on working meanwhile.
const { randomUUID } = require("node:crypto");
const areas = require("../eyes/areas");
const { parseChord } = require("../hands/keys");
const { overlap } = require("./page");
const { draw } = require("./picture");

const LINE = 40; // points that one line scrolls
const shift = 8; // Chromium's number for it
const all = process.platform === "darwin" ? 4 : 2; // for Cmd or Ctrl

// name -> [its name in a page, its number, what it writes]
const keys = {
  return: ["Enter", 13, "\r"],
  keypadenter: ["Enter", 13, "\r"],
  tab: ["Tab", 9],
  escape: ["Escape", 27],
  delete: ["Backspace", 8],
  forwarddelete: ["Delete", 46],
  space: [" ", 32, " "],
  left: ["ArrowLeft", 37],
  up: ["ArrowUp", 38],
  right: ["ArrowRight", 39],
  down: ["ArrowDown", 40],
  home: ["Home", 36],
  end: ["End", 35],
  pageup: ["PageUp", 33],
  pagedown: ["PageDown", 34],
};

/** For people: it didn't happen, and why. */
const no = (message) => Object.assign(Error(message), { code: "not_done" });
/** Pause or Stop came, or the user is speaking. */
const stopped = (message = "Nothing was done.") =>
  Object.assign(Error(message), { code: "refused" });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// These two run apart from the page's scripts, in a world of their own. The ears
// tell at once, so that it is known even if the event ends the page.
const ears = (types, id) => `
  for (const type of ${JSON.stringify(types)})
    addEventListener(type, (e) => { if (e.isTrusted) isaacHeard("${id}"); },
      { capture: true, passive: true, once: true });`;
const pick = `function (value) {
  if (this.tagName !== "SELECT") {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(this, value);
  } else {
    const plain = (t) => t.replace(/\\s+/g, " ").trim().toLowerCase();
    const fits = [...this.options].filter((o) => !o.disabled && plain(o.label) === plain(value));
    if (fits.length !== 1) return false;
    this.value = fits[0].value;
    fits[0].selected = true;
  }
  this.dispatchEvent(new Event("input", { bubbles: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}`;

/**
 * may(): is this step still wanted? It is asked right before every single event,
 * but never before letting go of a button or a key.
 */
function createInput(tab, may) {
  let begun = false;
  function allow() {
    if (!may())
      throw stopped(begun ? "Part of it was already done." : undefined);
  }
  /** An event that closes the page or leads to another one gets no answer. */
  const tell = (method, event) =>
    tab.send(method, event).catch((error) => {
      if (error.code === "timeout") throw error;
    });
  const mouse = (type, at, more = {}) =>
    tell("Input.dispatchMouseEvent", { type, ...at, ...more });

  const worldIn = ({ frame, frameId }) =>
    tab
      .send("Page.createIsolatedWorld", { frameId, worldName: "isaac" }, frame)
      .then((world) => world.executionContextId);
  /** Listens in these documents. The function it gives says if one got the event. */
  async function listen(frames, types) {
    const id = randomUUID();
    const ear = async (at) => {
      const { frame } = at;
      // Only a world that is there already gets it.
      const contextId = await worldIn(at);
      await tab.send(
        "Runtime.addBinding",
        { name: "isaacHeard", executionContextName: "isaac" },
        frame,
      );
      const expression = ears(types, id);
      await tab.send("Runtime.evaluate", { expression, contextId }, frame);
    };
    await Promise.all(frames.map(ear)).catch(() => {
      throw no("It has changed, so nothing was done. Look again.");
    });
    return async () => {
      for (let i = 0; i < 25; i++) {
        if (tab.heard.delete(id)) return true;
        await wait(10);
      }
      return false;
    };
  }

  /** The middle of what can be seen of it. */
  function middleOf(control, area) {
    const seen = overlap(control, area);
    if (!seen) throw no("It has to be scrolled into view first, with scroll.");
    return areas.middle(seen);
  }
  /** Moves the pointer there. Only these documents may get it. */
  async function moveTo({ x, y }, frames) {
    const at = { x: Math.round(x), y: Math.round(y) };
    for (let left = 3; left; left--) {
      const heard = await listen(frames, ["pointermove", "mousemove"]);
      await draw(tab.contents);
      allow();
      tab.expect([{ type: "mouseMove", ...at }]);
      await mouse("mouseMoved", at);
      if (await heard()) return;
    }
    throw no(
      "The page doesn’t notice the mouse there, so nothing was pressed.",
    );
  }
  /** Presses where the pointer is. */
  async function press({ x, y }, frames) {
    const at = { x: Math.round(x), y: Math.round(y) };
    const heard = await listen(frames, ["pointerdown", "mousedown"]);
    const button = { button: "left", clickCount: 1 };
    allow();
    tab.expect(["mouseDown", "mouseUp"].map((type) => ({ type, ...at })));
    tab.acts();
    // Both at once: a page that is busy must not get the second after Stop.
    await Promise.all(
      ["mousePressed", "mouseReleased"].map((type) => mouse(type, at, button)),
    );
    tab.acts();
    if (await heard()) return {};
    const message = "I clicked, but I can’t tell if the page noticed.";
    return { status: "unsure", message };
  }

  async function pressKey([key, code, text], modifiers = 0, commands) {
    const event = {
      key,
      code: key === " " ? "Space" : key,
      windowsVirtualKeyCode: code,
      modifiers,
    };
    allow();
    begun = true;
    tab.acts();
    await Promise.all([
      tell("Input.dispatchKeyEvent", {
        type: text ? "keyDown" : "rawKeyDown",
        ...event,
        ...(text && { text }),
        ...(commands && { commands }),
      }),
      tell("Input.dispatchKeyEvent", { type: "keyUp", ...event }),
    ]);
  }
  const selectAll = () => pressKey(["a", 65], all, ["selectAll"]);
  function type(text) {
    allow();
    begun = true;
    return tab.send("Input.insertText", { text });
  }

  async function chord(text, times = 1) {
    const { mods, key } = parseChord(text) ?? {};
    const held = (mods ?? []).join("+");
    const isAll = key === "a" && ["cmd", "ctrl"].includes(held);
    const isPlain = held === "" || held === "shift";
    if (!isAll && !(isPlain && (keys[key] || key?.length === 1)))
      throw no(
        "Isaac’s own browser knows only single keys, Shift and “select all”.",
      );
    for (let i = 0; i < times; i++)
      if (isAll) await selectAll();
      else if (keys[key]) await pressKey(keys[key], held ? shift : 0);
      else await type(held ? key.toUpperCase() : key);
  }

  async function scroll({ x, y, down = 0, right = 0 }, frames) {
    const at = { x: Math.round(x), y: Math.round(y) };
    const heard = await listen(frames, ["wheel"]);
    await draw(tab.contents);
    allow();
    await mouse("mouseWheel", at, {
      deltaX: right * LINE,
      deltaY: down * LINE,
    });
    if (await heard()) return {};
    const message = "I can’t tell if the page has scrolled.";
    return { status: "unsure", message };
  }

  /** where: what page.js knows about the box: { frame, frameId, node, how }. */
  async function pickValue({ frame, frameId, node }, value) {
    const executionContextId = await worldIn({ frame, frameId });
    const { object } = await tab.send(
      "DOM.resolveNode",
      { backendNodeId: node.id, executionContextId },
      frame,
    );
    allow();
    const { result } = await tab.send(
      "Runtime.callFunctionOn",
      {
        objectId: object.objectId,
        functionDeclaration: pick,
        arguments: [{ value }],
        returnByValue: true,
      },
      frame,
    );
    if (result?.value !== true)
      throw no("There is no such choice, or more than one.");
  }
  function focus({ frame, node }) {
    allow();
    return tab.send("DOM.focus", { backendNodeId: node.id }, frame);
  }
  /** Puts text in place of what is in the box that has the cursor. */
  async function replace(text) {
    await selectAll();
    if (text) await type(text);
    else await pressKey(keys.delete);
  }
  const reveal = async ({ frame, node }) => {
    const { id: backendNodeId } = node;
    allow();
    await tab.send("DOM.scrollIntoViewIfNeeded", { backendNodeId }, frame);
  };

  return {
    chord,
    focus,
    middleOf,
    moveTo,
    pickValue,
    press,
    replace,
    reveal,
    scroll,
  };
}

module.exports = { createInput, no, stopped };
