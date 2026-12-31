// The browser beside the work on the screen, with the real Tasks, Eyes and gate:
// neither gets into the other's way. And what a browser task may not carry out.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createEyes } = require("../../../app/isaac/eyes");
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");
const { joined, refOf, step } = require("./joined");
const { control, pretendBrowser } = require("./pretend-browser");

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const forever = new Promise(() => {});
const browse = (address) => step("browse", { input: { address } });
const isIn = (where, w, words) =>
  w.rounds.some((r) => r.request.includes(words) && r.view?.where === where);

test("CTL-12 a task that replaces the one on the screen waits for the browser too", async (t) => {
  const { browser } = pretendBrowser();
  let isFirstOver = false;
  let sorts = { kind: "queue", place: "screen" };
  const w = joined({
    browser,
    decide: (questions) =>
      questions.map(({ name }) => ({
        name,
        confidence: 0.95,
        value: { drops: "none", task: "none", ...sorts }[name] ?? "none",
      })),
    think: async ({ request, view }) => {
      if (request.includes("letter")) return forever;
      if (view?.where !== "browser") return { steps: [browse("mouse")] };
      if (request.includes("keyboard")) return { text: "Keyboard found." };
      return isFirstOver
        ? { text: "Mouse found." }
        : { steps: [step("scroll", { input: { down: 5 } })] };
    },
  });
  t.after(w.end);
  w.type("Look for a mouse");
  await w.until("the browser", () => isIn("browser", w, "mouse"));
  w.type("Write a letter");
  await w.until("the screen", () => isIn("screen", w, "letter"));
  sorts = { kind: "replace", place: "browser", task: "0", drops: "yes" };
  w.type("Look for a keyboard instead");
  await w.until("the change", () => w.task("letter").state === "stopped");
  await later(150);
  assert.equal(isIn("browser", w, "keyboard"), false);
  assert.match(w.said(), /Another task is using Isaac’s browser/);
  isFirstOver = true;
  await w.until("both", () => w.said().includes("Keyboard found"));
});

test("CTL-1 changing the browser task lets go of no key of the task on the screen", async (t) => {
  const { browser } = pretendBrowser();
  const w = joined({
    browser,
    think: async ({ request, view }) =>
      request.includes("mouse") && view?.where !== "browser"
        ? { steps: [browse("mouse")] }
        : { steps: [step("wait", { input: { seconds: 3 } })] },
  });
  t.after(w.end);
  w.type("Look for a mouse");
  await w.until("the browser", () => isIn("browser", w, "mouse"));
  w.type("Write a letter");
  await w.until("the screen", () => isIn("screen", w, "letter"));
  await later(100);
  const letGo = () => w.mac.calls.filter(([n]) => n === "releaseAll").length;
  const before = letGo();
  await w.tasks.edit(w.task("mouse").id, { change: "a keyboard instead" });
  await w.tasks.stop("list", w.task("mouse").id);
  await later(50);
  assert.equal(letGo(), before);
  // On the screen it stays as it was.
  await w.tasks.edit(w.task("letter").id, { change: "a short one" });
  await later(50);
  assert.equal(letGo(), before + 1);
});

const shop = "https://shop.example/";
const popUp = () => ({
  [shop]: [control("button", "Close"), control("button", "Join now")],
});

test("EYE-6 what is said while Isaac’s own browser has the keyboard is about its page", async (t) => {
  const { browser, now } = pretendBrowser(popUp(), {
    url: shop,
    shown: "front",
  });
  const w = joined({
    browser,
    think: async ({ view }, round) =>
      round === 1
        ? {
            steps: [
              step("press", { ref: refOf(view, "Close"), words: "Close" }),
            ],
          }
        : { text: "Closed." },
  });
  t.after(w.end);
  w.type("Close this pop-up");
  await w.until("the answer", () => w.said().includes("Closed."));
  assert.deepEqual(
    w.rounds.map((r) => r.view.where),
    ["browser", "browser"],
  );
  assert.equal(now.did[0].do, "click");
});

