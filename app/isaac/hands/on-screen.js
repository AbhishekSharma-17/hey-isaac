// Steps on the screen: press, fill, keys, menus, mouse. Each looks first and
// answers with a plan: what the gate must ask, and act() for afterwards.
const { aims, isAddressBar, differs, holds, middle } = require("./facts");
const { fault, firstThatWorks, later, unlessHeld } = require("./faults");
const { lineBreak } = require("./judge-keys");
const { parseChord } = require("./keys");
const { lineThrough } = require("./line");

const text = { type: "string", minLength: 1 };

const aim = "Name the target with ref, words, or x and y.";
/** Apps write spaces and line ends in their own way. */
const comparable = (text) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u202f]/g, " ")
    .trim();
const isSameText = (_box, there, wanted) =>
  comparable(there) === comparable(wanted);
const wholeLines = (n) => Math.sign(n) * Math.ceil(Math.abs(n));
const number = (from, to) => ({ type: "number", minimum: from, maximum: to });

/** isSameText(box, there, wanted): does the box hold what was written? */
function createOnScreen({
  facts,
  eyes,
  judge,
  isSameText: isSame = isSameText,
  longest = 30_000, // for one scroll to the end
}) {
  const { dropIn, look, readApp, pageOf, textOf } = facts;

  /**
   * Did anything change that one could see? pid: not in the app in front. Of a step
   * that can be taken back the next look shows it anyway, so that takes half a second.
   */
  async function changed(before, pid, lasting = true) {
    const until = Date.now() + (lasting ? 2500 : 600); // a slow app takes long for each look
    for (let i = 0; i < (lasting ? 6 : 3) && Date.now() < until; i++) {
      await later(i ? 200 : 60);
      const [now, page] = await Promise.all([
        readApp(pid).catch(() => null),
        pageOf(before.app.pid),
      ]);
      if (now && differs(before, { raw: now, page })) return true;
    }
    return false;
  }
  /**
   * Until something new is there and stands still. Models ask for seconds by guess, and
   * often it had come before they asked. So it ends soon if nothing moves. What takes
   * longer, such as a download, they wait for again.
   */
  async function arrival(longest, isOver) {
    const looks = () =>
      readApp().then(
        ({ controls, texts = [], window }) =>
          JSON.stringify([
            window?.title,
            controls.map((c) => [c.name, c.x, c.y, c.state?.value]),
            texts.map((t) => t.text),
          ]),
        () => null,
      );
    const began = Date.now();
    const quiet = longest > 5000 ? 5000 : 1500;
    let was = await looks();
    let changedAt = null; // when something new came first
    let still = 0;
    while (Date.now() < began + longest && !isOver()) {
      await later(Math.min(250, Math.max(0, began + longest - Date.now())));
      const now = await looks();
      still = now === was ? still + 1 : 0;
      if (now !== was) changedAt ??= Date.now();
      was = now;
      // A film or a clock never stands still.
      if (changedAt && (still >= 2 || Date.now() > changedAt + 2500)) return;
      if (!changedAt && Date.now() >= began + quiet) return;
    }
  }
  // “Done” means that something is different now. For a step that can't be taken
  // back, no visible change means that nobody knows.
  async function check(result, seen, lasting, pid) {
    if (result.status === "unsure") return result;
    if (await changed(seen, pid, !!lasting))
      return {
        ...result,
        status: "done",
        // No picture shows that window while another app is in front.
        ...(pid && { message: `The window of ${seen.app.name} changed.` }),
      };
    return lasting
      ? {
          status: "unsure",
          via: result.via,
          message: "I did it, but I can’t see that anything happened.",
        }
      : {
          ...result,
          status: "done",
          message: "Nothing on the screen changed.",
        };
  }

  const where = ({ control, by, place, app }) =>
    control?.ref && by === "element"
      ? { ref: control.ref }
      : { app: app.pid, ...place };

  /** The app's own button first, then the mouse. */
  const pressIt = (seen, touch) =>
    firstThatWorks([
      ...(seen.control?.ref && seen.by === "element"
        ? [() => touch("press", seen.control.ref)]
        : []),
      () => touch("pointer", { kind: "click", ...where(seen) }),
    ]);

  const seeing = ({ step, frameId, pid, opened }) =>
    look({ step, frameId, pid, opened });
  /** The same without a target, for what goes to the app itself. */
  const seeingApp = (ctx) => seeing({ ...ctx, step: {} });
  function needsAim({ step }) {
    if (!aims(step)) throw fault("failed", aim);
  }

  /** Brings a control into view. Eyes gives its ref also when it is out of it. */
  async function scrollTo(ctx) {
    if (!aims(ctx.step)) throw fault("failed", "Say how far: down or right.");
    const ref = await seeing(ctx).then(
      (seen) => seen.control?.ref,
      (error) => {
        if (error.code !== "offscreen") throw error;
        return error.ref;
      },
    );
    if (!ref) throw fault("failed", "Say how far: down or right.");
    return {
      kinds: [],
      again: true,
      act: ({ touch }) => touch("scrollIntoView", ref),
    };
  }

  /** What is there now, or null if it stands still. A clock or a new line is no scrolling. */
  async function moved(before, pid) {
    const all = ({ controls, texts = [] }) =>
      [...controls, ...texts].map((c) => `${c.name ?? c.text} ${c.x} ${c.y}`);
    const old = new Set(all(before));
    for (let i = 0; i < 3; i++) {
      await later(i ? 300 : 80);
      const now = await readApp(pid);
      const same = all(now).filter((c) => old.has(c)).length;
      if (same < 0.8 * Math.max(old.size, all(now).length)) return now;
    }
    return null;
  }
  /** A long chat loads more whenever it is at its end, so only the screen tells when it's over. */
  async function scrollToEnd(ctx) {
    const seen = await seeing(ctx);
    const at = seen.place ?? middle(seen.window);
    const down = ctx.input.to === "top" ? -100 : 100;
    return {
      kinds: [],
      seen,
      act: async ({ touch }) => {
        const step = { kind: "scroll", app: seen.app.pid, ...at, down };
        const until = Date.now() + longest;
        let before = seen.raw;
        let result;
        while (Date.now() < until) {
          for (let i = 0; i < 3; i++) result = await touch("pointer", step);
          if (result.status !== "done") return result;
          const now = await moved(before, seen.app.pid);
          if (!now) return result;
          before = now;
        }
        return { ...result, message: `Not at the ${ctx.input.to} yet.` };
      },
    };
  }

  const pressing = (name, description, how) => ({
    name,
    description: `${description} ${aim}`,
    risk: 1,
    lock: "screen",
    async plan(ctx) {
      needsAim(ctx);
      const seen = await seeing(ctx);
      const asked = await judge.press({
        facts: seen,
        me: ctx.me,
        step: ctx.step,
      });
      return {
        ...asked,
        seen,
        act: async ({ touch, lasting }) => {
          const result = await how(seen, touch);
          // An icon in the Dock stays as it is. The next picture shows what it opened.
          return seen.app.kind === "dock"
            ? result
            : check(result, seen, lasting);
        },
      };
    },
  });
  const pointing = (kind) => (seen, touch) =>
    touch("pointer", { kind, ...where(seen) });

  /** Writes a text into a box and reads it back. */
  async function write({ box, text, app, touch }) {
    const result = await firstThatWorks([
      () => touch("setText", box.ref, text),
      async () => {
        // Typing a line break presses Return, which could send it.
        if (lineBreak.test(text) || text.includes("\t"))
          throw fault("failed", "This box takes no text with several lines.");
        const click = await touch("pointer", { kind: "click", ref: box.ref });
        const now = await readApp(app.pid);
        const focused = now.controls.find((c) => c.state?.focused);
        const isSure = click.status !== "unsure";
        if (focused ? focused.ref !== box.ref : !isSure)
          throw fault("failed", "The cursor isn’t in that box.");
        if (box.filled) await touch("keys", "primary+a", { app: app.pid });
        return touch("type", text, { app: app.pid });
      },
    ]);
    const now = await textOf(box.ref, app.pid).catch(unlessHeld(null));
    // The box of a terminal holds everything that was ever written there.
    const inTerminal = app.kind === "terminal";
    const same =
      now !== null &&
      (inTerminal
        ? comparable(now).endsWith(comparable(text))
        : isSame(box, now, text));
    return same
      ? { status: "done", via: result.via }
      : {
          status:
            now === null || inTerminal || result.status === "unsure"
              ? "unsure"
              : "failed",
          via: result.via,
          message:
            now === null
              ? "I typed it, but I can’t read the box."
              : "The box holds another text now. Look at it.",
        };
  }

  const list = [
    pressing(
      "press",
      "Press a button, link, tab, row or other control.",
      pressIt,
    ),
    pressing("click", "Click with the mouse.", pointing("click")),
    pressing(
      "double_click",
      "Double-click, for example to open a file.",
      pointing("double_click"),
    ),
    pressing(
      "right_click",
      "Open the menu that belongs to something.",
      pointing("right_click"),
    ),
    {
      name: "fill",
      description: `Replace what is in a text box with text. ${aim} Without a target it goes into the box with the cursor.`,
      risk: 1,
      lock: "screen",
      undo: true,
      async plan(ctx) {
        const text = ctx.step.text;
        if (typeof text !== "string")
          throw fault("failed", "The text is missing.");
        const seen = await seeing(ctx);
        const asked = await judge.fill({
          facts: seen,
          me: ctx.me,
          step: ctx.step,
        });
        const box = seen.control ?? seen.focused;
        // The model has not seen which box this is, so nothing may be lost there.
        if (ctx.follows && !aims(ctx.step) && box.filled)
          if (!isAddressBar(box, seen))
            throw fault(
              "failed",
              "There is text in this box. Look at it first.",
            );
        const old = await textOf(box.ref, seen.app.pid).catch(unlessHeld(null));
        return {
          content: `Fill in: ${text}`,
          target: box.name || "the text box",
          ...asked,
          seen,
          act: async ({ touch }) => {
            const result = await write({ box, text, app: seen.app, touch });
            const isTop = isAddressBar(box, seen);
            return {
              ...result,
              ...(old !== null &&
                !isTop &&
                seen.app.kind !== "terminal" &&
                result.status === "done" && {
                  undo: async (back) => {
                    if (!isSame(box, await textOf(box.ref, seen.app.pid), text))
                      throw fault("failed", "The text has changed since then.");
                    return back("setText", box.ref, old);
                  },
                }),
            };
          },
        };
      },
    },
    {
      name: "press_keys",
      description:
        "Press keys in the app in front. text: one chord such as primary+c, tab or enter. primary is Command on a Mac.",
      input: { times: number(1, 20) },
      risk: 1,
      lock: "screen",
      async plan(ctx) {
        const { step, input, me } = ctx;
        const { times = 1 } = input;
        const seen = await seeingApp(ctx);
        const asked = await judge.keys({ facts: seen, me, step });
        const { chord } = parseChord(step.text);
        if (asked.kinds.length && times > 1)
          throw fault("refused", "Isaac presses this only once at a time.");
        return {
          content: `Press ${chord}.`,
          target: seen.app.name,
          ...asked,
          seen,
          act: async ({ touch, lasting }) => {
            const options = { app: seen.app.pid, ...(times > 1 && { times }) };
            return check(await touch("keys", chord, options), seen, lasting);
          },
        };
      },
    },
    {
      name: "choose_menu",
      description: "Choose an item in the app’s menu bar, by its names.",
      input: {
        path: { type: "array", items: { type: "string" }, minItems: 2 },
      },
      required: ["path"],
      risk: 1,
      lock: "screen",
      async plan(ctx) {
        const seen = await seeingApp(ctx);
        const asked = await judge.menu({
          facts: seen,
          me: ctx.me,
          step: ctx.step,
        });
        const { path } = ctx.input;
        return {
          content: path.join(" > "),
          target: seen.app.name,
          ...asked,
          seen,
          act: async ({ touch, lasting }) => {
            try {
              const result = await touch("menu", path, seen.app.pid);
              return await check(result, seen, lasting);
            } catch (error) {
              // An app chose the real titles. So they are something that was
              // read, if Eyes lets a model read them, and never the message.
              if (!error.titles) throw error;
              const { pid } = seen.app;
              const { titles } = await eyes.titles("menu", pid, error.titles);
              return {
                status: "failed",
                message: "There is no such menu item.",
                ...(titles?.length && { data: { text: titles.join("\n") } }),
              };
            }
          },
        };
      },
    },
    {
      name: "scroll",
      description: `Scroll by lines with down or right, less than 0 is up or left. All the way, also in a long chat: to. Without a target it scrolls the window. With a target alone it scrolls there, also if that is out of view. ${aim}`,
      input: {
        down: number(-100, 100),
        right: number(-100, 100),
        to: { ...text, enum: ["top", "bottom"] },
      },
      risk: 0,
      lock: "screen",
      async plan(ctx) {
        if (ctx.input.to) return scrollToEnd(ctx);
        const down = wholeLines(ctx.input.down ?? 0);
        const right = wholeLines(ctx.input.right ?? 0);
        if (!down && !right) return scrollTo(ctx);
        const seen = await seeing(ctx);
        const at = seen.place ?? middle(seen.window);
        return {
          kinds: [],
          seen,
          act: async ({ touch }) => {
            const step = {
              kind: "scroll",
              app: seen.app.pid,
              ...at,
              down,
              right,
            };
            return check(await touch("pointer", step), seen, false);
          },
        };
      },
    },
    {
      name: "drag",
      description:
        "Drag from ref, words or x and y to x2 and y2. Into another app’s window: to_app, its name, instead of x2 and y2.",
      input: { to_app: text },
      risk: 1,
      lock: "screen",
      async plan(ctx) {
        needsAim(ctx);
        const seen = await seeing(ctx);
        const { to_app } = ctx.input;
        const goal = to_app && (await dropIn(to_app, seen.app.pid));
        const end = goal ? goal.place : seen.to;
        if (!end) throw fault("failed", "Say where to: x2 and y2, or to_app.");
        const asked = judge.drag({ facts: seen, end, goal });
        return {
          ...asked,
          seen,
          goal,
          act: async ({ touch, lasting }) => {
            // Only the computer can tell where a row has the name that can be dragged.
            const isRow = seen.control?.role === "row";
            const path = {
              ...(isRow ? where(seen) : { app: seen.app.pid, ...seen.place }),
              x2: end.x,
              y2: end.y,
              ...(goal && { to: goal.app.pid }),
            };
            return check(
              await touch("pointer", { kind: "drag", ...path }),
              goal || seen,
              lasting,
              goal?.app.pid,
            );
          },
        };
      },
    },
    {
      name: "draw",
      description:
        "Draw or paint one line in the app in front, with the button held all the way: points, 2 to 100 of them in the order of drawing, in the units of x and y. The line goes round through them and keeps real corners. End where you began to close a shape. Choose the tool and the colour first. Every new line is a step of its own.",
      risk: 1,
      lock: "screen",
      async plan(ctx) {
        const { points = [] } = ctx.step;
        const view = eyes.latest(ctx.where);
        if (points.length < 2 || !view?.width)
          throw fault("failed", "Give points, at least two.");
        const { area } = view;
        const line = lineThrough(
          points.map(({ x, y }) => ({
            x: area.x + (x * area.w) / view.width,
            y: area.y + (y * area.h) / view.height,
          })),
        );
        const seen = await seeing({ ...ctx, step: { action: "draw" } });
        const { app, controls, window } = seen;
        if (line.length < 2 || !line.every((p) => holds(window, p)))
          throw fault("failed", "Keep the whole line inside the window.");
        // There it would move files or mails. That is asked about under its own name.
        const under = controls.find(
          (c) => ["row", "item"].includes(c.role) && holds(c, line[0]),
        );
        if (under || ["files", "dock", "mail"].includes(app.kind))
          throw fault("refused", "Nothing can be drawn there. Use drag.");
        return {
          kinds: [],
          seen,
          act: ({ touch }) =>
            touch("pointer", {
              kind: "draw",
              app: app.pid,
              path: line.flatMap(({ x, y }) => [x, y]),
            }),
        };
      },
    },
    {
      name: "read_window",
      description: "Read the text of the window, or of one box with ref.",
      risk: 0,
      lock: "none",
      async plan({ step }) {
        return {
          kinds: [],
          act: async () => {
            const read = await eyes.text(step.ref ?? undefined);
            if (read.held === "password") throw fault("held_back", "");
            return read.held
              ? { status: "refused", message: read.message }
              : { status: "done", via: "accessibility", data: read };
          },
        };
      },
    },
    {
      name: "wait",
      description:
        "Only while the picture shows that something is still loading. It ends by itself once that is there. Never after a click just to look: the next picture is a new one anyway.",
      input: { seconds: number(0.1, 30) },
      risk: 0,
      lock: "none",
      plan: async ({ input, where }) => ({
        kinds: [],
        act: async ({ isOver }) => {
          const longest = (input.seconds ?? 1) * 1000;
          await (where === "browser"
            ? later(longest)
            : arrival(longest, isOver));
          return { status: "done" };
        },
      }),
    },
  ];
  return { list, write };
}

module.exports = { createOnScreen };
