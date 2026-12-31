const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../../../app/isaac/brains/gateway");
const { OpenRouter } = require("../../../app/isaac/brains/openrouter");
const {
  saveConfig,
  readKey,
  defaults,
} = require("../../../app/isaac/brains/providers");
const { endpoint } = require("../../../app/isaac/ear/local-services");

const gateway = "https://openrouter.ai/api/v1";
const speech = endpoint("whisper");
const json = (data) => Response.json(data);
const reply = (message) => json({ choices: [{ message }] });
const clip = "data:audio/wav;base64,YXVkaW8=";
let calls = 0;
const tool = (steps) =>
  reply({
    role: "assistant",
    tool_calls: [
      {
        id: "test-call-" + ++calls,
        type: "function",
        function: { name: "desktop", arguments: JSON.stringify({ steps }) },
      },
    ],
  });
function client(request, overrides = {}) {
  return new OpenRouter(
    "gateway-only",
    {
      model: defaults.openrouter,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
      ...overrides,
    },
    request,
  );
}

test("Whisper gets the audio, the gateway gets text and one fresh image after each action", async () => {
  let frames = 0;
  const events = [];
  const bot = client(
    async (url, options) => {
      assert.equal(options.redirect, "error");
      if (url === speech + "/health") return json({ status: "ok" });
      if (url === speech + "/inference") {
        assert.equal(options.headers, undefined);
        assert.equal(await options.body.get("file").text(), "audio");
        return json({ text: "Next page please." });
      }
      assert.equal(url, gateway + "/chat/completions");
      assert.equal(options.headers.Authorization, "Bearer gateway-only");
      assert(!options.body.includes("YXVkaW8="));
      assert(!options.body.includes("input_audio"));
      const { messages, model, tools } = JSON.parse(options.body);
      assert.equal(model, "openai/gpt-6.1-terra");
      assert.equal(tools[0].function.name, "desktop");
      assert.equal(messages.at(-1).content[1].image_url.url, "screen" + frames);
      if (frames === 1) {
        assert.equal(messages.at(-1).content[0].text, "Next page please");
        return tool([{ action: "scroll", effect: "none", dy: 600 }]);
      }
      assert.equal(messages.at(-2).tool_call_id, "test-call-" + calls);
      assert(!options.body.includes("screen1"));
      return reply({ content: "Done" });
    },
    {
      frame: async () => "screen" + ++frames,
      act: async (steps) => {
        events.push(steps);
      },
      done: (answer) => events.push(answer),
    },
  );
  assert.equal(bot.rate, 16000);
  await bot.voiceReady();
  await bot.ask(null, clip);
  assert.deepEqual(events, [
    [{ action: "scroll", effect: "none", dy: 600 }],
    "Done",
  ]);
  assert(!JSON.stringify(bot.history).includes("screen"));
});

test("spoken built-ins never take a screenshot or contact a service", async () => {
  const events = [];
  await client(
    async (url) => {
      assert.equal(url, speech + "/inference");
      return json({ text: "Scroll down." });
    },
    {
      frame: assert.fail,
      act: async (steps, local) => {
        events.push(steps, local);
      },
      done: () => {},
    },
  ).ask(null, clip);
  assert.deepEqual(events, [[{ action: "scroll", dy: 600 }], true]);
});

test("Stop cancels transcription and blocks tool calls that arrive after cancellation", async () => {
  for (const voice of [true, false]) {
    const bot = client(async (url, init) => {
      bot.interrupt();
      assert(init.signal.aborted);
      return voice
        ? json({ text: "Scroll down" })
        : tool([{ action: "scroll", effect: "none", dy: 600 }]);
    });
    await bot.ask(voice ? null : "Go to the end", voice ? clip : null);
  }
});

test("gateways see the scroll limits and an invalid amount blocks the entire batch", async () => {
  for (const dy of [5000, -3001, 250.5, "600", null]) {
    const errors = [],
      sent = [];
    let schema;
    await client(
      async (_, options) => {
        const { tools } = JSON.parse(options.body);
        schema =
          tools[0].function.parameters.properties.steps.items.properties.dy;
        return tool([
          { action: "press", text: "up" },
          { action: "scroll", dy },
        ]);
      },
      {
        act: (steps) => sent.push(steps),
        error: (message) => errors.push(message),
      },
    ).ask("Show me more");
    assert.deepEqual(sent, []);
    assert.match(errors[0], /Invalid scroll/);
    assert.equal(schema.type, "integer");
    assert.equal(schema.minimum, -3000);
    assert.equal(schema.maximum, 3000);
    assert.match(schema.description, /-3000 to 3000/);
  }
});

test("gateway failures surface actionable errors without falling back to another service", async () => {
  const errors = [];
  const callback = { error: (message) => errors.push(message) };
  for (const status of [401, 402, 429]) {
    await client(async () => ({ ok: false, status }), callback).ask(
      "What is this?",
    );
  }
  await client(
    async () => tool([{ action: "scroll", effect: "none", dy: 9000 }]),
    callback,
  ).ask("Show me more");
  assert.match(errors[0], /OpenRouter API key/);
  assert.match(errors[1], /credits/);
  assert.match(errors[2], /rate limit/);
  assert.match(errors[3], /Invalid scroll/);
});

test("a custom provider uses its own base URL and optional API key", async () => {
  const prefs = {
    provider: "custom",
    baseUrl: "https://gateway.example.com/compatible/v1/",
    key: "sk-gateway",
    model: "vision/model",
    preferences: "",
  };
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (key) => Buffer.from(key),
    decryptString: (secret) => secret.toString(),
  };
  const before = { routerSecret: "router-secret" };
  const config = saveConfig(before, prefs, storage, {});
  assert.equal(
    config.customBaseUrl,
    "https://gateway.example.com/compatible/v1",
  );
  assert.equal(config.routerSecret, before.routerSecret);
  assert.throws(
    () =>
      saveConfig(
        before,
        { ...prefs, baseUrl: "file:///tmp/model" },
        storage,
        {},
      ),
    /base URL/,
  );

  const local = saveConfig(
    config,
    { ...prefs, baseUrl: "http://127.0.0.1:8081/v1", key: "" },
    storage,
    {},
  );
  for (const saved of [config, local]) {
    const endpoint = saved.customBaseUrl + "/chat/completions";
    const answers = [];
    const bot = new CustomGateway(
      readKey("custom", saved, storage, {}),
      {
        model: saved.models.custom,
        baseUrl: saved.customBaseUrl,
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: assert.fail,
        error: assert.fail,
        done: (answer) => answers.push(answer),
      },
      async (url, options) => {
        assert.equal(url, endpoint);
        assert.equal(options.redirect, "error");
        assert.equal(
          options.headers.Authorization,
          saved === config ? "Bearer sk-gateway" : undefined,
        );
        const { messages, model, tools } = JSON.parse(options.body);
        assert.equal(model, "vision/model");
        assert.equal(messages.at(-1).content[1].type, "image_url");
        assert.equal(tools[0].function.name, "desktop");
        return reply({ content: "Custom model response" });
      },
    );
    await bot.ask("What is on my screen?");
    assert.deepEqual(answers, ["Custom model response"]);
  }
});