test("EYE-6 from the browser a task gets to an app, and doesn’t go back by itself", async (t) => {
  const { browser } = pretendBrowser(popUp(), { url: shop, shown: "front" });
  const w = joined({
    browser,
    think: async ({ view }) =>
      view.where === "browser"
        ? { steps: [step("open_app", { input: { app: "Demo" } })] }
        : { text: "It is open." },
  });
  t.after(w.end);
  w.type("Look what my notes say about the trip and tell me");
  await w.until("the answer", () => w.said().includes("It is open."));
  assert.deepEqual(
    w.rounds.map((r) => r.view.where),
    ["browser", "screen"],
  );
});

test("EYE-6 a picture of the screen says that the browser is open, and one step leads there and back", async (t) => {
  const { browser } = pretendBrowser(popUp(), { url: shop, shown: "behind" });
  const w = joined({
    browser,
    think: async (_, round) =>
      [
        { steps: [step("look_at_browser")] },
        { steps: [step("look_at_screen")] },
        { text: "Seen both." },
      ][round - 1],
  });
  t.after(w.end);
  w.type("What is in this window and on my screen");
  await w.until("the answer", () => w.said().includes("Seen both."));
  assert.deepEqual(
    w.rounds.map((r) => r.view.where),
    ["screen", "browser", "screen"],
  );
  assert.deepEqual(w.rounds[0].view.own, { title: "Page", page: shop });
  assert.equal(w.rounds[1].view.own, undefined);
  assert.equal(w.asked.length, 0);
});

test("EYE-6 a hidden browser is neither told nor offered", async (t) => {
  const { browser } = pretendBrowser(popUp(), { url: shop });
  const w = joined({ browser, think: async () => ({ text: "Fine." }) });
  t.after(w.end);
  w.type("How does it look today");
  await w.until("the answer", () => w.said().includes("Fine."));
  assert.equal(w.rounds[0].view.own, undefined);
  assert.equal(w.rounds[0].view.where, "screen");
});

test("SHW-4 a mark in the page of Isaac’s browser lies where the window is", async () => {
  const { browser, now } = pretendBrowser(popUp(), {
    url: shop,
    shown: "behind",
  });
  const eyes = createEyes({
    computer: computer({}),
    gate: pretend("gate", {}),
    store: { get: () => undefined, set: async () => ({ ok: true }) },
    browser,
    settleMs: 0,
    pixels: () => ({ width: 1, height: 1, data: Buffer.alloc(4) }),
  });
  await eyes.capture();
  const { frameId, controls } = await eyes.capture({ where: "browser" });
  const target = { tool: "box", ref: 1, words: "Close" };
  const { place } = await eyes.find(target, frameId, "show");
  const { x, y, w, h } = controls[0];
  assert.deepEqual(place, { x: x + 200, y: y + 150, w, h, frameId });
  assert.deepEqual(await eyes.same(frameId, [place]), [true]);
  // A click still needs to say that it means the page.
  assert.equal((await eyes.find(target, frameId, "act")).none, "unsure");
  now.shown = undefined;
  assert.equal((await eyes.find(target, frameId, "show")).none, "offscreen");
  assert.deepEqual(await eyes.same(frameId, [place]), [false]);
});

test("EYE-7 looks at the browser don't use up the pictures of the screen, or the other way round", async () => {
  const { browser } = pretendBrowser(
    { "https://a.example/": [control("button", "Next")] },
    { url: "https://a.example/" },
  );
  const eyes = createEyes({
    computer: computer({
      controls: [
        { ref: "c", role: "button", name: "OK", x: 9, y: 9, w: 60, h: 20 },
      ],
    }),
    gate: pretend("gate", { ask: { answer: "yes" } }),
    store: pretend("personal", { get: () => ({ "test.demo": "yes" }) }),
    browser,
    settleMs: 0,
    pixels: () => ({ width: 1, height: 1, data: Buffer.alloc(4) }),
  });
  const look = async (where, times) => {
    const seen = [];
    for (let i = 0; i < times; i++) seen.push(await eyes.capture({ where }));
    return seen.map((v) => v.frameId);
  };
  const on = async (where, frameId) =>
    (await eyes.find({ ref: 1 }, frameId, "act", where)).none ?? "found";
  const [screen] = await look("screen", 1);
  const pages = await look("browser", 9);
  assert.equal(await on("screen", screen), "found");
  assert.equal(await on("browser", pages.at(-1)), "found");
  await look("screen", 8);
  assert.equal(await on("browser", pages.at(-1)), "found");
  assert.equal(await on("screen", screen), "unsure"); // the ninth, as ever
});

