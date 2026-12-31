// Coding work goes to the user's own Claude Code (CMD-15, CMD-16), unchanged
// and with its own sign-in, which Isaac never reads. It runs in the mode that
// asks, and its questions come to Isaac's question window.
const { surroundings } = require("./surroundings");
const { blackOut, leftOut } = require("./secrets");
const { lastLine } = require("./jobs");

const settings = JSON.stringify({
  disableAllHooks: true,
  disableClaudeAiConnectors: true,
  permissions: {
    defaultMode: "default",
    disableBypassPermissionsMode: "disable",
    disableAutoMode: "disable",
    // Without this, commands that Claude Code takes for harmless run quietly.
    ask: ["Bash", "WebFetch", "WebSearch"],
    deny: [
      ...leftOut.files,
      ...leftOut.folders.map((folder) => folder + "/**"),
    ].map((file) => `Read(**/${file})`),
  },
});
const about = `You were started by Isaac, a voice agent on this computer. You can't see or use the screen, and you can't call Isaac. If the job needs a step on the screen, such as clicking through the app you built, don't look for a way around it. End your answer with one line that begins with "SCREEN:" and says exactly what to do there and what you need to know back.`;
const args = [
  "-p",
  "--input-format=stream-json",
  "--output-format=stream-json",
  "--verbose",
  "--permission-mode=default",
  "--permission-prompt-tool=stdio",
  // No saved rules, hooks, connectors, skills or screen control.
  "--setting-sources=",
  "--safe-mode",
  "--strict-mcp-config",
  "--no-chrome",
  "--disallowedTools=mcp__*,AskUserQuestion,Monitor",
  `--settings=${settings}`,
  `--append-system-prompt=${about}`,
];
const hidden = /[^\P{Cc}\n\t\r]|[^\P{Cf}\u200c\u200d]/u;
const isText = (v) => typeof v === "string" && v.trim() !== "";
const refused = (message) => ({ status: "refused", via: "command", message });
const cut = "[the rest of the output was left out]";

/** What a permission is about, exactly: { content, target }. */
function shown(tool, input) {
  if (tool === "Bash" && isText(input.command))
    return { content: input.command, target: "Run a command" };
  return {
    content: JSON.stringify(input, null, 2),
    target: input.file_path ?? input.notebook_path ?? input.url ?? tool,
  };
}

