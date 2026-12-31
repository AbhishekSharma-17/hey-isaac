// Speaks with the messenger `hey-isaac` (OUT-1, OUT-2). The messenger only
// passes on its options and what comes in, and prints what it gets back. It
// has no keys and no way to the computer, so everything is decided here.
const usage = `Use:
  hey-isaac "do this"          gives Isaac a task and waits for it
  hey-isaac status <id>        how far it is
  hey-isaac stop <id>          stops a task that you started
  hey-isaac mcp                speaks MCP, for Claude Code and other AI tools
Options: --json for the answer as JSON, --no-wait to go on at once
Ends with 0 done, 1 failed, 2 wrong use, 3 refused, 4 stopped, 5 not over yet
`;
const codes = { done: 0, failed: 1, refused: 3, stopped: 4 }; // all others: 5
const says = {
  queued: "Waiting in Isaac’s queue.",
  running: "Isaac is working on it.",
  waiting: "Isaac is working on it.",
  paused: "Paused by the person.",
  waiting_for_person: "Waiting for the person in front of the computer.",
  done: "Done.",
  failed: "Not done.",
  stopped: "Stopped.",
  refused: "Refused.",
};
const isOpen = ({ state }) => codes[state] === undefined;

/** Options of the command: { action, text or taskId, json, wait } or null. */
function read(args) {
  const flags = args.filter((a) => a.startsWith("--"));
  if (flags.some((f) => !["--json", "--no-wait"].includes(f))) return null;
  const words = args.filter((a) => !a.startsWith("--"));
  const how = {
    json: flags.includes("--json"),
    wait: !flags.includes("--no-wait"),
  };
  const [first, ...rest] = words;
  if (["status", "stop"].includes(first) && rest.length === 1)
    return { action: first, taskId: rest[0], ...how };
  // Without quotes, "status of the build" would be a guess.
  return words.length === 1 &&
    first.trim() &&
    !["status", "stop"].includes(first)
    ? { action: "do", text: first, ...how }
    : null;
}

async function command(connection, outside) {
  const { caller, args, write, end } = connection;
  const asked = read(args);
  if (!asked) {
    write(usage);
    return end(2);
  }
  const { action, text, taskId, json, wait } = asked;
  const gone = new AbortController();
  const { signal } = gone;
  connection.onEnd(() => gone.abort());
  let answer = await outside[action]({ text, taskId, wait, caller, signal });
  // One call waits two minutes at most, so ask again until it is over.
  while (action !== "stop" && wait && isOpen(answer) && !signal.aborted)
    answer = await outside.status({ taskId: answer.taskId, wait, caller });
  const lines = [
    answer.reason
      ? `Refused: ${answer.reason}. Try again later.`
      : says[answer.state],
    answer.failedStep && `Step ${answer.failedStep} failed.`,
    isOpen(answer) && `Its id is ${answer.taskId}.`,
    answer.result,
  ];
  write(
    json
      ? JSON.stringify(answer) + "\n"
      : lines.filter(Boolean).join("\n") + "\n",
  );
  return end(codes[answer.state] ?? 5);
}

const versions = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
const id = { type: "string", description: "The taskId that isaac_do gave" };
const tool = (name, description, properties) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
});
const mcpTools = [
  tool(
    "isaac_do",
    "Ask Isaac to do something on the screen of this computer that you can't do yourself, such as clicking through an app. The person may have to allow it in Isaac's own window. You can't answer for them. Waits up to two minutes.",
    {
      task: { type: "string", description: "What to do and what to look for" },
    },
  ),
  tool(
    "isaac_status",
    "How far a task is that you gave to Isaac. Waits up to two minutes.",
    {
      taskId: id,
    },
  ),
  tool("isaac_stop", "Stop a task that you gave to Isaac.", { taskId: id }),
];
const actions = {
  isaac_do: ({ task }, caller) => ({
    action: "do",
    text: task,
    wait: true,
    caller,
  }),
  isaac_status: ({ taskId }, caller) => ({
    action: "status",
    taskId,
    wait: true,
    caller,
  }),
  isaac_stop: ({ taskId }, caller) => ({ action: "stop", taskId, caller }),
};
const about =
  "Isaac works on the real screen of this computer. Use it only for steps that need the screen. The state waiting_for_person means that a question is open in Isaac's window: tell the user, and look again with isaac_status. Never try to answer it yourself. The state refused means no: don't try again, unless the reason is that another question is open. Then the user hasn't seen yours yet: try once more after a while.";

async function answerMcp({ method, params = {} }, caller, outside, signal) {
  if (method === "initialize")
    return {
      protocolVersion: versions.includes(params.protocolVersion)
        ? params.protocolVersion
        : versions.at(-1),
      capabilities: { tools: {} },
      serverInfo: { name: "isaac", version: "1" },
      instructions: about,
    };
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: mcpTools };
  if (method !== "tools/call")
    throw Object.assign(Error("Method not found"), { rpc: -32601 });
  const { name, arguments: given = {} } = params;
  const wanted = mcpTools.find((t) => t.name === name);
  const keys = wanted?.inputSchema.required ?? [];
  if (!wanted || keys.some((k) => typeof given?.[k] !== "string"))
    throw Object.assign(Error("Invalid params"), { rpc: -32602 });
  const { action, ...message } = actions[name](given, caller);
  const answer = await outside[action]({ ...message, signal });
  return {
    content: [{ type: "text", text: JSON.stringify(answer) }],
    isError: answer.state === "refused",
  };
}

const longest = 1_000_000;
/** MCP over standard input and output: one JSON message in each line. */
function mcp({ caller, onText, onEnd, write, end }, outside) {
  let rest = "";
  const gone = new AbortController();
  const send = (message) =>
    write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const wrong = (rpcId, code, message) =>
    send({ id: rpcId, error: { code, message } });
  async function hear(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return wrong(null, -32700, "Parse error");
    }
    if (typeof message?.method !== "string") return;
    if (message.id === undefined) return; // a notification wants no answer
    try {
      send({
        id: message.id,
        result: await answerMcp(message, caller, outside, gone.signal),
      });
    } catch (error) {
      wrong(
        message.id,
        error.rpc ?? -32603,
        error.rpc ? error.message : "Internal error",
      );
    }
  }
  onText((text) => {
    const lines = (rest + text).split("\n");
    rest = lines.pop();
    if (rest.length > longest) return end(2);
    for (const line of lines) if (line.trim()) hear(line);
  });
  onEnd(() => {
    gone.abort();
    end(0);
  });
}

/**
 * One call of the messenger. connection: { caller, args, onText(listener),
 * onEnd(listener), write(text), end(code) }. The caller comes from the system.
 * "door" in platform.js gives such connections.
 */
async function serve(connection, outside) {
  const { args, write, end } = connection;
  if (args.length === 1 && args[0] === "mcp") return mcp(connection, outside);
  try {
    await command(connection, outside);
  } catch {
    write("Isaac couldn’t answer.\n");
    end(1);
  }
}

module.exports = { serve };
