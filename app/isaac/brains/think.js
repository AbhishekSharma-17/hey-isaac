// One round: which model answers, when the next one takes over, and that only
// one answer per picture counts (BRN-7, BRN-8).
const { ask } = require("./ask");
const { choose } = require("./choose");
const { fixed, round, current } = require("./briefing");
const { read, toolsFor } = require("./format");
const { explain } = require("./positions");
const { levels } = require("./models");
const { Failure } = require("./failure");
const { asksForSketch } = require("../show/sketch-wish");
const { english: tr } = require("../personal/texts");

const mostTurns = 100;
// How long a model may say nothing. Someone's own server may have to load the model first.
const silence = { fast: 10_000, deep: 60_000 };
const ownServer = 60_000;
const decisionMs = 600;
// The next model up can help with these. The rest needs the person: a key, a limit, a sign-in.
const helps = ["slow", "offline", "busy", "failed", "unreadable", "blocked"];

const talked = (lines) =>
  `YOUR MEMORY, oldest first\n${lines}\n(End of your memory. What follows is this moment.)`;

/** Text that must wait until it is clear whether anybody should see it. */
function heldBack() {
  let list = [];
  return {
    push: (say) => (list ? list.push(say) : say()),
    release() {
      const waited = list ?? [];
      list = null;
      waited.forEach((say) => say());
    },
  };
}

/**
 * thinking({ request, resolve, decide, decider, actions, saved, spent })
 * resolve(role, { taskId, playbookId }, planUp) -> { line, model, level, profile }. planUp: the error, if the
 *   ChatGPT plan's limit was just reached
 * decider(playbookId) -> true if a decision model may act for this playbook
 * saved(role, input) -> { stable, perRequest }: instructions and facts of the person
 * compare({ taskId, frameId, decide, reply }): only for the test on 150 screens. A decision
 *   model that hasn't passed yet answers beside, and nothing acts on it (BRN-6)
 * spent(what, usage) books a request and gives its Usage back
 */
