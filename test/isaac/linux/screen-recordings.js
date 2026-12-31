// REC-5 and REC-6 with real windows: five made-up jobs that Isaac did once, saved
// from its card, and repeated after the windows moved and the pages were laid out
// anew. What was pressed is asked from the pages and from a file, never from Isaac.
const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { createSign } = require("../../../app/isaac/recordings/sign");
const { english } = require("../../../app/isaac/personal/texts");
const { act } = require("../app/walks");
const { browser } = require("./screen-people");

const NOTE = "/tmp/jobs-note.txt";
const PORT = 8002;
const LINES = ["Document", "Line Ending", "DOS / Windows (CR LF)"];
const count = {
  repeats: 0,
  repeatRequests: 0,
  questions: 0,
  changes: 0,
  changeRequests: 0,
};

// How the pages look now. odd: what the maker of the page has changed.
const site = { isMoved: false, odd: false, did: [] };
const button = (name, more = "") => `<button ${more}>${name}</button>`;
const box = (name) =>
  `<p><label>${name} <input aria-label="${name}"></label></p>`;
const inserts = {
  invoice: () => [
    box("Month"),
    box("Customer"),
    button(site.odd ? "Make it" : "Create", `data-then="Invoice created"`),
  ],
  // Something unexpected lies over the page, and nothing below it can be used.
  booking: () => [
    button("New booking", `id=new`),
    `<section id=panel hidden>${box("Guest")}${button("Reserve", `data-then="Table reserved"`)}</section>
     <dialog id=news aria-label="What is new"><p>We have a new look.</p>${button("Later", `id=later`)}</dialog>`,
  ],
  people: () => [
    box("Message"),
    ...["Ann Lee", "Bo Smith", "Cy Young"].map(
      (name) =>
        `<p><span>${name}</span> ${button(site.odd && name === "Bo Smith" ? "Nudge" : "Remind", `data-who="${name}" data-then="Reminder on its way"`)}</p>`,
    ),
  ],
  report: () => [
    `<p><label><input type=checkbox aria-label="Include totals"> Include totals</label></p>`,
    button("Print page"),
    button(
      site.odd ? "Build report" : "Make report",
      `data-then="Report ready"`,
    ),
  ],
  order: () => [button("Place order"), button(site.odd ? "Shut" : "Finish up")],
};
const html = (job) => {
  const parts = inserts[job]();
  const order = site.isMoved ? parts.toReversed() : parts;
  return `<!doctype html><title>${job}</title>
<body style="font:16px sans-serif;margin:${site.isMoved ? "150px 60px 0 170px" : "20px"}"><h1>The ${job} page</h1>${order.join("\n")}
<script>
const odd = ${site.odd};
if (odd && window.news) news.showModal();
const tell = (what) => fetch("/told", { method: "POST", body: JSON.stringify(what) });
for (const b of document.querySelectorAll("button")) b.onclick = () => {
  tell([b.dataset.who ?? "", b.innerText, ...[...document.querySelectorAll("input")].map((i) => i.ariaLabel + ": " + (i.type === "checkbox" ? i.checked : i.value)).sort()].filter(Boolean).join(" | "));
  if (b.id === "new") { panel.hidden = false; }
  if (b.id === "later") news.close();
  if (b.dataset.then) { const p = document.createElement("h2"); p.textContent = b.dataset.then; b.replaceWith(p); }
};
</script>`;
};
const serve = () =>
  new Promise((done) => {
    const server = createServer(async (request, response) => {
      if (request.url !== "/told") {
        response.setHeader("content-type", "text/html");
        const job = request.url.slice(1);
        return response.end(inserts[job] ? html(job) : "");
      }
      let body = "";
      for await (const part of request) body += part;
      site.did.push(JSON.parse(body));
      response.end();
    });
    server.listen(PORT, "127.0.0.1", () => done(server));
  });