/** A browser task with one step on a page. -> what was asked and done. */
async function carrying(t, make, { request, shows } = {}) {
  const url = "https://shop.example/a";
  const { browser, now } = pretendBrowser({
    [url]: [control("text box", "Notes"), control("search box", "Search")],
  });
  let last;
  const w = joined({
    browser,
    ...shows,
    answer: () => "no",
    think(input, round) {
      last = input.last;
      if (round === 1) return { steps: [browse(url)] };
      return round === 2
        ? { steps: [make(input.view)] }
        : { text: "Finished." };
    },
  });
  t.after(w.end);
  w.type(request ?? `Look at ${url}`);
  await w.until("the end", () =>
    ["done", "failed", "paused"].includes(w.task(url)?.state),
  );
  return { asked: w.asked, did: now.did.slice(1), last, calls: w.mac.calls, w };
}

test("WEB-5 what a file, a person or a command said asks before it goes into a page, an address or a search", async (t) => {
  const found = "Anna Weber, anna@mail.example"; // as find_person gives it
  for (const [make, kind] of [
    [(v) => step("fill", { ref: refOf(v, "Notes"), text: found }), "send"],
    [(v) => step("fill", { ref: refOf(v, "Search"), text: found }), "send"],
    [() => browse(found), "send"],
    [() => browse("https://shop.example/?to=anna"), "address"],
  ]) {
    const { asked, did } = await carrying(t, make);
    assert.deepEqual(
      asked.map((a) => a.kind),
      [kind],
    );
    assert.match(asked[0].content, /anna/i);
    assert.deepEqual(did, []);
  }
});

test("WEB-5 nothing goes along with the user's words, and only a search may have others", async (t) => {
  const request = "Look at https://shop.example/a for Anna Berger, a blue door";
  const fill = (name, text) => (v) =>
    step("fill", { ref: refOf(v, name), text });
  const tags = String.fromCodePoint(
    ...[..."IBAN"].map((c) => 0xe0000 + c.charCodeAt()),
  );
  for (const [text, isSearch] of [
    ["look " + tags],
    [" \t\t \t  \t "],
    [" "],
    ["blue  door"],
    ["door 0151 2345678"], // whose number is that?
    // Nobody but the site they named gets these.
    ["look .... . -.- / ---.. !!?? $€", true],
    ["\u{1d41b}lue door", true],
    ["bLue dOor", true],
  ])
    for (const make of [
      fill("Notes", text),
      ...(isSearch ? [] : [fill("Search", text)]),
      ...(text.trim() && !isSearch ? [() => browse(text)] : []),
    ]) {
      const { asked, did } = await carrying(t, make, { request });
      assert.deepEqual(
        asked.map((a) => a.kind),
        ["send"],
        JSON.stringify(text),
      );
      assert.equal(asked[0].content.trim(), text.trim());
      assert.deepEqual(did, []);
    }
  for (const [name, count] of [
    ["Notes", 1],
    ["Search", 0],
  ]) {
    const mixed = fill(name, "blue Berger reviews");
    const { asked } = await carrying(t, mixed, { request });
    assert.equal(asked.length, count, name);
  }
  for (const make of [fill("Notes", "Anna Berger"), fill("Notes", "")]) {
    const { asked, did } = await carrying(t, make, { request });
    assert.deepEqual([asked, did.length], [[], 1]);
  }
});