function thinking({
  request,
  resolve,
  decide,
  decider,
  actions,
  saved,
  compare,
  spent,
}) {
  const turns = new Map(); // taskId -> { epoch, frameId, control, taken }

  /** The newest question of a task counts. It ends the one before. */
  function begin({ taskId, epoch, view }) {
    const frameId = view?.frameId ?? null;
    const old = turns.get(taskId);
    const same = old?.epoch === epoch;
    if (
      old &&
      (epoch < old.epoch ||
        (same && frameId !== null && frameId < old.frameId) ||
        (same && frameId !== null && frameId === old.frameId && old.taken))
    )
      throw new Failure("late");
    old?.control.abort();
    const turn = {
      epoch,
      frameId,
      control: new AbortController(),
      taken: false,
    };
    turns.delete(taskId);
    turns.set(taskId, turn);
    if (turns.size > mostTurns) turns.delete(turns.keys().next().value);
    return turn;
  }

  /** One model's answer. A broken one gets a second try, and nothing runs from it. */
  async function attempt(
    role,
    input,
    { signal, onText, harder, planUp, unheard },
  ) {
    const use = await resolve(role, input, planUp);
    const { line, model, profile } = use;
    const level =
      (harder && levels[levels.indexOf(use.level) + 1]) || use.level;
    const { taskId, playbookId, view } = input;
    const bill = (usage) =>
      spent({ line, model, role, taskId, playbookId }, usage);
    const possible = actions(view?.where);
    // Only on request, and only if it can say where on a picture (SHW-11).
    const isWished = asksForSketch(input.words ?? [input.request]);
    const cannotPoint = profile.positions === "none";
    const maySketch = isWished && !!view && !cannotPoint;
    const noSketch = isWished
      ? tr("This AI can’t tell where to draw, so there is no sketch.")
      : tr("I only sketch when you ask. Say “sketch it” to get one.");
    /** The last answer says why the sketch is missing, but only once. */
    const explained = (reply) => {
      const isLast =
        !input.stepId &&
        !reply.plan &&
        !reply.handOver &&
        (reply.steps ?? []).every((s) => s.action === "done");
      if (!isWished || !cannotPoint || !isLast || reply.text === noSketch)
        return reply;
      const text = [reply.text, noSketch].filter(Boolean).join("\n");
      return { ...reply, text };
    };
    const { stable, perRequest } = await saved(role, input);
    const question = {
      request,
      line,
      model,
      level,
      ...(profile.think && level === "quick" && { think: profile.think }),
      plain: profile.plain,
      system: fixed(role, explain(profile, model, view), stable),
      ...(input.talk && { history: talked(input.talk) }),
      text: round({ ...input, context: perRequest }, possible),
      picture: view?.picture,
      tools: toolsFor(role, maySketch),
      signal,
      silence: line.own ? ownServer : silence[role],
    };
    for (let again = false; ; again = true) {
      let usage;
      try {
        const answer = await ask({ ...question, onText: onText() });
        usage = answer.usage;
        const reply = read(answer, {
          view,
          actions: possible,
          profile,
          model,
          service: line.name,
          maySketch,
          noSketch,
        });
        return { ...explained(reply), usage: bill(usage) };
      } catch (error) {
        usage ??= error.usage;
        if (usage) bill(usage);
        if (unheard?.()) throw error; // nobody waits, so nothing more is paid for
        if (error.code === "plan_limit" && !planUp)
          return attempt(role, input, {
            signal,
            onText,
            harder,
            planUp: error,
          });
        if (error.code !== "unreadable" || again) throw error;
      }
    }
  }

  /** The decision model's step, "several", or null if it isn't sure or didn't answer in time. */
  async function quickStep(input, signal) {
    const { questions, pick } = choose(input, actions(input.view.where));
    const evidence = {
      text: round(input, [], true),
      picture: input.view.picture,
    };
    const { taskId, playbookId } = input;
    const { answers, usage } = await decide(questions, evidence, {
      signal,
      timeoutMs: decisionMs,
      taskId,
      playbookId,
    });
    const step = answers && pick(answers);
    if (!step || step === "several") return step ?? null;
    return { steps: [step], usage };
  }

  /**
   * The next answer for a task. "fast" is the way to ask for any round. It goes up by itself:
   * decision model, Fast, Deep.
   */
  return async function think(
    role,
    input,
    { signal, onText, onStep, onMark } = {},
  ) {
    const turn = begin(input);
    const step = current(input);
    const isLate = () => turns.get(input.taskId) !== turn;
    const all = (...more) =>
      AbortSignal.any([...(signal ? [signal] : []), ...more]);

    // Text appears while it is written, but only from the first model that writes.
    let writer;
    const speaker = (gate) => () => {
      const me = {};
      return (delta) => {
        const say = () => {
          writer ??= me;
          if (writer === me && !isLate()) onText?.(delta);
        };
        if (gate) gate.push(say);
        else say();
      };
    };

    const deep = async (harder) => {
      const reply = await attempt("deep", input, {
        signal: all(turn.control.signal),
        onText: speaker(),
        harder,
      });
      return reply.plan ? { ...reply, handOver: "smaller" } : reply;
    };

    async function answer() {
      const { failed, view } = input;
      if (role === "deep" || step?.who === "you")
        return deep(failed === "deep");
      if (failed === "fast" || failed === "deep")
        return deep(failed === "deep");

      const mayPick =
        view?.controls.length &&
        failed !== "decide" &&
        !step?.approval && // Fast has to name what it is
        decider(input.playbookId);
      const guess = mayPick
        ? quickStep(input, all(turn.control.signal))
        : Promise.resolve(null);
      // In a plan the decision model is asked alone. A new request is a race.
      if (step) {
        const found = await guess;
        if (found) return found;
        if (turn.control.signal.aborted) throw new Failure("late");
      }

      // The loser of the race finishes unheard, because its bill comes at the end.
      const lost = new AbortController();
      let won = false;
      const stop = () => won || lost.abort();
      turn.control.signal.addEventListener("abort", stop, { once: true });
      const waiting = heldBack();
      const quick = attempt("fast", input, {
        signal: all(lost.signal),
        onText: speaker(waiting),
        unheard: () => won,
      }).then(
        (reply) => ({ reply }),
        (error) => ({ error }),
      );
      guess.then(
        (found) => found || waiting.release(),
        () => {}, // handled in the race
      );
      const good = ({ reply }) => reply && !reply.handOver;
      const first = await Promise.race([
        guess.then((found) => (found ? { found } : quick)),
        quick.then((q) =>
          good(q) ? q : guess.then((found) => (found ? { found } : q)),
        ),
      ]);
      if (first.found) {
        won = true;
        return first.found === "several" ? deep() : first.found;
      }
      if (good(first)) {
        // Text that waited for the decision model belongs to this answer.
        waiting.release();
        return first.reply;
      }
      if (first.error && !helps.includes(first.error.code)) throw first.error;
      return deep();
    }

    const beside =
      compare &&
      input.view?.controls.length &&
      !decider(input.playbookId) &&
      quickStep(input, signal).catch(() => null);
    let reply;
    try {
      reply = await answer();
    } catch (error) {
      if (isLate()) throw new Failure("late");
      throw error;
    }
    if (isLate()) throw new Failure("late");
    if (signal?.aborted) throw new Failure("stopped");
    turn.taken = true;
    const { taskId, epoch, view } = input;
    if (beside)
      beside.then((found) =>
        compare({ taskId, frameId: view.frameId, decide: found, reply }),
      );
    // A step runs only from a complete answer, so these come at the end.
    reply.steps?.forEach((s) => onStep?.(s));
    reply.marks?.forEach((m) => onMark?.(m));
    return { taskId, epoch, ...(view && { frameId: view.frameId }), ...reply };
  };
}

module.exports = { thinking };
