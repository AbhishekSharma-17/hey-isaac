// What everything cost: per conversation, playbook and month. Only counts and
// money are kept, never words or pictures.
const { dollars } = require("./prices");

const none = { usd: 0, unknown: 0, planCalls: 0 };
const add = (a = none, b = none) => ({
  usd: a.usd + b.usd,
  unknown: a.unknown + b.unknown,
  planCalls: a.planCalls + b.planCalls,
});
const mostTasks = 500; // conversations of this run. Older ones only count in the totals

const monthOf = (at) => {
  const day = new Date(at);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
};

/**
 * costs({ files, now, limit, tell }): limit() is the monthly limit in dollars or null,
 * tell(event, …) reaches the listeners of brains.on().
 */
function costs({ files, now, limit, tell }) {
  // { "2026-12": { all: Totals, playbooks: { id: Totals } } }
  let months = files.read("costs") ?? {};
  const tasks = new Map();
  const month = () => months[monthOf(now())]?.all ?? none;
  const reached = () => {
    const most = limit();
    return Number.isFinite(most) && month().usd >= most;
  };

  return {
    /** What one request used. lost: it was cut off, so its counts say too little. */
    book(usage, lost) {
      const plan = usage.connection === "chatgpt";
      const usd = plan || lost ? null : dollars(usage, now());
      const one = {
        usd: usd ?? 0,
        unknown: !plan && usd === null ? 1 : 0,
        planCalls: plan ? 1 : 0,
      };
      const { taskId, playbookId } = usage;
      if (taskId) {
        const sum = add(tasks.get(taskId), one);
        tasks.delete(taskId); // so that the oldest one stays in front
        tasks.set(taskId, sum);
        if (tasks.size > mostTasks) tasks.delete(tasks.keys().next().value);
      }
      const before = reached();
      const key = monthOf(now());
      const { all, playbooks = {} } = months[key] ?? {};
      months = {
        ...months,
        [key]: {
          all: add(all, one),
          playbooks: playbookId
            ? { ...playbooks, [playbookId]: add(playbooks[playbookId], one) }
            : playbooks,
        },
      };
      tell("usage", usage);
      if (!before && reached()) tell("limit", month().usd, limit());
      try {
        files.write("costs", months);
      } catch {
        // A full disk must not cost the answer. The next request writes it all again.
      }
    },
    /** cost({ taskId }), or a playbook and a month, each alone or together. */
    totals({ taskId, playbookId, month: key } = {}) {
      if (taskId) return tasks.get(taskId) ?? none;
      return Object.entries(months)
        .filter(([m]) => !key || m === key)
        .map(([, m]) => (playbookId ? m.playbooks[playbookId] : m.all))
        .reduce(add, none);
    },
    reached,
    month,
  };
}

module.exports = { costs, monthOf };
