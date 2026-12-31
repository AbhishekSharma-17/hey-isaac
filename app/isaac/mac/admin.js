// One command as administrator. A helper asks macOS, which shows its own password
// window. The helper starts like any other program, so without Isaac's permissions.
const { randomUUID } = require("node:crypto");
const path = require("node:path");

const fail = (code, message) => Object.assign(Error(message), { code });
const pace = 200; // ms between two looks at mayStart

/**
 * Like program.start, but it answers only after the password. It asks two things
 * again and again, and both must say true:
 * - mayWait: may the window stay open? If not, it goes, nothing runs, and the
 *   error is "stopped". Without it, mayStart counts here too.
 * - mayStart: may the command start now? After the password it waits for this, so
 *   a pause keeps the window and the password, and nothing starts.
 * "cancelled": the window was closed. "refused": the program could be changed
 * without a password. "timeout": nobody can tell if the command ran. Both streams
 * arrive as "out", and a command that a signal ended has a code of 128 and more.
 */
async function startAsAdmin(
  { start, write, stop },
  { program, args = [], folder = "/", env, mayStart, mayWait = mayStart },
) {
  if (!path.isAbsolute(program ?? "") || typeof mayStart !== "function")
    throw fail("bad_request", "It needs a full path and mayStart");
  const mark = randomUUID();
  // The window belongs to a person, so there is no time limit.
  const run = await start({
    admin: true,
    args: [mark, folder, program, ...args],
    folder,
    env,
    input: true,
  });
  const listeners = [];
  const early = [];
  let said = "";
  let isGone = false;
  let wake;
  run.on((stream, text) => {
    if (stream === "out") {
      if (listeners.length) for (const f of listeners) f(stream, text);
      else early.push(text);
    } else if (said.length < 4000) {
      said += text;
      wake?.();
    }
  });
  run.done.then(() => {
    isGone = true;
    wake?.();
  });
  const look = () =>
    new Promise((resolve) => {
      wake = resolve;
      setTimeout(resolve, pace);
    });
  const stay = () => {
    if (mayWait() !== true) throw fail("stopped", "This task was stopped");
  };
  /** Waits for one of the helper's words. `asks`: a stop still ends it. */
  async function word(asks, ...known) {
    for (;;) {
      const found = known.find((w) =>
        new RegExp(`${mark} ${w}\\b[^\\n]*\\n`).test(said),
      );
      if (found || isGone) return found;
      if (asks) stay();
      await look();
    }
  }
  const bad = ["cancelled", "refused", "failed"];
  try {
    let now = await word(true, "ready", ...bad);
    if (now === "ready") {
      for (stay(); mayStart() !== true && !isGone; stay()) await look();
      if (isGone) throw fail("not_available", "The password window is gone.");
      const sent = await write(run, "go\n");
      if (sent?.status === "unsure")
        throw fail("timeout", "Nobody can tell if the command has run.");
      // From here on it may run, so a stop is the caller's, who can say "unsure".
      now = await word(false, "started", ...bad);
      if (!now)
        throw fail("timeout", "Nobody can tell if the command has run.");
    }
    if (now === "cancelled")
      throw fail("cancelled", "The password window was closed.");
    if (now === "refused")
      throw fail(
        "refused",
        `${program} may not run as administrator, because it can be changed without a password.`,
      );
    if (now !== "started")
      throw fail("not_available", "macOS didn’t start it as administrator.");
  } catch (error) {
    if (!isGone) await stop(run).catch(() => {});
    throw error;
  }
  return {
    ...run,
    on(listener) {
      for (const text of early.splice(0)) listener("out", text);
      listeners.push(listener);
    },
  };
}

module.exports = { startAsAdmin };
