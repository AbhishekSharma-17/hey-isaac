const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { serve } = require("../../../app/isaac/outside/door");
const { pretend } = require("../pretend/part");

const caller = {
  app: "Demo",
  path: "/Applications/Demo.app",
  signedBy: "TEAM1",
  pid: 5,
  parents: [{ pid: 1, path: "/sbin/launchd" }],
  runner: false,
};
/** One call of the messenger: { out(), code, say(text) }. */
function call(args, answers) {
  const outside = pretend("outside", answers);
  let out = "";
  let hear = () => {};
  let leave;
  let finish;
  const code = new Promise((resolve) => (finish = resolve));
  serve(
    {
      caller,
      args,
      onText: (f) => (hear = f),
      onEnd: (f) => (leave = f),
      write: (text) => (out += text),
      end: finish,
    },
    outside,
  );
  return {
    calls: outside.calls,
    code,
    leave: () => leave(),
    out: () => out,
    say: (t) => hear(t),
  };
}

test("OUT-1 hey-isaac hands over the request, waits, and ends with a clear code", async () => {
  const done = { taskId: "t1", state: "done", result: "Total 42" };
  const running = { taskId: "t1", state: "running" };
  const a = call(["Open the shop"], { do: running, status: done });
  assert.equal(await a.code, 0);
  assert.equal(a.out(), "Done.\nTotal 42\n");
  const [, { signal, ...given }] = a.calls[0];
  assert.deepEqual(given, {
    ...{ text: "Open the shop", taskId: undefined, wait: true, caller },
  });
  assert.equal(signal.aborted, false);
  const json = call(["--json", "Open the shop"], { do: done });
  await json.code;
  assert.deepEqual(JSON.parse(json.out()), done);
  const ends = [
    [
      ["x"],
      { do: { taskId: "t1", state: "failed", failedStep: 2 } },
      1,
      /Not done\.\nStep 2/,
    ],
    [["x"], { do: { state: "refused" } }, 3, /^Refused\.\n$/],
    [
      ["x"],
      { do: { state: "refused", reason: "another question is open" } },
      3,
      /^Refused: another question is open\. Try again later\.\n$/,
    ],
    [["--no-wait", "x"], { do: running }, 5, /Its id is t1/],
    [
      ["status", "t1", "--no-wait"],
      { status: { taskId: "t1", state: "waiting_for_person" } },
      5,
      /person/,
    ],
    [
      ["stop", "t1"],
      { stop: { taskId: "t1", state: "stopped" } },
      4,
      /Stopped/,
    ],
    [[], {}, 2, /Use:/],
    [["two", "words"], {}, 2, /Use:/],
    [["--run"], {}, 2, /Use:/],
    [["status"], {}, 2, /Use:/],
  ];
  for (const [args, answers, code, text] of ends) {
    const c = call(args, answers);
    assert.equal(await c.code, code, args.join(" "));
    assert.match(c.out(), text);
  }
  const broken = call(["x"], {
    do: () => {
      throw Error("secret");
    },
  });
  assert.equal(await broken.code, 1);
  assert.doesNotMatch(broken.out(), /secret/);
});

test("OUT-8 a messenger that leaves tells it, on the command line and over MCP", async () => {
  for (const args of [["x"], ["mcp"]]) {
    const c = call(args, { do: () => new Promise(() => {}) });
    if (args[0] === "mcp")
      c.say(
        JSON.stringify({
          ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
          params: { name: "isaac_do", arguments: { task: "x" } },
        }) + "\n",
      );
    while (!c.calls.length) await new Promise(setImmediate);
    const { signal } = c.calls[0][1];
    assert.equal(signal.aborted, false);
    c.leave();
    assert.equal(signal.aborted, true);
  }
});

test("OUT-2 speaks MCP with three tools", async () => {
  const c = call(["mcp"], {
    do: { taskId: "t1", state: "done" },
    status: { state: "refused" },
    stop: { taskId: "t1", state: "stopped" },
  });
  const ask = async (method, params) => {
    const before = c.out().length;
    const line =
      JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n";
    c.say(line.slice(0, 9));
    c.say(line.slice(9));
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    return JSON.parse(c.out().slice(before) || "null");
  };
  const { result } = await ask("initialize", { protocolVersion: "2025-03-26" });
  assert.equal(result.protocolVersion, "2025-03-26");
  const before = c.out();
  c.say('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  assert.equal(c.out(), before, "a notification gets no answer");
  const { result: list } = await ask("tools/list");
  assert.deepEqual(
    list.tools.map((t) => t.name),
    ["isaac_do", "isaac_status", "isaac_stop"],
  );
  const done = await ask("tools/call", {
    name: "isaac_do",
    arguments: { task: "Click Pay" },
  });
  assert.deepEqual(JSON.parse(done.result.content[0].text), {
    taskId: "t1",
    state: "done",
  });
  const [action, { signal, ...given }] = c.calls[0];
  assert.deepEqual(
    [action, given],
    ["do", { text: "Click Pay", wait: true, caller }],
  );
  assert.equal(signal.aborted, false);
  const status = await ask("tools/call", {
    name: "isaac_status",
    arguments: { taskId: "t2" },
  });
  assert.equal(status.result.isError, true);
  await ask("tools/call", { name: "isaac_stop", arguments: { taskId: "t1" } });
  assert.equal(c.calls.at(-1)[0], "stop");
  assert.equal(
    (await ask("tools/call", { name: "answer", arguments: {} })).error.code,
    -32602,
  );
  assert.equal(
    (await ask("tools/call", { name: "isaac_do", arguments: {} })).error.code,
    -32602,
  );
  assert.equal((await ask("resources/list")).error.code, -32601);
  c.say("{\n");
  assert.match(c.out(), /Parse error/);
});

test("OUT-3 the skill says when to call Isaac, how, and what comes back", () => {
  const file = path.join(
    __dirname,
    "../../../app/isaac/outside/skill/SKILL.md",
  );
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^---\nname: isaac\ndescription: .+\n---\n/);
  for (const word of [
    "isaac_do",
    "isaac_status",
    "isaac_stop",
    "hey-isaac",
    "waiting_for_person",
    "refused",
    "failedStep",
  ])
    assert.ok(text.includes(word), word);
});

test("OUT-4 the code for the messenger holds no key, no model and no way to the computer", () => {
  const text = fs.readFileSync(
    require.resolve("../../../app/isaac/outside/door"),
    "utf8",
  );
  assert.doesNotMatch(text, /require\(/);
});
