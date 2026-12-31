// The gate's open questions, as far as they belong to a task. A question of a
// task that was halted gets a "no" at once, also if it opens too late.
const { isAllow, isAnswer, triesToAllow } = require("../yes-and-no");
const { quietly } = require("./time");
const { once, bare } = require("./steps");

function createQuestions({ book, gate, now }) {
  const open = new Map();

  function refuse({ askId }) {
    open.delete(askId);
    const at = Date.now();
    const no = { answer: "no", by: "nobody", startedAt: at, endedAt: at };
    quietly(() => gate.answer({ askId, ...no }));
  }

  gate.on("ask", (ask) => {
    const memo = book.memo(ask.taskId);
    // Not about a task, but "yes" still belongs to it.
    if (!memo) return void open.set(ask.askId, ask);
    // What another program may read is asked once its task is over (OUT-10).
    if (
      ask.kind === "hand_over" &&
      ["done", "failed"].includes(book.get(ask.taskId).state)
    )
      return void open.set(ask.askId, ask);
    const isStart = ask.kind === "start_waiting" && !now().current;
    // Brains asks about the monthly limit before a model thinks, and Claude Code
    // also while it runs beside the task. All others belong to a step.
    const isLive =
      memo.run &&
      (["over_limit", "code_ask"].includes(ask.kind) ||
        memo.doing?.run === memo.run);
    if (!isStart && !isLive) return refuse(ask);
    open.set(ask.askId, ask);
    if (memo.doing && !isStart) {
      // The gate found it more serious than the model said.
      const { doing } = memo;
      if (once.has(ask.kind) && ask.kind !== doing.effect) {
        Object.assign(doing, {
          effect: ask.kind,
          label: `${bare(doing.label)} (${ask.kind})`,
        });
        // Without that effect it may have looked like something new.
        doing.isRepeat = doing.again(ask.kind);
        if (doing.isRepeat) return refuse(ask);
      }
      Object.assign(doing, { risky: true, lasting: true });
      memo.about = memo.doing.label;
    }
    if (!isStart)
      book.patch(ask.taskId, { state: "waiting", reason: "approval" });
  });

  gate.on("closed", (askId, { by, answer }) => {
    const ask = open.get(askId);
    if (!ask) return;
    open.delete(askId);
    const memo = book.memo(ask.taskId);
    if (memo?.doing) {
      memo.doing.asked = true;
      memo.doing.late = by === "nobody";
      // They allowed this very step. The click that did it, and what they were
      // saying by then, must not hold it back, or their yes would be lost.
      if (answer === "yes") {
        memo.doing.allowedAt = memo.answeredAt = Date.now();
        memo.handsAt = 0;
      }
    }
    const more = [...open.values()].some((a) => a.taskId === ask.taskId);
    if (memo?.run && !more) book.patch(ask.taskId, { state: "running" });
  });

  return {
    any: () => open.size > 0,
    /**
     * Whether these words answer an open question, also “Allow Google”. A yes in the
     * wrong words too: as a correction it would close the question like a no.
     */
    isAnswer: (text) =>
      open.size > 0 &&
      (isAnswer(text) ||
        triesToAllow(text) ||
        [...open.values()].some((a) => isAllow(text, a.sayWord))),
    /** Eyes and Brains ask for what they do for us. After Stop nobody needs it. */
    closeOthers() {
      const kinds = ["share_pictures", "over_limit"];
      for (const ask of [...open.values()])
        if (!book.memo(ask.taskId) && kinds.includes(ask.kind)) refuse(ask);
    },
    close(id) {
      for (const ask of [...open.values()]) if (ask.taskId === id) refuse(ask);
    },
  };
}

module.exports = { createQuestions };
