// One command with administrator rights (CMD-8). macOS asks for the password
// itself, and the right ends with the program.
const { nameOf } = require("./pieces");
const { systemDirs } = require("./places");

const refused = (message) => ({
  result: { status: "refused", via: "command", message },
});

/** waitMs: how long the password window may stay open. */
function createAdmin({ computer, jobs, places, tasks, waitMs }) {
  let open = 0; // password windows

  /** Gives { process, plain }, or { result } that says why nothing ran. */
  async function start(command, { mayStart, env, epoch, taskId, name }) {
    const [program, ...args] = command.args.filter(
      (a, i, all) => a !== "-n" || i !== 0 || all.length === 1,
    );
    if (
      nameOf(command.program) !== "sudo" ||
      /^\w+=|^-|^[^/].*\//.test(program)
    )
      return refused(
        "Name the program right after sudo, such as softwareupdate, or by its full path. Isaac can’t start it another way.",
      );
    if (!computer.supports("program.startAsAdmin"))
      return refused(
        "Isaac can’t run administrator commands on this computer. You can run it yourself in Terminal.",
      );
    const found = await places.find(program, systemDirs);
    if (!found)
      return refused(
        (await places.find(program))
          ? `“${program}” can be changed without a password, so Isaac doesn’t run it as administrator. You can run it yourself in Terminal.`
          : `“${program}” isn’t installed.`,
      );

    const { folder } = command;
    const until = Date.now() + waitMs;
    let isLate = false;
    let isMoved = false;
    // Not mayAct: that says no as well while somebody only speaks.
    const goesOn = () =>
      tasks.list().find((t) => t.id === taskId)?.epoch === epoch;
    if (mayStart?.() !== true)
      return refused("This task was stopped or changed.");
    open++;
    try {
      const process = await jobs.start(
        { program: found.path, args, folder, env },
        {
          taskId,
          name,
          with: computer.program.startAsAdmin,
          // Also asked while the password window is open (CMD-13).
          mayStart: () => {
            isLate = Date.now() > until;
            isMoved = !places.disk.isReal(folder);
            return !isLate && !isMoved && goesOn();
          },
        },
      );
      return { process, plain: { ...command, program, args } };
    } catch (error) {
      if (isLate)
        return refused("Nobody typed the password in time, so nothing ran.");
      if (isMoved)
        return refused(
          `The folder ${folder} is gone or leads somewhere else now, so nothing ran.`,
        );
      if (error.code === "cancelled")
        return refused("You closed the password window, so nothing ran.");
      if (error.code === "refused")
        return refused(
          `“${found.path}” can be changed without a password, so nothing ran.`,
        );
      // Not CMD-10: programs without these rights can still start.
      if (error.code === "not_available")
        return {
          result: {
            ...refused(
              "macOS didn’t start it as administrator, so nothing ran.",
            ).result,
            status: "failed",
          },
        };
      throw error;
    } finally {
      open--;
    }
  }

  return { start, asksPassword: () => open > 0 };
}

module.exports = { createAdmin };
