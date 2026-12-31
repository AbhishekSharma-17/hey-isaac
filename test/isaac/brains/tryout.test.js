const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inflateSync } = require("node:zlib");
const { brainsWith, decided, input, json } = require("./services");
const { first, second } = require("../../../app/isaac/brains/drawing");

const scenes = [first(), second()];
const base64 = (picture) => Buffer.from(picture).toString("base64");
/** The size and the words of what was asked, in the OpenAI chat form. */
function look(body) {
  const parts = [body.messages.at(-1).content].flat();
  const url = parts.find((p) => p.type === "image_url")?.image_url.url;
  return {
    scene: url && scenes.find((s) => url.endsWith(base64(s.picture))),
    text: parts.find((p) => p.type === "text")?.text ?? parts[0],
  };
}
/** A model that sees well and counts in its own way. plain: it knows no tools. */
function model(place, { plain, blind, numbers = true, refuses } = {}) {
  return (body) => {
    if (refuses?.(body))
      return json({ error: { message: "unknown parameter" } }, 400);
    if (plain && body.tools) return { text: "I can't use tools." };
    const { scene, text } = look(body);
    let steps;
    if (scene) {
      if (blind) return json({ error: { message: "no images here" } }, 400);
      steps = scene.shapes.map(({ x, y }) => {
        const [px, py] = place(x, y, scene);
        return { action: "click", x: px, y: py, effect: "none" };
      });
    } else {
      const wanted = text.match(/Click (Item \w+)/)?.[1];
      const ref = Number(
        text.match(new RegExp(`(\\d+) button "${wanted}"`))?.[1] ?? 1,
      );
      steps = [{ action: "click", ref: numbers ? ref : 1, effect: "none" }];
    }
    return plain
      ? { text: "```json\n" + JSON.stringify({ act: { steps } }) + "\n```" }
      : { calls: { act: { steps } } };
  };
}
async function own(handler, more) {
  const settings = {};
  const made = await brainsWith((b, url, o) => handler(b, url, o), {
    keys: [],
    settings,
    ...more,
  });
  const { id } = await made.brains.connect({
    name: "Mine",
    address: "http://localhost:11434/v1",
  });
  settings.models = {
    fast: { connection: id, model: "new-model" },
    deep: { connection: id, model: "new-model" },
  };
  return { ...made, id };
}

test("the test pictures are real PNG files with the shapes where we say", () => {
  for (const { picture, width, height, shapes } of scenes) {
    assert.equal(picture.subarray(1, 4).toString(), "PNG");
    assert.deepEqual(
      [picture.readUInt32BE(16), picture.readUInt32BE(20)],
      [width, height],
    );
    const at = picture.indexOf("IDAT");
    const pixels = inflateSync(
      picture.subarray(at + 4, at + 4 + picture.readUInt32BE(at - 4)),
    );
    for (const s of shapes) {
      const i = s.y * (1 + width * 3) + 1 + s.x * 3;
      assert.deepEqual([...pixels.subarray(i, i + 3)], s.colour);
    }
  }
});

test("BRN-10 finds out how an unknown model counts, with about eight calls, and remembers it", async () => {
  for (const [place, x, y] of [
    [(x, y) => [x, y], 720, 450],
    [(x, y, s) => [(x / s.width) * 1000, (y / s.height) * 1000], 500, 500],
    [(x, y, s) => [x / s.width, y / s.height], 0.5, 0.5],
    [(x, y, s) => [(y / s.height) * 1000, (x / s.width) * 1000], 500, 500],
    [(x, y) => [y, x], 450, 720],
  ]) {
    let handler = model(place);
    const { brains, calls, id, folder: where } = await own((b) => handler(b));
    assert.deepEqual(await brains.test(id, "new-model", "fast"), {
      result: "ready",
      message: "Ready",
    });
    assert.ok(calls.length <= 8, `${calls.length} calls`);
    const sent = calls.length;
    await brains.test(id, "new-model", "fast");
    await brains.test(id, "new-model", "deep");
    assert.equal(calls.length, sent, "only once");
    // From now on it may use positions, in its own way.
    handler = () => ({
      calls: { act: { steps: [{ action: "click", x, y, effect: "none" }] } },
    });
    const { steps } = await brains.think("fast", input());
    assert.deepEqual([steps[0].x, steps[0].y], [720, 450]);
    assert.equal(calls.at(-1).body.reasoning_effort, "low");
    const later = await brainsWith(() => assert.fail("it is written down"), {
      folder: where,
      keys: [],
    });
    assert.equal(
      (await later.brains.test(id, "new-model", "fast")).result,
      "ready",
    );
  }
});

test("BRN-10 a model that can't see or point works by name only", async () => {
  for (const handler of [
    model(null, { blind: true }),
    model(() => [5, 5]), // it always points at the same place
    model((x, y, s) => (s === scenes[0] ? [x, y] : [y, x])), // right by chance
  ]) {
    const { brains, id } = await own(handler);
    assert.deepEqual(await brains.test(id, "new-model", "fast"), {
      result: "names_only",
      message: "Works by name only",
    });
  }
});

test("BRN-10 a model without tools answers in plain JSON", async () => {
  const { brains, id, calls } = await own(
    model((x, y) => [x, y], { plain: true }),
  );
  assert.equal((await brains.test(id, "new-model", "fast")).result, "ready");
  const reply = await brains.think("fast", input({ request: "Click Item" }));
  assert.equal(reply.steps[0].ref, 1);
  assert.equal(calls.at(-1).body.tools, undefined);
});

