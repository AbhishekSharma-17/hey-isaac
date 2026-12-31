// Requests from other programs, through `hey-isaac` or MCP. They join the same
// queue and the same gate, and the caller can answer nothing (OUT-4, OUT-5).
// What goes back are fixed facts. Any other word needs the user's click.
const { clean, hidden } = require("./words");

const over = ["done", "failed", "stopped"];
const patience = 120_000; // how long one call waits at most
const longest = 8_000;
const remembered = 200;
const today = () => new Date().toDateString();

/**
 * createOutside({ computer, tasks, gate, personal, started })
 * started: the Set of process numbers that Commands fills.
 */
function createOutside({
  computer,
  tasks,
  gate,
  personal,
  started,
  waitMs = patience,
}) {
  const mine = new Map(); // task -> { key, caller, result, asking }
  const calls = new Map(); // caller -> the day it was allowed for
  const words = new Map(); // the same for its answers
  let isAsking = false; // whether to let a program in
  const closed = new AbortController();
  const refused = { state: "refused" };

  const isOn = () => {
    try {
      return !closed.signal.aborted && personal.get("outside") === true;
    } catch {
      return false;
    }
  };
  // Only a signed app is known by its name. Of a script, only this one process.
  const isNamed = (caller) => Boolean(caller.signedBy) && !caller.runner;
  const keyOf = (caller) =>
    isNamed(caller)
      ? JSON.stringify([caller.signedBy, caller.path])
      : // Process numbers come back.
        JSON.stringify([caller.path, caller.pid, caller.startedAt]);

  /** OUT-9: true only if surely nothing that Isaac started is asking. */
  async function isFree(caller) {
    const chain = [caller, ...caller.parents].map((p) => p.pid);
    // The very first program of the computer is the only honest end.
    if (!caller.parents.length || chain.at(-1) !== 1) return false;
    if (chain.some((pid) => pid === process.pid || started.has(pid)))
      return false;
    // A program that left its parents isn't in the chain any more. Only the
    // library can still tell.
    if (!computer.supports("program.owns")) return false;
    for (const pid of chain.slice(0, -1))
      if ((await computer.program.owns(pid)).ours !== false) return false;
    return true;
  }
  // The switch comes last, because it may go off while the others are checked.
  const mayCall = async (caller) =>
    (await isFree(caller)) &&
    (await computer.lockState()).locked === false &&
    isOn();

  const isAllowed = (caller, days) => days.get(keyOf(caller)) === today();
  /** Asks with the caller's name on it. Gives true for a yes. */
  async function ask(question, caller, days, signal = closed.signal) {
    if (isAllowed(caller, days)) return true;
    const { answer, lasts } = await gate.ask(
      {
        app: caller.app,
        target: caller.path,
        receipt: [
          { label: "Program", value: caller.app },
          { label: "Where", value: caller.path },
          { label: "Signed by", value: caller.signedBy ?? "nobody" },
        ],
        offers: isNamed(caller) ? ["today"] : [],
        ...question,
      },
      { signal },
    );
    if (answer === "yes" && lasts === "today" && isNamed(caller))
      days.set(keyOf(caller), today());
    return answer === "yes";
  }

  /** Keeps the list short, but never drops a task that still runs. */
  function forget() {
    for (const id of mine.keys()) {
      if (mine.size <= remembered) return;
      if (over.includes(find(id)?.state ?? "stopped")) mine.delete(id);
    }
  }
  const find = (taskId) => tasks.list().find((t) => t.id === taskId);

  /** The fixed facts about a task. The number of a step says nothing about it. */
  function facts(task) {
    const known = mine.get(task.id);
    const needsPerson =
      known.asking ||
      (task.state === "waiting" &&
        ["approval", "answer"].includes(task.reason));
    const failed = task.steps.findIndex((s) => s.status === "failed") + 1;
    return {
      taskId: task.id,
      state: needsPerson ? "waiting_for_person" : task.state,
      ...(task.state === "failed" && failed > 0 && { failedStep: failed }),
      ...(known.result && { result: known.result }),
    };
  }

  /** Once a task is over, its words are shown first and then handed over (OUT-10). */
  function handOver(task) {
    const known = mine.get(task.id);
    if (!known || known.handed || !["done", "failed"].includes(task.state))
      return;
    if (!isOn()) return; // nobody is there any more to get the words
    known.handed = true;
    const said = task.answer ?? task.results.map((r) => r.label).join("\n");
    const content = clean(said);
    if (!content) return;
    known.asking = true;
    known.over = ask(
      { taskId: task.id, kind: "hand_over", content },
      known.caller,
      words,
    )
      .then((yes) => yes && (known.result = content))
      .catch(() => {}) // without a yes, nothing goes out
      .finally(() => (known.asking = false));
  }

  /** Waits until the task and the question about its words are over. */
  async function settled(taskId, wait, caller) {
    const until = Date.now() + (wait ? waitMs : 0);
    let last = find(taskId);
    while (last) {
      if (over.includes(last.state)) {
        handOver(last);
        const known = mine.get(taskId);
        if (known.over) await within(known.over, until - Date.now());
        // The computer may have been locked since the call began.
        if (known.result && !(await mayCall(caller))) return refused;
        return facts(last);
      }
      const left = until - Date.now();
      if (left <= 0) return facts(last);
      await nextChange(left);
      last = find(taskId);
    }
    // It isn't on the list any more, so nobody knows how it ended.
    return { taskId, state: "stopped" };
  }
  const within = (work, ms) => {
    let timer;
    const late = new Promise(
      (resolve) => (timer = setTimeout(resolve, Math.max(ms, 0))),
    );
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  };
  function nextChange(ms) {
    let off;
    const change = new Promise(
      (resolve) => (off = tasks.on("change", resolve)),
    );
    return within(change, ms).finally(off);
  }

  /** The task, if exactly this caller started it (OUT-7). */
  const own = (taskId, caller) => mine.get(taskId)?.key === keyOf(caller);

  async function end(taskId) {
    const task = find(taskId);
    if (task && !over.includes(task.state)) await tasks.stop("tool", taskId);
  }

  return {
    /** do({ text, wait, caller }): caller comes from the system, never from the words. */
    async do({ text, wait = false, caller, signal }) {
      if (
        typeof text !== "string" ||
        !text.trim() ||
        text.length > longest ||
        hidden.test(text)
      )
        return refused;
      if (!(await mayCall(caller))) return refused;
      if (!isAllowed(caller, calls)) {
        // One for all programs. A script that starts a hundred would fill the line.
        if (isAsking) return { ...refused, reason: "another question is open" };
        isAsking = true;
        try {
          const question = { kind: "caller", content: text };
          const ends = AbortSignal.any([closed.signal, signal].filter(Boolean));
          if (!(await ask(question, caller, calls, ends))) return refused;
        } finally {
          isAsking = false;
        }
      }
      // The question may have been open for a while.
      if (!(await mayCall(caller)) || signal?.aborted) return refused;
      const { id } = await tasks.submit({ text, caller: caller.app });
      mine.set(id, { key: keyOf(caller), caller });
      if (closed.signal.aborted) await end(id);
      forget();
      return settled(id, wait, caller);
    },
    async status({ taskId, wait = false, caller }) {
      if (!(await mayCall(caller)) || !own(taskId, caller)) return refused;
      return settled(taskId, wait, caller);
    },
    async stop({ taskId, caller }) {
      if (!(await mayCall(caller)) || !own(taskId, caller)) return refused;
      await end(taskId);
      return settled(taskId, false, caller);
    },
    close() {
      closed.abort();
      for (const id of mine.keys())
        end(id).catch((error) => console.error("Stopping:", error));
    },
  };
}

module.exports = { createOutside };