/** steps: what the AI does the first time. changed, odd: which step is different, and what it does for it. */
const jobs = {
  invoice: {
    steps: [
      { action: "fill", on: "Month", text: "March" },
      { action: "fill", on: "Customer", text: "Bo Smith" },
      { action: "press", on: "Create" },
    ],
    asks: "Month",
    run: "run invoice job for April",
    first: ["Create | Customer: Bo Smith | Month: March"],
    again: ["Create | Customer: Bo Smith | Month: April"],
    changed: "4",
    odd: [{ action: "press", on: "Make it" }],
    oddly: ["Make it | Customer: Bo Smith | Month: April"],
  },
  booking: {
    steps: [
      { action: "press", on: "New booking" },
      { action: "fill", on: "Guest", text: "Ann" },
      { action: "press", on: "Reserve" },
    ],
    first: ["New booking | Guest: ", "Reserve | Guest: Ann"],
    changed: "2",
    odd: [
      { action: "press", on: "Later" },
      { action: "press", on: "New booking" },
    ],
    oddly: ["Later | Guest: ", "New booking | Guest: ", "Reserve | Guest: Ann"],
  },
  people: {
    steps: [
      { action: "fill", on: "Message", text: "Hello" },
      { action: "press", on: "Remind", near: "Bo Smith" },
    ],
    first: ["Bo Smith | Remind | Message: Hello"],
    changed: "3",
    odd: [{ action: "press", on: "Nudge" }],
    oddly: ["Bo Smith | Nudge | Message: Hello"],
  },
  report: {
    kind: "firefox",
    steps: [
      { action: "press", on: "Include totals" },
      { action: "press", on: "Make report" },
    ],
    first: ["Make report | Include totals: true"],
    changed: "3",
    odd: [{ action: "press", on: "Build report" }],
    oddly: ["Build report | Include totals: true"],
  },
  // A menu, without any button: Windows line ends, then Save.
  note: {
    steps: [
      { action: "choose_menu", input: { path: LINES } },
      { action: "choose_menu", input: { path: ["File", "Save"] } },
    ],
    first: ["Milk and bread\r\n"],
    // Its window “Find and Replace” is in front.
    changed: "2",
    odd: [
      { action: "press", on: "Close" },
      { action: "choose_menu", input: { path: LINES } },
    ],
    oddly: ["Milk and bread\r\n"],
  },
};

// Its AI presses again what the step before did.
const order = { steps: [{ action: "press", on: "Place order" }] };
const jobOf = (name) => (name === "order" ? order : jobs[name]);

/** The number the AI is shown for this control. */
function refOf(seen, on, near) {
  const line = JSON.parse(
    `"${seen
      .split("ON SCREEN")
      .at(-1)
      .replace(/"[^"]*$/, "")}"`,
  )
    .split("\n")
    .find((l) => l.includes(on) && (!near || l.includes(near)) && /\d/.test(l));
  return Number(line?.match(/\d+/)?.[0]) || null;
}
/**
 * The AI does these steps, one a round. It waits while a page is loading, and
 * does a step again that Isaac says it couldn't do.
 */
function answers(net, steps, end) {
  let left = [...steps];
  let last = null;
  net.answer = async (seen) => {
    if (last && /LAST  (?:(?!\\n).)*: failed/.test(seen))
      left = [last, ...left];
    if (!left.length) return act({ action: "done", text: end });
    const { on, near, ...rest } = left[0];
    const ref = on && refOf(seen, on, near);
    if (on && !ref) return act({ action: "wait" });
    last = left.shift();
    return act({ ...rest, ...(ref && { ref }) });
  };
}

async function open(world, name) {
  const { starts, until, computer, isaac, x } = world;
  site.server ??= await serve();
  site.did = [];
  const { kind = "chromium" } = jobOf(name);
  if (name === "note") {
    writeFileSync(NOTE, "Milk and bread\n");
    // An earlier walk said no to pictures of this editor, and that no still counts.
    await isaac.personal.set("picturesOfApps", {});
  }
  const running = await (name === "note"
    ? starts("mousepad", ["--disable-server", NOTE])
    : starts(...browser(kind, `/${name}`, PORT)));
  if (site.isMoved) {
    const win = await x("getactivewindow");
    await x("windowsize", win, 900, 640);
    await x("windowmove", win, 380, 130);
  }
  if (name === "note" && site.odd) {
    const title = () => x("getactivewindow", "getwindowname");
    const old = await title();
    await x("key", "ctrl+r"); // its window “Find and Replace”
    await until("the other window", async () => (await title()) !== old);
  }
  const { steps, odd } = jobOf(name);
  const [{ on: first }] = site.odd && name === "booking" ? odd : steps;
  await until(name, async () => {
    const seen = await computer
      .read(undefined, { max: 500, budgetMs: 2000 })
      .catch(() => null);
    if (!first)
      return name === "note" && /mousepad/i.test(seen?.app.name ?? "");
    return seen?.controls.some((c) => c.name === first);
  });
  return running;
}
const result = (name) =>
  name === "note" ? [readFileSync(NOTE, "utf8")] : site.did;