test("BRN-10 a slow model is called slow, and a model that picks wrong numbers can't do it", async () => {
  let now = 0;
  const good = model((x, y) => [x, y]);
  const slow = await own((b) => ((now += 6_000), good(b)), { now: () => now });
  assert.deepEqual(await slow.brains.test(slow.id, "new-model", "fast"), {
    result: "slow",
    message: "Works, but slow",
  });
  assert.equal(
    (await slow.brains.test(slow.id, "new-model", "deep")).result,
    "ready",
    "Deep may take longer",
  );
  for (const handler of [
    model((x, y) => [x, y], { numbers: false }),
    () => ({ text: "Hello!" }),
  ]) {
    const { brains, id, calls } = await own(handler);
    assert.deepEqual(await brains.test(id, "new-model", "fast"), {
      result: "cannot",
      message: "Can’t do this job",
    });
    assert.ok(calls.length <= 8);
  }
});

test("BRN-10 a model that can't be told to think less still works", async () => {
  const { brains, id, calls } = await own(
    model((x, y) => [x, y], { refuses: (b) => b.reasoning_effort }),
  );
  assert.equal((await brains.test(id, "new-model", "fast")).result, "ready");
  await brains.think("fast", input({ request: "Click Item" }));
  assert.equal(calls.at(-1).body.reasoning_effort, undefined);
});

test("BRN-10 a known family needs one good answer", async () => {
  const { brains, calls } = await brainsWith(() => ({
    calls: {
      act: {
        steps: scenes[0].shapes.map(({ x, y }) => ({
          action: "click",
          x,
          y,
          effect: "none",
        })),
      },
    },
  }));
  assert.equal(
    (await brains.test("anthropic", "claude-haiku-5-5", "fast")).result,
    "ready",
  );
  assert.equal(calls.length, 1);
  assert.ok((await brains.cost({})).usd > 0, "and its cost is booked");
});

test("BRN-10 a key, a name, a limit or the network that fails says so, and isn't remembered", async () => {
  for (const [answer, result] of [
    [() => json({}, 401), "bad_key"],
    [() => json({}, 404), "no_model"],
    [() => json({}, 429), "limit"],
    [() => Promise.reject(TypeError("fetch failed")), "offline"],
  ]) {
    let broken = true;
    const works = model((x, y) => [x, y]);
    const { brains, id } = await own((b) => (broken ? answer() : works(b)));
    const found = await brains.test(id, "new-model", "fast");
    assert.equal(found.result, result);
    assert.ok(found.message.length > 10);
    broken = false;
    assert.equal((await brains.test(id, "new-model", "fast")).result, "ready");
  }
  const { brains } = await brainsWith(() => assert.fail());
  assert.equal((await brains.test("google", "x", "fast")).result, "bad_key");
});

test("BRN-10 another key or address is tested again", async () => {
  const { brains, id, calls } = await own(model((x, y) => [x, y]));
  await brains.test(id, "new-model", "fast");
  const sent = calls.length;
  await brains.connect({
    id,
    name: "Mine",
    address: "http://localhost:9000/v1",
    anyway: true,
  });
  await brains.test(id, "new-model", "fast");
  assert.equal(calls.length, 2 * sent);
});

test("BRN-10 a decision model answers ten known questions three times", async () => {
  const right = (body, wrong) => {
    const values = { sky: true, fish: true, sum: false, ice: false };
    for (const [name, q] of Object.entries(body.questions)) {
      if (name.startsWith("pick")) {
        const wanted = q.instructions.match(/called (Item \w+)/)[1];
        values[name] = Object.entries(q.criteria).find(([, meaning]) =>
          meaning.includes(`"${wanted}"`),
        )[0];
      }
      if (name.startsWith("place"))
        values[name] =
          scenes[0].shapes.find((s) => q.instructions.includes(s.name)).x > 700;
    }
    return decided({ ...values, ...wrong });
  };
  let now = 0;
  const run = async (handler, ms = 100) => {
    const { brains, calls } = await brainsWith(
      (b) => ((now += ms), handler(b)),
      { keys: ["google"], now: () => now },
    );
    const { result } = await brains.test(
      "google",
      "gemini-decision-2",
      "decide",
    );
    return [result, calls.length];
  };
  assert.deepEqual(await run((b) => right(b)), ["ready", 3]);
  assert.deepEqual(await run((b) => right(b, { ice: true })), ["ready", 3]);
  assert.deepEqual(await run((b) => right(b, { ice: true, sum: true })), [
    "cannot",
    3,
  ]);
  assert.deepEqual(await run((b) => right(b), 900), ["slow", 3]);
  assert.deepEqual(await run(() => json({}, 500)), ["cannot", 1]);
  assert.deepEqual(await run(() => json({}, 401)), ["bad_key", 1]);
});

test("BRN-10 a model that couldn't do it is tested again when asked, and breaks nothing", async () => {
  let handler = () => ({ text: "Hello!" });
  const { brains, id } = await own((b) => handler(b));
  assert.equal((await brains.test(id, "new-model", "fast")).result, "cannot");
  assert.equal((await brains.think("fast", input())).text, "Hello!");
  handler = model((x, y) => [x, y]);
  assert.equal((await brains.test(id, "new-model", "fast")).result, "ready");
  const slow = await own(() => json({}, 504));
  const { result, message } = await slow.brains.test(slow.id, "m", "fast");
  assert.equal(result, "offline");
  assert.match(message, /too long/);
});
