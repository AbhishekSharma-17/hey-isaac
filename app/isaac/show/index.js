// Show: the bar, the text box, the card with the answer, and the marks on the
// screen. It shows what the other parts say and passes on what the user did.
// It decides nothing, clicks nothing and never speaks.
const { createAnswers } = require("./answers");
const { createBar } = require("./bar-window");
const { createCards } = require("./card-windows");
const { active, costText } = require("./facts");
const { plain } = require("./format");
const { watchDisplays } = require("./bar-bounds");
const { createListening } = require("./listening");
const { createMarks } = require("./marks");
const { AFTER, barView, cardViews } = require("./views");

const PAINT = 50; // ms. Streams come faster than anyone can read
const REMEMBERED = 200;

// Isaac's own cursor, in ms: how long it stays without a task, how long after the
// last one, and the time a drag and one number of a drawn line take the computer.
const STAYS = 8000;
const LEAVES = 1200;
const THINKS = 600; // so that its label doesn't change between two quick steps
const DRAGGED = 400;
const DRAWN = 3.6;
/** [x, y, x, y, …] -> at most about 150 places. */
function thinned(path) {
  const points = path.flatMap((x, i) => (i % 2 ? [] : [{ x, y: path[i + 1] }]));
  const by = Math.ceil(points.length / 150);
  return points.filter((_, i) => i % by === 0 || i === points.length - 1);
}

/** A timer that never keeps Isaac running. Returns how to stop it. */
function after(ms, run) {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => clearTimeout(timer);
}
/** The same map with one more entry, without its oldest ones. */
const withEntry = (map, key, value) =>
  new Map([...map, [key, value]].slice(-REMEMBERED));

/**
 * createShow({ tasks, ear, eyes, brains, gate, personal, recordings, mayListen }), and for
 * tests the windows, the screen and the clipboard that come from Electron otherwise.
 * mayListen(): false if the system would first ask for the microphone.
 * toQuestion(): gives the keyboard to the gate's open question, if there is one.
 */
