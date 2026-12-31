// The history: when, how long, how it ended and what it cost (MEM-9). The words
// of a request are kept only if the user turned that on.
const over = ["done", "failed", "stopped"];

/** Watches the tasks. note(playbookId, run) saves one run. */
function watchRuns({ tasks, brains, keepsWords, note, now }) {
  const started = new Map(); // taskId -> when it began to work

  async function ended(task, at) {
    const recording = tasks.trail(task.id)?.replay?.recording;
    const cost = await brains.cost({ taskId: task.id }).catch(() => null);
    note(task.playbookId ?? "general", {
      at,
      seconds: Math.round((now() - at) / 1000),
      result: task.state,
      // Without an answer nobody knows the price, and it is never $0 (CST-2).
      ...(cost ?? { usd: 0, unknown: 1, planCalls: 0 }),
      ...(recording && { recording }), // its id, for “Last run”
      ...(keepsWords() && {
        request: [task.request, ...task.corrections].join("\n"),
      }),
    });
  }

  tasks.on("change", (list) => {
    const seen = new Set(list.map((t) => t.id));
    for (const id of started.keys()) if (!seen.has(id)) started.delete(id);
    for (const task of list) {
      if (task.state === "running" && !started.has(task.id))
        started.set(task.id, now());
      const at = started.get(task.id);
      if (at === undefined || !over.includes(task.state)) continue;
      started.delete(task.id);
      ended(task, at).catch((error) =>
        console.error("A run wasn’t saved:", error.message),
      );
    }
  });
}

module.exports = { watchRuns, over };
