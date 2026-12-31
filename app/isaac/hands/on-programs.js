// Steps that start something bigger: a Shortcut, a login, a command. They don't
// run anything by themselves (ACT-7). Commands and logins have their own parts.
const { fault, later } = require("./faults");
const { signIn } = require("../sign-in");

const text = { type: "string", minLength: 1 };
const shortcutMs = 110_000; // with its question this ends before Tasks gives up

function createOnPrograms({ commands, halt, logins, personal, pause }) {
  const setting = (key) => {
    try {
      return personal.get(key);
    } catch {
      return undefined; // a setting that nobody knows is off
    }
  };
  /** The Shortcuts the user ticked. */
  const ticked = () => {
    const names = setting("macShortcuts");
    return Array.isArray(names) ? names : [];
  };

  const list = [
    {
      name: "run_shortcut",
      // Nobody can know these names, and only the exact one runs.
      get description() {
        const names = ticked().map((n) => JSON.stringify(n));
        return `Run one of the Shortcuts that the user has ticked in Settings: ${names.join(", ")}.`;
      },
      available: () => ticked().length > 0,
      input: { name: text },
      required: ["name"],
      risk: "ask",
      lock: "none",
      plan: async ({ input: { name } }) => {
        if (!ticked().includes(name) || name.startsWith("-"))
          throw fault("refused", "This Shortcut isn’t ticked in Settings.");
        return {
          kinds: ["run"],
          target: "Shortcuts",
          content: `Run the Shortcut “${name}”.`,
          act: async ({ touch, isOver, began }) => {
            const run = await touch("program.start", {
              program: "/usr/bin/shortcuts",
              args: ["run", name],
              folder: "/",
            });
            if (!run.done) return run;
            const unsure = (message) => ({
              status: "unsure",
              via: "system",
              message,
            });
            const until = began + shortcutMs;
            let end = null;
            while (!end) {
              end = await Promise.race([run.done, later(500)]);
              if (end) break;
              if (Date.now() > until)
                return unsure("The Shortcut is still running.");
              // Not mayAct: that says no as well while somebody only speaks.
              if (isOver()) {
                await halt(run);
                return unsure("Stopped. Part of the Shortcut may have run.");
              }
            }
            return end.code === 0
              ? { status: "done", via: "system" }
              : unsure(
                  "The Shortcut ended early. Part of it may have happened.",
                );
          },
        };
      },
    },
    {
      name: "use_login",
      get description() {
        return logins?.isOn()
          ? "Fill in a saved login on the sign-in page in front. The user is asked first, and picks if several fit. hint: the site or account."
          : "Let the user sign in on the page in front.";
      },
      input: { hint: text },
      risk: 2,
      lock: "screen",
      plan: async ({ input, me }) => ({
        kinds: [],
        // Logins asks its own question through gate.ask, right before filling.
        act: async ({ other, taskId, epoch }) => {
          await other(async () => {}); // not in the name of a stopped task
          const { caller } = me.task;
          const task = { ...input, taskId, epoch, ...(caller && { caller }) };
          const { result, label, says } = logins?.isOn()
            ? await logins.fill(task, { other })
            : { result: "needs_user" };
          const data = { result, ...(label && { label }) };
          if (result === "filled")
            return {
              status: "done",
              data,
              message: `The login “${label}” was filled in.`,
            };
          const no = {
            declined: "You said no.",
            wrong_site: "This isn’t the site this login belongs to.",
          };
          if (no[result])
            return { status: "refused", data, message: no[result] };
          // PWD-1: the user signs in, and Isaac waits.
          pause("login", taskId, says ?? signIn);
          const message =
            result === "locked" ? "The logins are locked." : signIn;
          return { status: "refused", data, message };
        },
      }),
    },
    {
      name: "run_command",
      description:
        "Run a command-line program. program and args, or line for several commands joined.",
      input: {
        program: text,
        args: { type: "array", items: { type: "string" } },
        folder: text,
        why: text,
        line: text,
      },
      required: ["program", "folder", "why"],
      risk: "ask",
      lock: "none",
      plan: async ({ input, me }) => {
        const command = { args: [], ...input };
        if (command.line && command.args.length)
          throw fault("failed", "Give args or line, and not both.");
        const judged = await commands.judge(command);
        if (judged.kind === "refuse") throw fault("refused", judged.says);
        // Words from a page or another program are never run without a look.
        const isFree =
          ["reads", "allowed"].includes(judged.kind) && !command.line;
        const kind = judged.kind === "admin" ? "admin" : "command";
        const shown =
          command.line ??
          [command.program, ...command.args]
            .map((p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : JSON.stringify(p)))
            .join(" ");
        return {
          kinds: isFree && !me.foreignWords ? [] : [kind],
          target: command.line ? "Shell" : command.program,
          content: shown,
          receipt: [
            { label: "Folder", value: judged.folder ?? command.folder },
            { label: "What it does", value: judged.says },
          ],
          mild: !!judged.mild,
          offers: judged.remember ? ["always"] : [],
          act: ({ other, lasts, taskId, epoch }) =>
            other(() => commands.run(command, { taskId, epoch, lasts })),
        };
      },
    },
  ];
  return { list };
}

module.exports = { createOnPrograms };
