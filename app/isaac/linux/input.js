// Mouse and keys. Whether it still may, the note of what is held and the sending
// happen in one go, so a stop can never come in between.
const { holds } = require("./screen");
const { fault, request } = require("./x11");
const { mods } = require("./keyboard");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PRESS = 2;
const RELEASE = 3;
const BUTTON = 4;
const MOTION = 6;
const kinds = [
  "move",
  "click",
  "double_click",
  "right_click",
  "drag",
  "draw",
  "scroll",
];

/** `onOwn` hears of every key and click just before it is sent. */
async function createInput(
  x,
  { keyboard, screen, apps, cursorOf, follow, letThrough, onOwn },
) {
  const { major } = await x.extension("XTEST");
  const keys = new Set(); // what is held down
  const buttons = new Set();
  let home = null; // where a drag began

  function fake(type, detail, at = { x: 0, y: 0 }) {
    onOwn(type, detail);
    x.send(
      request(
        major,
        2,
        "1 1 x x 4 4 x x x x x x x x -2 -2 x x x x x x x 1",
        ...[type, detail, 0, x.root, at.x, at.y, 0],
      ),
    );
  }
  function down(call, key, counts = true) {
    call.mayAct();
    if (counts) call.sent = true;
    keys.add(key);
    fake(PRESS, key);
  }
  // A stop may have let go of it already.
  const up = (key) => keys.delete(key) && fake(RELEASE, key);
  function move(call, p) {
    call.mayAct();
    fake(MOTION, 0, p);
  }
  function hold(call, button) {
    call.mayAct();
    call.sent = true;
    buttons.add(button);
    fake(BUTTON, button);
  }
  const letGo = (button) => buttons.delete(button) && fake(BUTTON + 1, button);

  /** Lets go of everything that is held, at any moment. */
  function release() {
    if (!x.isOpen()) return;
    // A drag that stops halfway goes back, so nothing is dropped in a wrong place.
    if (home && buttons.size) fake(MOTION, 0, home);
    home = null;
    for (const button of [...buttons]) letGo(button);
    for (const key of [...keys].toReversed()) up(key);
  }
  /** After any way out, also an error or a stop in the middle, nothing stays pressed. */
  async function holding(work) {
    try {
      return await work();
    } finally {
      release();
      await x.done().catch(() => {});
    }
  }
  /** The user's own Shift or Ctrl would turn a letter into something else. */
  async function handsOff(call) {
    while ((await keyboard.modifiers()).held) {
      call.mayAct();
      if (call.left() < 500 || performance.now() - call.began > 2000)
        throw fault("timeout", "a key is being held down");
      await pause(30);
    }
  }

  // ---- Keys

  async function isInFront(pid) {
    const [front, keyed] = await Promise.all([
      screen.front(),
      screen.keyboard(),
    ]);
    if (front?.pid !== pid || keyed !== pid)
      throw fault("not_in_front", "another app is in front");
  }
  /**
   * Keys go to the app in front, so that has to be the right one just before.
   * Gives the element with the cursor, if one says that it has it.
   */
  async function mayType(pid) {
    const { isPassword, e } = await cursorOf(pid);
    if (isPassword == null)
      throw fault("cursor_unknown", "the app does not say where the cursor is");
    if (isPassword) throw fault("password", "a password box is active");
    await isInFront(pid);
    return e;
  }
  async function press(call, chord, pid, times = 1) {
    const wanted = await keyboard.chord(chord);
    await handsOff(call);
    await holding(async () => {
      for (let n = 0; n < times; n++) {
        await mayType(pid);
        for (const key of wanted.mods) {
          down(call, key, false);
          await pause(4);
        }
        await letThrough(wanted, async () => {
          down(call, wanted.key);
          await pause(12);
          up(wanted.key);
          await x.done();
        });
        for (const key of wanted.mods.toReversed()) up(key);
        await x.done();
        if (n + 1 < times) await pause(30);
      }
    });
  }
  async function type(call, text, pid) {
    const all = [...text.replace(/\r\n?/g, "\n")];
    await keyboard.load();
    const shift = keyboard.shift();
    await handsOff(call);
    try {
      await holding(async () => {
        let moved = true; // Tab and Return may move the cursor
        let box = null;
        for (const [n, character] of all.entries()) {
          if (moved && n) await pause(60);
          // Every character gets its key before the app is asked, never after.
          if (n % 8 === 0) await keyboard.prepare(all.slice(n, n + 8).join(""));
          if (moved || !box) {
            const e = await mayType(pid);
            box = e && (await follow(e, pid));
          }
          if (box) {
            const [isHere] = await Promise.all([box.isHere(), isInFront(pid)]);
            if (!isHere) {
              await mayType(pid); // it says so if this is a password box
              throw fault("stale", "the cursor went to another place");
            }
          }
          const at = keyboard.keyFor(character, await keyboard.modifiers());
          if (!at)
            throw fault("not_available", "this keyboard has no room for this");
          if (at.shift) down(call, shift, false);
          down(call, at.key);
          await pause(5);
          up(at.key);
          if (at.shift) up(shift);
          moved = character === "\n" || character === "\t";
          await x.done();
          if (box && !moved) await box.settled();
          else await pause(4);
        }
      });
    } finally {
      keyboard.finish();
    }
  }

  // ---- The mouse

  const onScreen = async (p) =>
    (await screen.monitors()).some((m) => holds(m, p));
  /** A click has to land in the app that it is meant for. */
  async function mayPoint(call, p, pid, moveAway) {
    call.mayAct();
    if (!(await onScreen(p)))
      throw fault("bad_request", "this point is on no screen");
    await moveAway(p);
    const top = await screen.at(p);
    if (!top) throw fault("covered", "no window of that app is there");
    if (top.isOurs) throw fault("covered", "Isaac's own window is there");
    await apps.mayTouch(top.pid);
    if (top.pid !== pid)
      throw fault(
        "covered",
        `another app is in the way: ${(await apps.about(top.pid, top)).name}`,
      );
  }
  /**
   * `find` gives { p, pid }: the point and whose it is. It is asked only once.
   * `moveAway` moves the Pause window out of the way. The mouse goes back to
   * `back` afterwards, usually where it was. false: it stays.
   */
  async function pointer(call, step, { find, moveAway, back }) {
    const {
      kind,
      keys: withKeys = [],
      x2,
      y2,
      to,
      down: lines = 0,
      right = 0,
    } = step;
    if (!kinds.includes(kind))
      throw fault("bad_request", `unknown kind '${kind}'`);
    if (withKeys.some((name) => !Object.hasOwn(mods, name)))
      throw fault("bad_request", "unknown key");
    const isDrag = kind === "drag";
    const line = kind === "draw" ? step.path : null;
    if (line && !(line.length >= 4 && line.every(Number.isFinite)))
      throw fault("bad_request", "'path' must be a list of positions");
    if (isDrag && !(Number.isFinite(x2) && Number.isFinite(y2)))
      throw fault("bad_request", "a drag needs an end");
    if (kind === "scroll" && !lines && !right)
      throw fault("bad_request", "scroll needs 'down' or 'right' in lines");
    const { p, pid } = await find();
    const goal = isDrag && { x: Math.round(x2), y: Math.round(y2) };
    const codes = await Promise.all(
      withKeys.map(
        async (name) => (await keyboard.chord(`${name}+f1`)).mods[0],
      ),
    );
    await handsOff(call);
    await mayPoint(call, p, pid, moveAway);
    if (goal) {
      if (!(await onScreen(goal)))
        throw fault("bad_request", "the end point is on no screen");
      await moveAway(goal, p);
      const under = await screen.at(goal);
      if (under) await apps.mayTouch(under.pid);
      if (to != null && under?.pid !== to)
        throw fault("covered", "another app is in the way at the end");
    }
    const before = back ?? (await keyboard.modifiers());
    try {
      await holding(async () => {
        for (const key of codes) down(call, key, false);
        move(call, p);
        await pause(35);
        // A tooltip or a window may have come up.
        if (kind !== "move") await mayPoint(call, p, pid, moveAway);
        if (isDrag) await drag(call, p, goal);
        else if (line) await draw(call, line);
        else if (kind === "scroll") await scroll(call, lines, right);
        else if (kind !== "move") {
          const button = kind === "right_click" ? 3 : 1;
          for (let n = kind === "double_click" ? 2 : 1; n > 0; n--) {
            hold(call, button);
            await pause(25);
            letGo(button);
            await pause(40);
          }
        }
      });
    } finally {
      // After a stop the mouse is the user's.
      const goesBack = kind !== "move" && back !== false;
      if (goesBack && !call.isStopped() && x.isOpen()) {
        await pause(30);
        if (!call.isStopped()) fake(MOTION, 0, before);
      }
    }
    return { status: "done", via: "input", x: p.x, y: p.y };
  }
  /** Not as a drag: when it is stopped, it ends where it is. */
  async function draw(call, line) {
    hold(call, 1);
    await pause(40);
    for (let n = 2; n < line.length; n += 2) {
      move(call, { x: Math.round(line[n]), y: Math.round(line[n + 1]) });
      await pause(6);
    }
    await pause(40);
    letGo(1);
  }
  async function drag(call, p, goal) {
    home = p;
    hold(call, 1);
    await pause(80);
    for (let n = 1; n <= 24; n++) {
      move(call, {
        x: Math.round(p.x + ((goal.x - p.x) * n) / 24),
        y: Math.round(p.y + ((goal.y - p.y) * n) / 24),
      });
      await pause(12);
    }
    await pause(80);
    call.mayAct();
    home = null;
    letGo(1);
  }
  async function scroll(call, lines, right) {
    // One turn of the wheel is about three lines.
    const turns = (count, back, on) =>
      Array(Math.min(70, Math.ceil(Math.abs(count) / 3))).fill(
        count < 0 ? back : on,
      );
    for (const button of [...turns(lines, 4, 5), ...turns(right, 6, 7)]) {
      hold(call, button);
      letGo(button);
      await pause(16);
    }
  }

  return {
    mouse: () => keyboard.modifiers(), // { x, y }
    pointer,
    press,
    release,
    type,
  };
}

module.exports = { createInput, pause };
