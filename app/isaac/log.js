// A small log on this computer, so that somebody can find out later why something was
// slow or went wrong. Only times, names of actions and codes. Never what was said,
// seen, typed or answered.
const fs = require("node:fs/promises");
const { basename } = require("node:path");

const LARGEST = 1_000_000; // bytes. The one before that is kept as well

/** Where in the code, without the text of the error, which could quote anything. */
function traceOf(error) {
  const isOurs = error?.code === "contract" || error?.name === "TypeError";
  const places = String(error?.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 6)
    .map((line) => /([^/\\(]+:\d+):\d+\)?$/.exec(line)?.[1] ?? "?");
  return {
    error: error?.code ?? error?.name ?? "unknown",
    ...(isOurs && { why: String(error.message).slice(0, 160) }),
    places: places.map((place) => basename(place)),
  };
}

// What one line says about a call: from its arguments, and from its answer.
const fixed = new Set([
  "This is not a text box.",
  "The box holds another text now. Look at it.",
  "I typed it, but I can’t read the box.",
]);
const about = {
  "eyes.capture": [
    () => ({}),
    (v) => ({
      held: v.held,
      // Isaac's own fixed sentences. Others can name an app.
      ...(v.held === "unchecked" && { why: v.message }),
      n: v.controls?.length,
    }),
  ],
  "brains.think": [
    (role, input, how) => ({
      role,
      task: input?.taskId,
      ...(how?.ahead && { ahead: true }),
    }),
    (r) => ({ steps: r.steps?.map((s) => s.action), plan: r.plan?.length }),
  ],
  "brains.decide": [
    (questions) => ({ asks: questions?.map((q) => q.name) }),
    (d) => ({ failed: d.failed }),
  ],
  "gate.perform": [
    (p) => ({ task: p?.taskId, action: p?.step?.action }),
    (r) => ({
      status: r.status,
      // Isaac's own fixed words, and never a name from the screen.
      why:
        r.data?.why ??
        r.data?.result ??
        (fixed.has(r.message) ? r.message : r.code),
    }),
  ],
  "tasks.offer": [
    (f) => ({
      by: f?.source,
      spoke: f?.endedAt - f?.startedAt,
      late: Date.now() - f?.endedAt,
    }),
    () => ({}),
  ],
};

function createLog({ file }) {
  let last = Promise.resolve();
  async function append(line) {
    const { size } = await fs.stat(file).catch(() => ({ size: 0 }));
    if (size > LARGEST) await fs.rename(file, file + ".old");
    await fs.appendFile(file, line, { mode: 0o600 });
  }
  /** Nothing waits for it, and nothing fails because of it. */
  function write(what, fields) {
    const line = JSON.stringify({ at: new Date(), what, ...fields }) + "\n";
    last = last.then(() => append(line)).catch(() => {});
    return last;
  }
  /** The same part, with a line for each call that `about` knows. */
  function timed(part, made) {
    const watched = Object.keys(made).filter((f) => about[`${part}.${f}`]);
    const wrap = (f) => {
      const [before, after] = about[`${part}.${f}`];
      return async (...args) => {
        const began = Date.now();
        const known = before(...args);
        const end = (more) =>
          write(`${part}.${f}`, { ms: Date.now() - began, ...known, ...more });
        try {
          const answer = await made[f](...args);
          end(after(answer ?? {}));
          return answer;
        } catch (error) {
          end(traceOf(error));
          throw error;
        }
      };
    };
    return {
      ...made,
      ...Object.fromEntries(watched.map((f) => [f, wrap(f)])),
    };
  }
  return { write, timed, trouble: (error) => write("trouble", traceOf(error)) };
}

module.exports = { createLog };