/** Runs a job. The user allows what Isaac asks. -> how often AI and user were asked */
async function runs(world, name, words, end = "done") {
  const { ask, net, until, isaac, page, clickIn, pause } = world;
  const before = net.calls.length;
  const old = isaac.tasks.list().at(-1)?.id;
  const question = page("question.html");
  let questions = 0;
  await ask(words);
  const now = () => isaac.tasks.list().at(-1);
  await until(
    `the end of ${name}`,
    async () => {
      if (question.isThere()) {
        questions++;
        await pause(600); // before that it can't be pressed
        await clickIn("question.html", "#yes");
        await question.closes();
      }
      return now()?.id !== old && /done|failed|paused/.test(now()?.state);
    },
    40_000,
  );
  assert.equal(now().state, end, JSON.stringify(now()));
  return { requests: net.calls.length - before, questions };
}

const each = (say, walk) =>
  Object.fromEntries(
    Object.entries(jobs).map(([name, job]) => [
      say(name),
      (world) => walk(world, name, job),
    ]),
  );

const recordings = {
  ...each(
    (name) => `REC-8 ${name}: done once by Isaac and saved from its card`,
    async (world, name, job) => {
      const { net, page, clickIn, isaac, keep, until } = world;
      const settings = page("settings.html");
      const running = await open(world, name);
      answers(net, job.steps, "It is done.");
      const { questions } = await runs(
        world,
        name,
        `Please do the ${name} work`,
      );
      job.questions = questions;
      assert.deepEqual(result(name), job.first);
      await world.bar.sees("Save the steps");
      if (name === "invoice") {
        await world.pause(400); // only for the picture: it fades in
        await keep("recordings-card");
      }
      await clickIn("pill.html", ".short .link");
      await settings.opens();
      await settings.sees("New recording");
      await settings.js(
        `(() => { const name = document.querySelector("#content .field"); name.value = "${name} job"; name.dispatchEvent(new Event("input")); })()`,
      );
      if (job.asks) await settings.press("Asks each time");
      if (name === "invoice") await keep("recordings-page");
      await settings.press("Save recording");
      await until("the recording", () =>
        isaac.personal.recordings().some((r) => r.name === `${name} job`),
      );
      settings.find().close();
      running.kill();
    },
  ),
  ...each(
    (name) =>
      `REC-5 REC-7 ${name}: repeated without any AI request after its window moved and changed`,
    async (world, name, job) => {
      Object.assign(site, { isMoved: true, odd: false });
      const running = await open(world, name);
      world.net.answer = () => assert.fail("The AI was asked");
      const got = await runs(world, name, job.run ?? `run ${name} job`);
      assert.deepEqual(result(name), job.again ?? job.first);
      assert.deepEqual(got, { requests: 0, questions: job.questions });
      count.repeats++;
      count.repeatRequests += got.requests;
      count.questions += got.questions;
      running.kill();
    },
  ),
  ...each(
    (name) =>
      `REC-6 ${name}: the AI gets only the step that changed, and nothing wrong is pressed`,
    async (world, name, job) => {
      Object.assign(site, { isMoved: true, odd: true });
      const running = await open(world, name);
      answers(world.net, job.odd, "This step is done.");
      const before = world.net.calls.length;
      const got = await runs(world, name, job.run ?? `run ${name} job`);
      assert.deepEqual(result(name), job.oddly);
      for (const { text } of world.net.calls.slice(before))
        assert.equal(text.match(/STEP  (\d+) of/)?.[1], job.changed);
      // One for each thing the AI did, and at most one to say that it's done.
      const more = got.requests - job.odd.length;
      assert.ok(more === 0 || more === 1, `${got.requests} requests`);
      count.changes++;
      count.changeRequests += got.requests;
      if (name === "invoice") {
        await world.bar.sees("Press “Create” → Press “Make it”");
        // Pause and Stop go away with the task, also under an open offer.
        await world.until(
          "no Pause",
          () => !world.page("pause.html").isThere(),
        );
        for (const mode of ["light", "dark"]) {
          await world.isaac.personal.set("mode", mode);
          await world.pause(700); // only for the picture: it fades in
          await world.keep(`recordings-update-${mode}`);
        }
      }
      running.kill();
    },
  ),

  async "REC-6 CTL-16 the AI can’t do again what the step before did"(world) {
    const { isaac, net } = world;
    // The app and the window are those of a job that was really done.
    const { steps, ...rest } = isaac.personal
      .recordings()
      .find((r) => r.name === "invoice job");
    const mine = JSON.parse(
      JSON.stringify([steps[0], steps.at(-1), steps.at(-1)]).replaceAll(
        "invoice",
        "order",
      ),
    ).map(({ expect, ...step }, i) => ({ ...step, id: String(i + 1) }));
    const named = (step, name, more) => ({
      ...step,
      label: `Press “${name}”`,
      target: { role: "button", name },
      ...more,
    });
    const { error } = await isaac.personal.saveRecording({
      ...rest,
      id: "r-0000000f",
      name: "order job",
      inputs: [],
      steps: [
        mine[0],
        named(mine[1], "Place order", { effect: "pay" }),
        named(mine[2], "Finish up", { effect: "none" }),
      ],
    });
    assert.equal(error, undefined);
    Object.assign(site, { isMoved: false, odd: true });
    const running = await open(world, "order");
    answers(net, order.steps, "This step is done.");
    const got = await runs(world, "order", "run order job", "paused");
    assert.deepEqual(site.did, ["Place order"]);
    assert.deepEqual(got, { requests: 1, questions: 1 });
    await world.bar.sees("already done");
    await world.ask("stop");
    running.kill();
  },

  async "REC-1 the red sign lies above other windows, and a real click on Finish ends it"(
    world,
  ) {
    const { clickIn, keep, page, pause, until } = world;
    const told = [];
    const sign = createSign({ everywhere: () => {}, tr: english });
    const act = (name) => () => told.push(name);
    await sign.show({
      finish: act("finish"),
      cancel: act("cancel"),
      gone: act("gone"),
    });
    const it = page("sign.html");
    await it.sees("Recording");
    const [mine, bar] = ["sign.html", "pill.html"].map((file) =>
      page(file).find().getBounds(),
    );
    assert.ok(mine.y > bar.y + bar.height, "it covers the bar");
    await pause(300); // only for the picture
    await keep("recordings-sign");
    sign.warn(
      "Isaac couldn’t stop watching and tries again. Quit Isaac to end it now.",
    );
    await it.sees("tries again");
    await pause(300); // only for the picture
    await keep("recordings-sign-warns");
    sign.hide();
    await sign.show({
      finish: act("finish"),
      cancel: act("cancel"),
      gone: act("gone"),
    });
    await it.sees("Finish");
    await it.js(`document.getElementById("cancel").click()`);
    await clickIn("sign.html", "#finish");
    await until("the click", () => told.length);
    assert.deepEqual(told, ["finish"], "a script’s click counts for nothing");
    sign.hide();
    assert.equal(it.isThere(), false);
    assert.deepEqual(told, ["finish"]);
  },

  async "REC-5 REC-6 the counts"() {
    console.log(
      `     ${count.repeats} of 5 jobs repeated after moving, ${count.repeatRequests} AI requests, ${count.questions} questions to the user as the first time.\n` +
        `     ${count.changes} of 5 changed jobs finished, ${count.changeRequests} AI requests, all for the changed step. Wrong presses: 0.`,
    );
    assert.deepEqual([count.repeats, count.changes], [5, 5]);
  },
};

module.exports = { recordings };
