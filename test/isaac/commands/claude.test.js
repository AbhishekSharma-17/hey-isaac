const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { machine } = require("./machine");

// A pretend Claude Code that speaks the same language on its input and output.
// The job says what it does: "ask <command>", "edit <file>", "raw <json>", …
const claude = `
if (process.argv.includes("auth")) process.exit(0);
const fs = require("fs");
const log = (x) => fs.appendFileSync(process.env.HOME + "/claude.log", JSON.stringify(x) + "\\n");
const say = (x) => console.log(JSON.stringify({ session_id: "s-1", ...x }));
log({ args: process.argv.slice(2), env: Object.keys(process.env), cwd: process.cwd() });
const finish = (result, more) => say({ type: "result", subtype: "success", is_error: false, result, ...more });
const ask = (tool_name, input, request_id = "q1") =>
  say({ type: "control_request", request_id, request: { subtype: "can_use_tool", tool_name, input } });
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  log(m);
  if (m.type === "control_response") return finish("Answer: " + m.response.response?.behavior);
  if (m.type !== "user") return;
  const [, , word, rest = ""] = m.message.content.match(/^(Your job:\\n)(\\w+) ?([^]*)$/);
  say({ type: "system", subtype: "init" });
  say({ type: "assistant", message: { content: [{ type: "text", text: "Looking around" }, { type: "tool_use", name: "Read", input: { file_path: "cart.js" } }] } });
  if (word === "ask") ask("Bash", { command: rest, description: "Runs it" });
  else if (word === "edit") ask("Edit", { file_path: rest, old_string: "a", new_string: "b" });
  else if (word === "raw") console.log(rest);
  else if (word === "cancel") { ask("Bash", { command: "ls" }, "q2"); ask("Bash", { command: "pwd" }, "q3"); say({ type: "control_cancel_request", request_id: "q3" }); }
  else if (word === "die") process.exit(1);
  else if (word === "screen") finish("Built it.\\nSCREEN: Click Pay and say what appears");
  else finish("Did " + word);
});`;
const at = async (t, options) => {
  const m = machine(t, { tools: { claude }, ...options });
  await m.commands.allow(m.shop);
  const log = () =>
    fs
      .readFileSync(path.join(m.home, "claude.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
  const asked = () =>
    m.gate.calls.filter(([f]) => f === "ask").map(([, question]) => question);
  return { ...m, asked, log };
};

test("CMD-15 starts the user's own Claude Code in the mode that asks", async (t) => {
  process.env.ANTHROPIC_API_KEY = "x";
  t.after(() => delete process.env.ANTHROPIC_API_KEY);
  const m = await at(t);
  const result = await m.run("claude", ["fix the cart"]);
  assert.equal(result.judged.kind, "changes");
  assert.equal(result.status, "done", JSON.stringify(result));
  assert.equal(result.data.output, "Did fix");
  const [{ args, env, cwd }, ...messages] = m.log();
  assert.equal(cwd, m.shop);
  assert.ok(!env.includes("ANTHROPIC_API_KEY"));
  for (const word of [
    "--permission-mode=default",
    "--setting-sources=",
    "--safe-mode",
    "--strict-mcp-config",
    "--no-chrome",
  ])
    assert.ok(args.includes(word), word);
  assert.ok(!args.join(" ").includes("fix the cart"));
  const { permissions, disableAllHooks } = JSON.parse(
    args.find((a) => a.startsWith("--settings=")).slice(11),
  );
  assert.ok(disableAllHooks && permissions.ask.includes("Bash"));
  assert.equal(permissions.allow, undefined);
  assert.equal(messages[1].message.content, "Your job:\nfix the cart");
});

test("CMD-15 leaves the one question about a job to the gate", async (t) => {
  const m = await at(t);
  await m.run("claude", ["one"]);
  assert.deepEqual(m.asked(), []);
});

test("CMD-16 shows each permission with the exact command, and what it is doing", async (t) => {
  const m = await at(t, {
    answer: (q) => (q.content === "npm publish" ? "no" : "yes"),
  });
  assert.equal(
    (await m.run("claude", ["ask npm test"])).data.output,
    "Answer: allow",
  );
  assert.equal(
    (await m.run("claude", ["ask npm publish"])).data.output,
    "Answer: deny",
  );
  assert.equal(
    (await m.run("claude", ["edit a.js"])).data.output,
    "Answer: allow",
  );
  const [first, , edit] = m.asked();
  assert.equal(first.kind, "code_ask");
  assert.equal(first.content, "npm test");
  assert.equal(first.offers, undefined, "never for longer");
  assert.match(edit.content, /"new_string": "b"/);
  assert.ok(m.lines.includes("Claude Code: Looking around"));
  assert.ok(m.lines.includes("Claude Code: Read cart.js"));
  const answer = m.log().find((l) => l.type === "control_response");
  assert.deepEqual(answer.response.response.updatedInput.command, "npm test");
});

test("CMD-16 says no by itself to what Isaac never runs or can't read", async (t) => {
  const m = await at(t);
  const jobs = [
    "ask hey-isaac do it",
    "ask sudo ls",
    "ask cat .env",
    "ask claude -p x",
    'raw {"type":"control_request","request_id":"q","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls \\u202e"}}}',
    "edit ../../data/Isaac/commands.json",
    'raw {"type":"control_request","request_id":"q","request":{"subtype":"can_use_tool"}}',
    'raw {"type":"control_request","request_id":"q","request":{"subtype":"other"}}',
  ];
  for (const job of jobs) {
    const { data, status } = await m.run("claude", [job]);
    assert.equal(status, "done", job);
    assert.match(data.output, /Answer: (?:deny|undefined)/, job);
  }
  assert.deepEqual(
    m.asked().map((q) => q.kind),
    [],
  );
  // Any tool that takes a command, not only Bash.
  const other = {
    ...{ type: "control_request", request_id: "q" },
    request: {
      ...{ subtype: "can_use_tool", tool_name: "Monitor" },
      input: { command: "sudo -s" },
    },
  };
  const { data } = await m.run("claude", ["raw " + JSON.stringify(other)]);
  assert.match(data.output, /deny/);
  await m.run("claude", ["cancel"]);
  assert.equal(m.asked().filter((q) => q.content === "pwd").length, 0);
});

test("CMD-16 continues the same conversation in the same task", async (t) => {
  const m = await at(t);
  await m.run("claude", ["one"]);
  await m.run("claude", ["two"]);
  const starts = m.log().filter((l) => l.args);
  assert.ok(!starts[0].args.some((a) => a.startsWith("--resume")));
  assert.ok(starts[1].args.includes("--resume=s-1"));
});

test("CMD-15 an early end is never called done", async (t) => {
  const m = await at(t);
  const result = await m.run("claude", ["die"]);
  assert.equal(result.status, "unsure");
  assert.match(result.message, /already changed/);
});

test(
  "CMD-15 a text that maybe went in only by half ends the job",
  { timeout: 20_000 },
  async (t) => {
    for (const name of ["write", "end"]) {
      const m = await at(t);
      const { program } = m.computer;
      program[name] = async () => ({ status: "unsure" });
      const stops = [];
      const { stop } = program;
      program.stop = (run) => (stops.push(run), stop(run));
      const { status } = await m.run("claude", ["fix it"]);
      assert.equal(stops.length > 0, true, name);
      // At the end the answer is already here.
      assert.equal(status, name === "end" ? "done" : "unsure");
    }
  },
);

test("OUT-9 a request from outside can't start Claude Code, and it names screen steps", async (t) => {
  const m = await at(t);
  const { data } = await m.run("claude", ["screen"]);
  assert.equal(data.screenStep, "Click Pay and say what appears");
  m.change({ from: "tool", caller: "Other" });
  const count = m.computer.starts.length;
  assert.equal((await m.run("claude", ["one"])).status, "refused");
  assert.equal((await m.run("claude", ["-p", "one"])).status, "refused");
  m.change(null);
  assert.equal((await m.run("claude", ["two"])).status, "refused", "no task");
  assert.equal(m.computer.starts.length, count);
});