function createShow({
  tasks,
  ear,
  eyes,
  brains,
  gate,
  personal,
  recordings,
  screen = require("electron").screen,
  clipboard = require("electron").clipboard,
  windows = require("./windows"),
  now = Date.now,
  mayListen = () => true,
  toQuestion = () => false,
}) {
  const { openWindow, wear } = windows;
  let app = { look: "ready", text: "", mic: { on: false }, waiting: 0 };
  let list = [];
  let ended = null; // { task, at, keeps }: the last one that finished. keeps: REC-8
  let wanted = null; // the task whose steps the user opened
  let shut = null; // and the one whose steps they closed
  let partial = "";
  let heard = false;
  let doubt = null; // { text, choices, choose }
  let isQuiet = false;
  let isHovered = false;
  let costs = new Map(); // task or question -> text
  let about = new Map(); // answer -> { taskId, title }
  let copied = new Map(); // answer -> how often
  let keys = new Map(); // answer -> its window
  let main = 0;
  let troubles = 0;

  const mainKey = () => `card-${main}`;
  const answers = createAnswers({
    changed: refresh,
    gone: (id) => marks.clear(id),
    now,
  });

  // ---- Painting
  let last = -Infinity;
  let waiting = null;
  let expiring = null;
  function refresh() {
    if (waiting) return;
    const wait = last + PAINT - now();
    if (wait > 0) waiting = after(wait, paint);
    else paint();
  }
  function paint() {
    waiting?.();
    // Taken until the end, so that a change made in here can't start another one.
    waiting = () => {};
    last = now();
    expiring?.();
    const left = isHovered || isQuiet ? null : answers.expire();
    for (const { id } of answers.cards())
      if (!keys.has(id)) keys = withEntry(keys, id, mainKey());
    bar.update();
    cards.update(cardViews(state()));
    waiting = null;
    const steps = ended ? ended.at + AFTER - now() : 0;
    const again = [left, steps].filter((ms) => ms > 0);
    expiring = again.length ? after(Math.min(...again), paint) : null;
  }
  const state = () => ({
    app,
    answers,
    partial,
    heard,
    doubt,
    tasks: list,
    ended,
    wanted,
    shut,
    now: now(),
    mainKey: mainKey(),
    copied,
    keyOf: (id) => keys.get(id) ?? mainKey(),
    titleOf: (id) => about.get(id)?.title ?? "",
    costOf,
    keepsOf: (id) => !!ended?.keeps && about.get(id)?.taskId === ended.task.id,
    taskCost: (id) => costs.get(id) ?? "",
  });
  /** The money of a task stands once, on its newest answer. */
  function costOf(id) {
    const taskId = about.get(id)?.taskId;
    const newest = [...about].findLast(([, a]) => a.taskId === taskId);
    return newest?.[0] === id ? (costs.get(id) ?? costs.get(taskId) ?? "") : "";
  }

  // ---- What the user did
  function trouble(text) {
    const id = `trouble-${++troubles}`;
    answers.note(id, text);
    answers.end(id);
  }
  let askId = null; // the question that is open
  const attempt = (work, text) =>
    Promise.resolve()
      .then(work)
      .catch(() => trouble(text));
  const answerIn = (key) =>
    answers.cards().findLast(({ id }) => keys.get(id) === key)?.id;

  /** Opens the page where the user reads the steps. Only Save there keeps them. */
  const keep = () =>
    ended?.keeps &&
    recordings.keep(ended.task.id).then(
      () => {
        if (ended) ended = { ...ended, keeps: false };
        refresh();
      },
      (error) => trouble(error.message),
    );

  const bar = createBar({
    openWindow,
    screen,
    after,
    facts: () => barView(state()),
    act: {
      async typed(final) {
        const what = await tasks.offer(final);
        if (what !== "pass" || !askId) return what;
        const { text: heard, startedAt, endedAt } = final;
        // “yes” is only what the words may mean. The gate reads them itself.
        const given = { askId, answer: "yes", by: "typed", heard };
        await gate.answer({ ...given, startedAt, endedAt });
        return askId ? "pass" : "handled";
      },
      // Something new begins, so what belonged to the last question goes.
      asked() {
        marks.clear();
        answers.closeBar();
        doubt = null;
      },
      stop: () =>
        attempt(() => tasks.stop("button"), "Stop didn’t work. Press Esc."),
      pause: () =>
        attempt(() => tasks.pause("button"), "Pause didn’t work. Press Esc."),
      resume: () => attempt(() => tasks.resume(), "I couldn’t go on."),
      /** The × turns off everything that belongs to the bar. A task goes on. */
      hide() {
        if (app.mic.on) attempt(() => ear.mic(false), micTrouble);
        else attempt(listening.stop, micTrouble);
      },
      mic: (on) => attempt(() => ear.mic(on), micTrouble),
      choose(choice) {
        if (!doubt?.choices.includes(choice)) return;
        const { choose } = doubt;
        doubt = null;
        refresh();
        attempt(() => choose(choice), "That didn’t reach Isaac. Say it again.");
      },
      close: (id) => answers.close(id),
      keep,
      card: () => (askId && toQuestion()) || focusAfter(null),
      steps() {
        wanted = active(list)[0]?.id ?? null;
        shut = null;
        paint();
        cards.focus(mainKey());
      },
      hover(on) {
        isHovered = on;
        if (!on) refresh(); // the time that stood still goes on
      },
      /** true: there is still something to see, so the bar stays. */
      leave() {
        answers.closeBar();
        return app.look !== "ready";
      },
    },
  });

  /** F6 goes from the bar to a question, or through all cards and back. */
  function focusAfter(key) {
    const others = cards.ids().filter((id) => id !== mainKey());
    const order = [mainKey(), ...others];
    order.slice(order.indexOf(key) + 1).some((id) => cards.focus(id)) ||
      bar.call(true);
  }
  /** What must stay free: the marked things and some room for the marks. */
  const around = (marks, by = 40) =>
    marks
      .filter((m) => m.box)
      .map(({ box: { x, y, w, h } }) => ({
        x: x - by,
        y: y - by,
        width: w + 2 * by,
        height: h + 2 * by,
      }));

  const cards = createCards({
    openWindow,
    screen,
    marked: () => marks.list().find((m) => m.box)?.box ?? null,
    marks: () => around(marks.list()),
    avoid: () => [
      ...around(marks.list()),
      { ...screen.getCursorScreenPoint(), width: 1, height: 1 },
      ...[bar.bounds()].filter(Boolean),
    ],
    act: {
      copy(key) {
        const id = answerIn(key);
        if (!id) return;
        const text = plain(answers.get(id).text);
        attempt(async () => {
          await clipboard.writeText(text);
          copied = withEntry(copied, id, (copied.get(id) ?? 0) + 1);
          refresh();
        }, "Copy didn’t work. Select the text and copy it yourself.");
      },
      pin(key) {
        const id = answerIn(key);
        // The pinned one keeps its window, and the next answer gets a new one.
        if (id && answers.pin(id) && key === mainKey()) main++;
        refresh();
      },
      close(key) {
        const id = answerIn(key);
        if (key === mainKey()) {
          wanted = null;
          shut = active(list)[0]?.id ?? ended?.task.id ?? null;
        }
        if (id) answers.close(id);
        refresh();
      },
      next: (key) => answers.close(answerIn(key)),
      keep,
      remove(_, what) {
        const { task, step } = what ?? {};
        const one = list.find((t) => t.id === task && !isOver(t));
        if (!one) return;
        const isOpen = (s) => ["todo", "doing"].includes(s.status);
        const failed = "I couldn’t take that off the list.";
        if (step === undefined)
          return attempt(async () => {
            // Nothing is painted in between, or the open list would close and open
            // again: it goes on with the task that has its turn then.
            waiting?.();
            waiting = () => {};
            try {
              await tasks.stop("button", one.id);
            } finally {
              waiting = null;
            }
            if (one.id === wanted) wanted = active(list)[0]?.id ?? null;
            refresh();
          }, failed);
        if (one.steps.some((s) => s.id === step && isOpen(s)))
          attempt(() => tasks.edit(one.id, { remove: step }), failed);
      },
      bar: focusAfter,
    },
  });

  // ---- The marks: one window per display, made when it is needed
  const layers = new Map(); // display -> window
  const again = () => draw(marks.list());
  // ---- Isaac's own cursor, on the same windows. The person's one stays theirs.
  let cursor = null; // { n, display, kind, line, ms, down, right }
  let pointed = 0;
  let going = null;
  let says = ""; // what Isaac does, beside its cursor. Nothing while it thinks
  let quieter = null;
  /** The cursor is there from the first step to the end of the task. */
  const isBusy = () => list.some((t) => t.state === "running");
  const isOver = (t) => ["done", "failed", "stopped"].includes(t.state);
  function sayBeside() {
    const now = app.look === "working" ? app.text : "";
    if (now === says) return quieter?.();
    quieter?.();
    const change = () => {
      says = now;
      if (cursor) paintLayers(marks.list());
    };
    if (now) change();
    else quieter = after(THINKS, change);
  }
  function hideCursor() {
    going?.();
    going = null;
    if (!cursor) return;
    cursor = null;
    paintLayers(marks.list());
  }
  gate.on("cursor", (step) => {
    const { kind, x, y, x2, y2, path, down = 0, right = 0 } = step;
    if (isQuiet || personal.get("cursor") === "off") return;
    if (![x, y].every(Number.isFinite)) return;
    const at = { x: Math.round(x), y: Math.round(y) };
    cursor = {
      n: ++pointed,
      display: screen.getDisplayNearestPoint(at).id,
      kind,
      line: path
        ? thinned(path)
        : [at, ...(kind === "drag" ? [{ x: x2, y: y2 }] : [])],
      ms: path ? path.length * DRAWN : DRAGGED,
      down,
      right,
    };
    going?.();
    going = isBusy() ? null : after(STAYS, hideCursor);
    paintLayers(marks.list());
  });
  const inside = (box, { x, y }) =>
    box ? { ...box, x: box.x - x, y: box.y - y } : null;
  function draw(marks) {
    paintLayers(marks);
    bar.makeRoom(around(marks, 8));
    if (marks.length) cards.makeRoom();
  }
  function paintLayers(marks) {
    const displays = screen.getAllDisplays();
    for (const { id, bounds } of displays) {
      const here = marks.filter((m) => m.display === id);
      const at = cursor?.display === id ? cursor : null;
      if (!here.length && !at && !layers.has(id)) continue;
      if (!layers.has(id))
        layers.set(id, openWindow("marks", { bounds, moved: again }));
      const win = layers.get(id);
      // Where the window really is counts, not where it was meant to be. If the
      // system moves it, `moved` draws again.
      const real = win.bounds();
      win.show({
        marks: here.map(({ box, to, line, ...mark }) => ({
          id: mark.id,
          tool: mark.tool,
          label: mark.label,
          n: mark.n,
          loose: mark.loose,
          corner: mark.corner ?? null,
          box: inside(box, real),
          to: inside(to, real),
          ...(line && { line: line.map((p) => inside(p, real)) }),
        })),
        cursor: at && {
          ...at,
          colour: personal.get("cursor"),
          says,
          line: at.line.map((p) => inside(p, real)),
        },
      });
      if (here.length || at) win.reveal();
      else win.hide();
    }
  }
  const marks = createMarks({
    eyes,
    displays: () => screen.getAllDisplays(),
    draw,
    say: (id, text) => answers.note(id, text),
    isShown: (id) =>
      [...answers.bar(), ...answers.cards()].some((a) => a.id === id),
    wait: (ms) => new Promise((resolve) => after(ms, resolve)),
    now,
  });

  // ---- What the others say
  /** The user has moved on: a new request, new words, or Isaac's question is answered. */
  const isNews = (next) =>
    next.some((t) => {
      if (t.from === "tool" || t.state !== "running") return false;
      const old = list.find((o) => o.id === t.id);
      return (
        !old ||
        old.newest !== t.newest ||
        (old.state === "waiting" && old.reason === "answer")
      );
    });
  tasks.on("change", (next) => {
    // What was said before has had its time. A pinned answer stays.
    if (isNews(next)) {
      ended = null;
      answers.closeAll();
    }
    const wasOn = (t) => list.some((o) => o.id === t.id && !isOver(o));
    const over = next.findLast((t) => isOver(t) && wasOn(t));
    if (over)
      ended = { task: over, at: now(), keeps: recordings.keeps(over.id) };
    list = next;
    // The last step can still be seen, then the screen is clear again.
    if (cursor && !isBusy()) {
      going?.();
      going = after(LEAVES, hideCursor);
    }
    refresh();
  });
  function choose({ text, choices, own }, listener) {
    doubt = { text, choices, own, choose: listener };
    refresh();
  }
  ear.on("SpeechStarted", () => hear("", true));
  ear.on("Partial", ({ text }) => hear(text, true));
  ear.on("Final", ({ text, source }) => {
    if (source !== "spoken") return;
    // Said again in other words, so nobody needs to sort the first ones.
    if (text !== doubt?.text) doubt = null;
    hear(text);
  });
  ear.on("NoWords", () => hear(""));
  function hear(words, is = false) {
    partial = words;
    heard = is;
    refresh();
  }
  // ---- When Isaac opens (CAL-6)
  const listening = createListening({
    ear,
    mic: () => app.mic,
    mayListen,
    say: trouble,
  });
  const opensTo = (what) => personal.get("whenOpened") === what;
  const micTrouble = "The microphone doesn’t work right now.";
  function open() {
    // The bar has no text box while the screen is shared.
    if (isQuiet && askId && toQuestion()) return;
    bar.call(true);
    if (opensTo("listen") && !isQuiet) attempt(listening.start, micTrouble);
  }
  function openOrClose() {
    if (!bar.hasKeyboard()) return open();
    bar.close();
    attempt(listening.stop, micTrouble);
  }

  ear.on("MicState", (mic) => {
    listening.heard(mic);
    app = { ...app, mic };
    refresh();
  });
  ear.on("Call", ({ action, phase, source }) => {
    if (phase === "up" || !["open", "new_task", "playbook"].includes(action))
      return;
    if (source === "wake") bar.call(opensTo("type"));
    else if (action === "open") openOrClose();
    else bar.call(true);
  });
  brains.on("usage", ({ taskId }) => {
    if (!taskId) return;
    Promise.resolve(brains.cost({ taskId }))
      .then((totals) => {
        costs = withEntry(costs, taskId, costText(totals));
        refresh();
      })
      .catch(() => {}); // no number is better than a wrong one
  });
  // Nothing may lie over what a question is about.
  gate.on("ask", (ask) => {
    marks.clear();
    hideCursor();
    askId = ask.askId;
  });
  gate.on("closed", (id) => {
    if (id === askId) askId = null;
  });

  const dress = () => wear(personal.get("theme"), personal.get("mode"));
  personal.on("change", (key, value) => {
    if (["theme", "mode"].includes(key)) dress();
    if (key === "quiet") quiet(value === true);
    if (key === "cursor") hideCursor();
  });
  dress();

  const isOnlyRoom = watchDisplays(screen, process.platform === "darwin");
  const changedDisplays = (_, display, metrics) => {
    if (isOnlyRoom(display, metrics)) return bar.moved();
    marks.clear();
    hideCursor();
    for (const win of layers.values()) win.close();
    layers.clear();
    bar.moved();
    cards.moved();
  };
  for (const event of [
    "display-added",
    "display-removed",
    "display-metrics-changed",
  ])
    screen.on(event, changedDisplays);

  function quiet(on) {
    isQuiet = on;
    if (on) marks.clear();
    if (on) hideCursor();
    answers.hidden(on);
    bar.quiet(on);
    cards.quiet(on);
    paint();
  }
  if (personal.get("quiet") === true) quiet(true);

  return {
    state(next) {
      const isNew = next.look !== app.look;
      app = next;
      if (isNew && ["thinking", "working"].includes(app.look)) {
        partial = "";
        heard = false;
      }
      sayBeside();
      refresh();
    },
    start(id, taskId) {
      const on = list.find((t) => ["running", "waiting"].includes(t.state));
      const just = ended && now() - ended.at < 2000 ? ended.task : null;
      // Without a task of its own it belongs to the one that runs.
      const task = list.find((t) => t.id === taskId) ?? on ?? just;
      about = withEntry(about, id, {
        taskId: task?.id ?? id,
        title: task?.request ?? "",
      });
      answers.start(id);
    },
    append: (id, text) => answers.append(id, text),
    end: (id) => answers.end(id),
    mark(id, mark, found) {
      if (isQuiet || answers.isClosed(id)) return;
      marks.mark(id, mark, found);
    },
    clear(id) {
      if (id !== undefined) return answers.close(id);
      ended = null;
      answers.closeAll();
      marks.clear();
    },
    open,
    choose,
    quiet: (on) => quiet(on === true),
  };
}

module.exports = { createShow };
