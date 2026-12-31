// The gate: the only way anything on this computer is changed (ACT-8).
// For each step it reads the facts itself, decides by table.js whether the user
// must be asked, looks again after the answer, and acts once.
const { randomUUID } = require("node:crypto");
const { mayShow } = require("../sign-in");
const { createAsks } = require("./asks");
const { aims, createFacts, receiptFrom } = require("./facts");
const { failure, fault } = require("./faults");
const { createHandles } = require("./handles");
const { checkInput } = require("./inputs");
const { createJudge } = require("./judge");
const { createLasting } = require("./lasting");
const { createMemos } = require("./memos");
const { createOnPages } = require("./on-pages");
const { createOnPeople } = require("./on-people");
const { createOnPrograms } = require("./on-programs");
const { createOnScreen } = require("./on-screen");
const { createOnSystem } = require("./on-system");
const { createQuestionWindow } = require("./question-window");
const { isSpared, strictest } = require("./table");
const { createTouch } = require("./touch");

const rounds = 4;
const mostUndos = 100;
const english = (text, values = {}) =>
  text.replace(/\{([a-z]+)\}/g, (all, key) => values[key] ?? all);

/** The facts that belong into the question, as they stand on the screen (SAF-4). */
function receiptOf(kind, { receipt = [], seen }) {
  if (!seen) return receipt;
  const { window, page, texts, controls } = seen;
  const selected = controls
    .filter((c) => c.state?.selected && c.role !== "tab" && c.name)
    .map((c) => c.name);
  const amounts = kind === "pay" ? receiptFrom(texts) : [];
  return [
    ...receipt,
    ...amounts,
    ...(kind === "pay" && !amounts.length
      ? [{ label: "Amount", value: "I can’t read an amount here." }]
      : []),
    ...(selected.length && kind !== "send"
      ? [{ label: "Selected", value: selected.join(", ") }]
      : []),
    ...(window.modal && texts.length
      ? [{ label: asking, value: wordsOf(seen) }]
      : []),
    // A page draws its own dialogs, so this is what “OK” may answer there.
    ...(!window.modal && seen.around.length
      ? [{ label: "Near it", value: seen.around.join("\n") }]
      : []),
    ...(window.title ? [{ label: "Window", value: window.title }] : []),
    ...(page ? [{ label: "Page", value: page }] : []),
  ];
}
// “Restarting in 41 seconds” would be different at every look.
const countdown =
  /(?<=\b(?:in|after|nach|en|dans|après|em|tra)\s)\d{1,3}(?=\s?(?:s|sec|seconds?|sekunden?|secondes?|segundos?)\b)/gi;
const remaining = /\d{1,3}(?=\s?(?:s|sec|seconds?) (?:left|remaining)\b)/gi;
const wordsOf = ({ texts }) => texts.map((t) => t.text).join("\n");
const still = (text) => text.replace(countdown, "#").replace(remaining, "#");
const asking = "It asks";
/** What was approved. If any of it is different later, it’s another action. */
const printOf = (question, { seen }) =>
  JSON.stringify([
    {
      ...question,
      content:
        seen?.window.modal && question.content === wordsOf(seen)
          ? still(question.content)
          : question.content,
      receipt: question.receipt.map((r) =>
        r.label === asking ? still(r.value) : r,
      ),
    },
    seen?.app.pid,
    seen?.window.modal,
    seen?.control && [
      seen.control.ref,
      seen.control.role,
      seen.control.name,
      seen.control.near,
      seen.link?.url,
    ],
    // Only a dialog counts down. What a page or a message says is compared as it is.
    seen?.window.modal ? seen.around.map(still) : seen?.around,
  ]);

/**
 * createGate({ … }) offers what parts.js lists for "gate". openWindow comes from
 * createQuestionWindow. Without ear nobody can allow anything by voice, without
 * logins the user signs in, and without browser there is only the user's own.
 */