test("WEB-5 the user's own words go in without a question, and others show where they go", async (t) => {
  const request = "Write blue door on https://shop.example/a";
  const own = await carrying(
    t,
    (v) => step("fill", { ref: refOf(v, "Notes"), text: "blue door" }),
    { request },
  );
  assert.deepEqual(own.asked, []);
  assert.equal(own.did[0].do, "fill");
  const { asked } = await carrying(
    t,
    (v) => step("fill", { ref: refOf(v, "Notes"), text: "red door" }),
    { request },
  );
  const [{ target, content, answers }] = asked;
  assert.deepEqual(
    [target, content, answers],
    ["shop.example", "red door", "click_or_voice"],
  );
});

test("WEB-5 no clipboard and no single letters there, and the task stays in the browser", async (t) => {
  for (const make of [
    () => step("clipboard", { input: { do: "read" } }),
    () => step("press_keys", { text: "a" }),
    () => step("press_keys", { text: "primary+v" }),
  ]) {
    const { asked, did, last, calls, w } = await carrying(t, make, {
      shows: {
        clipboard: { text: "private", secret: false, copiedFrom: null },
      },
    });
    assert.deepEqual([asked, did], [[], []]);
    assert.match(last, /refused|failed/);
    assert.ok(!calls.some(([name]) => name === "clipboard.read"));
    assert.equal(w.rounds.at(-1).view.where, "browser");
  }
});

test("WEB-7 every step brings along the question if it may still happen", async (t) => {
  const { browser, now } = pretendBrowser();
  const given = [];
  const w = joined({
    browser: {
      ...browser,
      act(step, more) {
        given.push(more);
        return browser.act(step);
      },
    },
    think: async (_input, round) =>
      round === 1 ? { steps: [browse("a mouse")] } : forever,
  });
  t.after(w.end);
  w.type("Look for a mouse");
  await w.until("the page", () => now.did.length && w.rounds.length > 1);
  const [{ may, isOver }] = given;
  assert.deepEqual([may(), isOver()], [false, false]); // the step is over
  await w.tasks.pause("button");
  assert.equal(isOver(), true);
});

test("WEB-2 a text in a page is taken back there", async (t) => {
  const url = "https://shop.example/a";
  const { browser, now } = pretendBrowser({
    [url]: [control("text box", "Notes")],
  });
  let undoId;
  const w = joined({
    browser,
    think: async ({ request, view }, round) => {
      if (request.includes("letter"))
        return { steps: [step("wait", { input: { seconds: 0.1 } })] };
      if (round === 1) return { steps: [browse(url)] };
      return undoId
        ? { text: "Finished." }
        : {
            steps: [
              step("fill", { ref: refOf(view, "Notes"), text: "blue door" }),
            ],
          };
    },
  });
  t.after(w.end);
  const { perform } = w.gate;
  w.gate.perform = async (given) => {
    const result = await perform(given);
    undoId ??= result.undoId;
    return result;
  };
  w.type(`Write blue door on ${url}`);
  await w.until("the text", () => w.said().includes("Finished."));
  assert.equal((await w.gate.undo(undoId)).status, "done");
  assert.deepEqual(
    now.did.filter((d) => d.do === "fill").map((d) => d.text),
    ["blue door", ""],
  );
  assert.ok(!w.mac.calls.some(([name]) => name === "setText"));
});

test("CMD-13 WEB-2 a task that waits for its command stays in the browser", async (t) => {
  const { browser } = pretendBrowser();
  const w = joined({
    browser,
    commands: {
      judge: { kind: "reads", says: "It reads.", remember: false },
      run: (_command, { taskId }) => {
        const over = { status: "done", message: "It is over", ms: 9 };
        setTimeout(() => w.commands.tell("ended", taskId, over), 400);
        return { status: "running", message: "It runs beside.", ms: 1 };
      },
    },
    think: async ({ last }, round) => {
      if (round === 1) return { steps: [browse("mouse")] };
      if (round === 2)
        return {
          steps: [
            step("run_command", {
              input: { program: "ls", folder: "/", why: "To look" },
            }),
          ],
        };
      return { text: `Ready. ${last}` };
    },
  });
  t.after(w.end);
  w.type("Look for a mouse");
  await w.until("the end", () => w.said().includes("It is over"));
  assert.equal(w.rounds.at(-1).view?.where, "browser");
});