/** createClaude({ computer, tasks, gate, jobs, places, judge }) */
function createClaude({ computer, tasks, gate, jobs, places, judge, tell }) {
  const sessions = new Map(); // task and folder -> the conversation to continue

  /** Whether Isaac itself never allows this, whatever the user would say. */
  async function forbidden(input, folder) {
    const file = input.file_path ?? input.notebook_path;
    const command =
      input.command !== undefined
        ? {
            program: "/bin/sh",
            args: ["-c", String(input.command)],
            line: String(input.command),
          }
        : isText(file) && { program: "touch", args: [file] };
    if (!command) return null;
    const judged = await judge({ ...command, folder, why: "Claude Code" });
    return judged.kind === "refuse" ? judged.says : null;
  }

  async function permission(request, { taskId, folder, isOver }) {
    const { tool_name: tool, input } = request;
    const deny = (message) => ({ behavior: "deny", message });
    if (!isText(tool) || typeof input !== "object" || !input)
      return deny("Isaac couldn’t read this request.");
    if (
      hidden.test(JSON.stringify(Object.values(input)).replace(/\\[nrt]/g, ""))
    )
      return deny("This holds hidden characters.");
    const why = await forbidden(input, folder);
    if (why) return deny(why);
    if (isOver()) return deny("This job was stopped.");
    const { content, target } = shown(tool, input);
    const { answer } = await gate.ask({
      taskId,
      kind: "code_ask",
      app: "Claude Code",
      target: String(target),
      content,
      receipt: [
        { label: "Folder", value: folder },
        { label: "Tool", value: tool },
        ...(isText(input.description)
          ? [{ label: "Claude Code says", value: input.description }]
          : []),
      ],
    });
    return answer === "yes" && !isOver()
      ? { behavior: "allow", updatedInput: input }
      : deny("The user said no.");
  }

  /** Talks with the running program until it has an answer. */
  function talk({ process, text, taskId, folder, session }) {
    const { run } = process;
    const cancelled = new Set();
    let answer = null;
    let rest = "";
    let asking = Promise.resolve();
    const isOver = () => answer !== null || process.job.stopped;
    /** After a text that went in only by half, the program would work on the rest. */
    const sure = async (answer) => {
      if ((await answer).status !== "done") throw Error("It isn’t sure.");
    };
    const send = (message) =>
      sure(computer.program.write(run, JSON.stringify(message) + "\n"));
    const reply = (id, response) =>
      send({
        type: "control_response",
        response: { subtype: "success", request_id: id, response },
      });
    const giveUp = () => process.stop();

    const hear = (message) => {
      const { type, request_id: id, request } = message;
      if (isText(message.session_id)) sessions.set(session, message.session_id);
      if (type === "control_cancel_request") cancelled.add(id);
      else if (
        type === "control_request" &&
        request?.subtype === "can_use_tool"
      )
        // One question after another, as they came.
        asking = asking
          .then(async () => {
            if (cancelled.has(id)) return;
            const decided = await permission(request, {
              taskId,
              folder,
              isOver,
            });
            await reply(id, decided);
          })
          .catch(giveUp); // without an answer it would wait forever
      else if (type === "control_request")
        send({
          type: "control_response",
          response: {
            subtype: "error",
            request_id: id,
            error: "Not supported",
          },
        }).catch(giveUp);
      else if (type === "assistant")
        for (const part of message.message?.content ?? []) {
          if (part.type === "text" && isText(part.text))
            tell(taskId, `Claude Code: ${lastLine(part.text)}`);
          if (part.type === "tool_use")
            tell(
              taskId,
              `Claude Code: ${lastLine(`${part.name} ${part.input?.command ?? part.input?.file_path ?? ""}`)}`,
            );
        }
      else if (type === "result") {
        answer = message;
        sure(computer.program.end(run)).catch(giveUp);
      }
    };
    run.on((stream, more) => {
      if (stream !== "out") return;
      const lines = (rest + more).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        if (line === cut) return void giveUp();
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue; // not every line is a message
        }
        hear(message ?? {});
      }
    });
    const begun = send({
      type: "control_request",
      request_id: "isaac-1",
      request: { subtype: "initialize", hooks: null },
    }).then(() =>
      send({
        type: "user",
        // A slash at the very start would be a command of Claude Code itself.
        message: { role: "user", content: `Your job:\n${text}` },
        parent_tool_use_id: null,
        session_id: "",
      }),
    );
    begun.catch(giveUp);
    return process.ended.catch(() => {}).then(() => answer);
  }

  /**
   * { process, result } of a started job, or { result } alone if it isn't. The
   * gate has asked before, with the whole job and the folder in one question.
   */
  async function work({ args: [text], folder: chosen }, { taskId, epoch }) {
    const no = (message) => ({ result: refused(message) });
    const task = tasks.list().find((t) => t.id === taskId);
    // Who asked decides, and without a task nobody can tell (OUT-9).
    if (!task || task.from !== "you")
      return no("Only a request of your own can start Claude Code.");
    if (!computer.supports("program.write"))
      return no("Isaac can’t talk to Claude Code on this computer yet.");
    const found = await places.find("claude");
    if (!found) return no("Claude Code isn’t installed.");
    const folder = await places.actual(chosen);
    const session = JSON.stringify([taskId, folder]);
    const before = sessions.get(session);
    const process = await jobs.start(
      {
        program: found.path,
        args: before ? [...args, `--resume=${before}`] : args,
        folder,
        env: surroundings({ home: places.home, dirs: await places.dirs() }),
        input: true,
      },
      {
        taskId,
        name: "Claude Code",
        onText: () => {},
        mayStart: () => tasks.mayAct({ taskId, epoch }),
      },
    );
    const result = talk({ process, text, taskId, folder, session }).then(
      (answer) => {
        const said = blackOut(answer?.result ?? "");
        const screenStep = said.match(/^SCREEN:\s*(.+)$/m)?.[1];
        const data = {
          from: "output",
          output: said,
          ...(screenStep && { screenStep }),
        };
        const end = { via: "command", data };
        if (answer?.subtype === "success" && !answer.is_error)
          return { status: "done", ...end };
        return {
          status: "unsure",
          ...end,
          message:
            "Claude Code ended early. Look at what it already changed before you go on.",
        };
      },
    );
    return { process, result };
  }

  return { work };
}

module.exports = { createClaude, claudeArgs: args };