function createGate({
  computer,
  tasks,
  eyes,
  commands,
  personal,
  ear,
  logins,
  browser,
  tr = english,
  openWindow,
}) {
  const asks = createAsks({ computer, openWindow, tr });
  const onComputer = createTouch({ computer, tasks, asks });
  const { halt } = onComputer;
  // PWD-8: also what the gate reads by itself ends in questions and results.
  const mayLeave = async (app, at, texts) =>
    !logins || logins.mayLeave({ app, at, texts });
  const facts = createFacts({ computer, eyes, mayLeave });
  const judge = createJudge({
    computer,
    ...facts,
    isWatching: () => !!logins?.isWatching(),
  });
  const memos = createMemos({ tasks, personal });
  const lasting = createLasting({ personal });
  const handles = createHandles();
  const undos = new Map();
  /** How much the user wants to be asked. If nobody knows, everything is. */
  const wanted = () => {
    try {
      return personal.get("asks");
    } catch {
      return "all";
    }
  };
  const taskOf = (id) => tasks.list().find((t) => t.id === id);
  const pause = (by, taskId, why) =>
    void tasks
      .pause(by, taskId, why)
      .catch((e) => console.error("Pausing failed:", e));

  const onScreen = createOnScreen({ facts, eyes, judge });
  const { letOut } = facts;
  const shared = { computer, handles, judge, eyes, letOut, mayLeave };
  const all = new Map(
    [
      ...onScreen.list,
      ...createOnSystem(shared).list,
      ...createOnPrograms({ commands, halt, logins, personal, pause }).list,
      ...createOnPeople({ ...shared, facts, memos, write: onScreen.write })
        .list,
    ].map((action) => [action.name, action]),
  );

  const pages =
    browser && createOnPages({ browser, eyes, tasks, asks, pause, all, tr });
  /** An action, and whether it works in Isaac's own browser. */
  function actionFor(name, where) {
    if (where === "browser" && !pages)
      throw fault("not_available", "Isaac’s own browser isn’t there yet.");
    const some = where === "browser" ? pages.all : all;
    const action = some.get(name);
    if (!action)
      throw all.has(name)
        ? fault("failed", `“${name}” doesn’t work in Isaac’s own browser.`)
        : fault("failed", `There is no action “${name}”.`);
    return { action, inPages: !!pages?.own.has(action) };
  }

  // It notes from now on which app something was copied in (ACT-9).
  computer.clipboard.info().catch(() => {});
  ear?.on("Final", (final) => {
    asks.heard(final).catch((e) => console.error("An answer failed:", e));
  });

  /** A playbook can name the only apps it may use. */
  function checkApp(task, { seen, opens }) {
    const book = task.playbookId
      ? personal.playbooks().find((p) => p.id === task.playbookId)
      : personal.active();
    const names = seen ? [seen.app.name, seen.app.id] : [opens];
    if (!book?.apps || !(seen || opens)) return;
    const allowed = book.apps.map((a) => a.toLowerCase());
    if (!names.some((n) => allowed.includes(n.toLowerCase())))
      throw fault(
        "refused",
        `The playbook “${book.name}” may not use this app.`,
      );
  }

  /**
   * What to ask, or null. The model’s own `effect` can only add to it. “unclear”,
   * of a recording, is in the kinds already if the judge can’t tell either.
   * plan.sure: this app is known, so what the model says about it doesn't count.
   */
  function questionFor(plan, { step, taskId, me, where }) {
    const found = [
      ...plan.kinds,
      // Models take “record” for writing something down.
      ...(plan.sure ||
      ["none", "unclear"].includes(step.effect) ||
      (step.action === "fill" && step.effect === "record")
        ? []
        : [step.effect]),
    ];
    const kind = strictest(found);
    if (!kind) return null;
    const { seen } = plan;
    const always = lasting.scopeOf(found, plan, me);
    const offers = always ? ["always"] : plan.offers;
    const view = eyes.latest(where);
    const blind = kind === "unclear" && seen?.place && view?.picture;
    return {
      question: {
        taskId,
        kind,
        app: seen?.app.name ?? "Isaac",
        target: plan.target ?? "",
        content: plan.content ?? step.action,
        receipt: receiptOf(kind, plan),
        ...(kind === "password" && plan.voice && { voice: true }),
        ...(offers?.length && { offers }),
        ...(always && { always }),
      },
      more: {
        fromTool: me.fromTool,
        handsFree: wanted() === "never",
        ...(blind && {
          picture: {
            bytes: view.picture,
            x: ((seen.place.x - view.area.x) * view.width) / view.area.w,
            y: ((seen.place.y - view.area.y) * view.height) / view.area.h,
          },
        }),
      },
    };
  }

  /**
   * What makes a step the same one: how it looks from outside, and what the gate
   * says it does. So Send, Enter and send_message are one. What the model says
   * about its own step doesn't count.
   */
  function keysOf({ kinds, content, target, receipt = [], seen }, step) {
    const { control } = seen ?? {};
    // A page that scrolls moves a button, and it stays the same one.
    const place = control?.ref ?? [control?.x, control?.y];
    const does = ["click", "double_click"].includes(step.action)
      ? "press"
      : step.action;
    const look = [
      does,
      control ? [control.name, place] : [content, target, step.input],
      step.text,
      seen?.window.title,
      seen?.page,
      seen?.texts.map((t) => t.text),
    ];
    const kind = strictest(kinds);
    if (!kind || kind === "unclear") return [JSON.stringify(look)];
    const to = receipt.find((r) => r.label === "To")?.value;
    const app = seen?.app.name;
    // Two rows of a list each have their own “Delete”.
    const at = kind !== "send" && control ? place : null;
    const same = kind === "pay" ? [kind, app] : [kind, app, content, to, at];
    return [JSON.stringify(look), JSON.stringify(same)];
  }

  const refused = (message, code) => ({ status: "refused", message, code });

  /**
   * Isaac's own cursor also goes where keys, menus and opened apps act: to the box with
   * the keyboard, else the tab in front, else the window, and to an app's icon in the
   * Dock. What the mouse or a button does, touch.js shows. It only shows, so nothing waits.
   */
  function pointAt({ action }, { seen, opens }) {
    const view = eyes.latest();
    let at = null;
    if (["press_keys", "choose_menu"].includes(action) && seen) {
      const tab = seen.controls.find(
        (c) => c.role === "tab" && c.state?.selected,
      );
      const { x, y, w, h } = seen.focused ?? tab ?? seen.window;
      // A large box is a page to write on, and its middle says nothing.
      at = { x: x + Math.min(w / 2, 300), y: y + Math.min(h / 2, 120) };
    } else if (opens && view) {
      const icon = view.controls.find(
        (c) => c.near === "Dock" && c.name === opens,
      );
      const { area, width, height } = view;
      at = icon && {
        x: area.x + ((icon.x + icon.w / 2) * area.w) / width,
        y: area.y + ((icon.y + icon.h / 2) * area.h) / height,
      };
    }
    if (at) asks.pointsAt({ kind: "move", ...at });
  }

  // The last step on the screen: { taskId, epoch, frameId, opened }. A reply can have
  // several steps for one picture, and an app that the first one opened is where the
  // keys of the next one go. opened: that app's pid.
  let previous = null;
  const opening = new Set(["open_app", "open"]);
  async function remember({ taskId, epoch, frameId, step }) {
    let opened = previousOf({ taskId, epoch, frameId })?.opened ?? null;
    if (opening.has(step.action)) {
      const front = await computer.apps.front().catch(() => null);
      const isNew = front && front.pid !== eyes.latest()?.app.pid;
      opened = isNew ? front.pid : null;
    }
    previous = { taskId, epoch, frameId, opened };
  }
  const previousOf = ({ taskId, epoch, frameId }) =>
    frameId != null &&
    previous?.taskId === taskId &&
    previous.epoch === epoch &&
    previous.frameId === frameId
      ? previous
      : null;

  async function attempt({ taskId, epoch, frameId, where, step, origin }) {
    const began = Date.now();
    const { action, inPages } = actionFor(step.action, where);
    const input = checkInput(action, step.input);
    const { back, forStep } = inPages ? pages : onComputer;
    const { touch, other } = forStep({ taskId, epoch, frameId });
    const me = memos.about(taskId, origin);
    if (!me.task) throw fault("stopped", "");
    // Nobody but Isaac opened what its own browser shows.
    if (!inPages && action.lock !== "none" && !memos.hasStarted(taskId))
      memos.started(taskId, await facts.pageOf(eyes.latest()?.app.pid));

    const last = inPages ? null : previousOf({ taskId, epoch, frameId });
    const opened = aims(step) ? null : last?.opened;
    const follows = !!last;
    const ctx = { step, input, frameId, taskId, me, where, opened, follows };
    let approved = null;
    let lasts;
    for (let round = 0; round < rounds; round++) {
      const plan = await action.plan(ctx);
      checkApp(me.task, plan);
      if (plan.goal) checkApp(me.task, { seen: plan.goal });
      const asked = questionFor(plan, ctx);
      // Nobody has seen that app yet, so it does only what needs no question there.
      if (asked && opened && plan.seen)
        throw fault("not_in_front", "Look again.");
      const keys = plan.again ? [] : keysOf(plan, step);
      const before = memos.before(taskId, keys);
      if (before?.status === "unsure" && before.epoch === epoch)
        return refused(
          "This may already have happened, so I don’t do it again.",
          "twice",
        );
      const { kind, app } = asked?.question ?? {};
      const maybe =
        before?.status === "unsure" || memos.doubted(taskId, kind, app);
      if (asked && (before || maybe))
        asked.question.receipt.push({
          label: "Careful",
          value: maybe
            ? "This, or something like it, may already have happened."
            : "This was done before in this task.",
        });
      const print = asked && printOf(asked.question, plan);
      // “Delete” that is called “Next” now isn't what the user allowed (SAF-8).
      if (approved && !asked)
        throw fault("stale", "Something else is there now. Nothing was done.");
      const isFree =
        asked &&
        (isSpared(kind, wanted(), { ...me, ...plan }) ||
          (!maybe && lasting.isAllowed(asked.question.always)));
      if (asked && !isFree && print !== approved) {
        await other(async () => {}); // a stopped task asks nothing
        if (memos.declined(taskId, epoch, print))
          return refused("You said no.", "said_no");
        const answer = await asks.ask(asked.question, asked.more);
        if (answer.answer !== "yes") {
          if (answer.by !== "nobody") memos.decline(taskId, epoch, print);
          return refused(
            answer.by === "nobody"
              ? "Nobody answered, so I didn’t do it."
              : "You said no.",
            `${answer.by === "nobody" ? "no_answer" : "said_no"}: ${kind}`,
          );
        }
        approved = print;
        lasts = answer.lasts;
        if (lasts === "always" && asked.question.always)
          await lasting
            .save(asked.question.always)
            .catch((e) => console.error("“Always” couldn’t be saved:", e));
        ctx.pid = plan.seen?.app.pid;
        continue; // look again: it may be different by now (SAF-8)
      }
      const end = memos.begin(taskId, keys, epoch, !!asked);
      try {
        if (approved && !inPages && ctx.pid != null)
          await toFront(ctx.pid, touch);
        // Noted before, because also a step that fails may have left words there.
        if (plan.foreign) memos.wrote(taskId, plan.seen);
        if (!inPages) pointAt(step, plan);
        const result = await plan.act({
          touch,
          other,
          lasts,
          began,
          isOver: () => taskOf(taskId)?.epoch !== epoch,
          taskId,
          epoch,
          lasting: !!asked,
        });
        const { status } = result;
        const isOver = ["refused", "failed"].includes(status);
        end(isOver ? null : status === "unsure" ? status : "done");
        after({ plan, asked, taskId, status });
        if (!inPages && status === "done" && action.lock !== "none")
          await remember({ taskId, epoch, frameId, step });
        return finished(result, asked, plan, back, inPages);
      } catch (error) {
        end(null);
        // Someone is being asked something else. Wait for that and look again.
        if (error.code !== "question") throw error;
        await asks.settled();
      }
    }
    return refused("The screen keeps changing, so I didn’t do it.", "changing");
  }

  // The click on the question may have left another app in front.
  async function toFront(pid, touch) {
    const front = await computer.apps.front().catch(() => null);
    if (front?.pid !== pid) await touch("apps.toFront", pid);
  }

  function after({ plan, asked, taskId, status }) {
    if (asked && status === "unsure")
      memos.doubt(taskId, asked.question.kind, asked.question.app);
    if (plan.kinds.includes("send") && status === "done" && plan.seen)
      memos.sent(taskId, plan.seen);
  }

  /** The message Result. Whatever else the computer said stays here. */
  function finished(
    { status, via, data, from, message, undo },
    asked,
    plan,
    back,
    inPages,
  ) {
    const canUndo =
      undo ??
      (asked?.question.kind === "move" && plan.undo
        ? async (again) => {
            await again("apps.toFront", plan.seen.app.pid);
            return again("keys", "primary+z", { app: plan.seen.app.pid });
          }
        : null);
    const undoId = status === "done" && canUndo ? randomUUID() : null;
    if (undoId) {
      const turn = inPages ? inPagesTurn : inTurn;
      undos.set(undoId, { turn, run: () => canUndo(back) });
      if (undos.size > mostUndos) undos.delete(undos.keys().next().value);
    }
    return {
      status,
      ...(via && { via }),
      ...(data && { data }),
      ...(from && { from }),
      message:
        message ?? (status === "done" ? "" : "I can’t tell if it worked."),
      ...(undoId && { undoId }),
    };
  }

  const timed = async (work) => {
    const began = Date.now();
    const result = await work().catch(failure);
    return { ...result, ms: Date.now() - began };
  };

  /** One step at a time, whoever asks. */
  const line = () => {
    let last = Promise.resolve();
    return (work) => {
      const mine = last.then(work, work);
      last = mine.catch(() => {});
      return mine;
    };
  };
  const inTurn = line(); // on the screen
  const inPagesTurn = line(); // the browser works beside it

  return {
    perform: (given) => {
      const work = () =>
        attempt(given).catch((error) => {
          if (error?.code === "held_back")
            pause("login", given.taskId, mayShow);
          throw error;
        });
      return timed(async () => {
        const { action, inPages } = actionFor(given.step.action, given.where);
        if (inPages) return inPagesTurn(work);
        return action.lock === "none" && !action.waits ? work() : inTurn(work);
      });
    },
    undo: (undoId) =>
      timed(() =>
        (undos.get(undoId)?.turn ?? inTurn)(async () => {
          const undo = undos.get(undoId);
          if (!undo)
            throw fault("failed", "This can’t be taken back any more.");
          undos.delete(undoId);
          try {
            return finished(await undo.run(), null, {});
          } catch (error) {
            // Only a question was in the way, so it can be tried again.
            if (error.code === "question") undos.set(undoId, undo);
            throw error;
          }
        }),
      ),
    /** where: "browser" for a task in Isaac's own browser. */
    actions: (where) =>
      [
        ...(where === "browser" && pages ? pages.all : all).values(),
        ...(where !== "browser" && pages ? pages.ways : []),
      ]
        .filter((a) => a.available?.() ?? true)
        .map(
          ({ name, description, input = {}, required, risk, lock, undo }) => ({
            name,
            description,
            version: 1,
            input: {
              type: "object",
              properties: input,
              ...(required && { required }),
            },
            risk,
            lock,
            undo: !!undo,
          }),
        ),
    ask(question, { signal } = {}) {
      const fromTool =
        !!question.taskId && taskOf(question.taskId)?.from !== "you";
      const how = wanted();
      if (isSpared(question.kind, how, { fromTool })) {
        const [askId, at] = [randomUUID(), Date.now()];
        const given = { askId, by: "setting", startedAt: at, endedAt: at };
        return Promise.resolve({ ...given, answer: "yes", lasts: "once" });
      }
      const handsFree = how === "never";
      return asks.ask(question, { signal, fromTool, handsFree });
    },
    answer: asks.answer,
    on: asks.on,
  };
}

module.exports = { createGate, createQuestionWindow };
