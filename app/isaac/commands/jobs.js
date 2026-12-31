// The programs that run right now. Pause freezes them, Stop ends them (CMD-13).
const { blackOut } = require("./secrets");

const most = 1_000_000; // letters of output that are kept
const shownMost = 40_000; // of them for the model

/** The end of a long text, starting with a whole line. */
const end = (text, size) => {
  if (text.length <= size) return text;
  const tail = text.slice(-size);
  return "[the beginning was left out]\n" + tail.slice(tail.indexOf("\n") + 1);
};
/** Short enough for the bar. */
const lastLine = (text) => {
  const line = blackOut(text.slice(-4000)).trimEnd().split("\n").at(-1).trim();
  return line.length > 100 ? line.slice(0, 99) + "…" : line;
};

/** createJobs({ computer, tasks, started, tell }): tell(taskId, text) is the visible line. */
function createJobs({ computer, tasks, started, tell }) {
  const jobs = new Set();

  async function freeze(job) {
    job.frozen = true;
    const { status } = await computer.program.freeze(job.run);
    if (status !== "done")
      tell(
        job.taskId,
        `“${job.name}” can’t be paused completely. Part of it may still be running.`,
      );
  }
  async function stop(job) {
    if (job.stopped) return;
    job.stopped = true;
    const { status } = await computer.program.stop(job.run);
    const left = status === "done" ? "" : " Part of it may still be running.";
    const sent = job.reads
      ? ""
      : " Something may already have been sent or changed.";
    tell(job.taskId, `Stopped “${job.name}”.${left}${sent}`);
  }
  const safely = (job, work) =>
    work(job).catch(() =>
      tell(job.taskId, `Isaac can’t tell if “${job.name}” stopped.`),
    );

  tasks.on("change", (all) => {
    for (const job of jobs) {
      const task = all.find((t) => t.id === job.taskId);
      if (!job.taskId) continue;
      const corrected = task && task.corrections.length > job.corrections;
      if (
        !task ||
        task.state === "stopped" ||
        (corrected && (!job.beside || job.frozen))
      )
        safely(job, stop);
      else if (task.state === "paused") {
        if (!job.frozen) safely(job, freeze);
      } else if (job.frozen) {
        job.frozen = false;
        safely(job, () => computer.program.resume(job.run));
      }
    }
  });

  return {
    /**
     * Starts a program. Gives { ended, output(), stopped }, where `ended` is
     * { code } or { signal }. onText hears everything as it comes. mayStart is
     * asked right before the start. with: another way to start it, which asks
     * mayStart itself for as long as it waits.
     */
    async start(
      options,
      { taskId, name, reads = false, onText, mayStart, with: how } = {},
    ) {
      const task = tasks.list().find((t) => t.id === taskId);
      if (mayStart && mayStart() !== true)
        throw Object.assign(Error("This task was stopped"), {
          code: "stopped",
        });
      const run = await (how
        ? how({ ...options, mayStart })
        : computer.program.start(options));
      started.add(run.pid);
      const job = {
        run,
        taskId,
        name,
        reads,
        corrections: task?.corrections.length ?? 0,
        beside: false,
        frozen: false,
        stopped: false,
      };
      jobs.add(job);
      let text = "";
      let shownAt = 0;
      run.on((stream, more) => {
        text = end(text + more, most);
        if (onText) onText(stream, more);
        else if (job.beside && Date.now() - shownAt > 2000) {
          shownAt = Date.now(); // a screen reader says every line
          tell(taskId, lastLine(text));
        }
      });
      const ended = run.done.finally(() => {
        jobs.delete(job);
        started.delete(run.pid);
      });
      // Pause or Stop may have come while the program was starting.
      const now = tasks.list().find((t) => t.id === taskId);
      const isOld = now?.corrections.length > job.corrections;
      if (taskId && (!now || now.state === "stopped" || isOld))
        await safely(job, stop);
      else if (now?.state === "paused") await safely(job, freeze);
      return {
        job,
        run,
        ended,
        output: () => end(blackOut(text), shownMost),
        stop: () => safely(job, stop),
      };
    },
  };
}

module.exports = { createJobs, lastLine };
