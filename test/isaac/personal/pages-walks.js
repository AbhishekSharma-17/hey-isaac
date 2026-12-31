// What a person does on the pages. pages.js opens them and hands them over.
const assert = require("node:assert/strict");
const passwords = require("./pages-passwords");

const sections = [
  "ai",
  "memory",
  "playbooks",
  "recordings",
  "voice",
  "shortcuts",
  "commands",
  "passwords",
  "costs",
  "privacy",
  "look",
];
// Joined, so that this file doesn't look as if it held a key.
const keyOf = (start) => start + "0123456789abcdef0123";

/** Everything on the page that can be used must have a name, and text no markup. */
const nameless = `[...document.querySelectorAll("button, input, select, textarea, dialog, [role]")]
  .filter((n) => n.checkVisibility() && !["presentation", "status"].includes(n.role))
  .filter((n) => !(n.ariaLabel || n.innerText?.trim() || n.labels?.length || n.getAttribute("aria-labelledby")))
  .map((n) => n.outerHTML.slice(0, 120))`;

const titleNow = 'document.getElementById("title").innerText';
/** The names of all choices in a list that are chosen now. */
const picked = (page) =>
  page.run(
    '[...document.querySelectorAll(".md[aria-checked=true]")].map((n) => n.innerText.split("\\n")[0]).join()',
  );
/** The tabs with the places of the speech models. */
const placeTab = (page, name) =>
  page.run(
    `[...document.querySelectorAll(".seg button")].find((n) => n.innerText.startsWith(${JSON.stringify(name)})).click()`,
  );

const tests = {
  async "SET-1 the setup needs one key, and saving memory is chosen on a small computer"(
    start,
  ) {
    const { page, world } = await start({ memoryGb: 8 }, "setup");
    await page.sees("Connect an AI");
    assert.equal(
      await page.run('document.getElementById("next").disabled'),
      true,
    );
    // First the provider, then its key.
    assert.equal(await page.run('!!document.querySelector("input")'), false);
    await page.click("OpenRouter");
    await page.sees("Connect OpenRouter");
    await page.type("#key", keyOf("sk-or-v1-"));
    await page.click("Connect");
    await page.sees("Connected");
    const sent = world.brains.calls.find(([f]) => f === "connect");
    assert.deepEqual(sent[1], { id: "openrouter", key: keyOf("sk-or-v1-") });
    await page.click("Continue");
    await page.sees("How Isaac hears you");
    assert.match(await picked(page), /Save memory/);
    // The speech models with languages, abilities and size. One can be chosen.
    const text = await page.text();
    for (const word of [
      "Whisper base",
      "60 MB on disk",
      "Hindi, English",
      "Best for English",
      "751 MB on disk",
    ])
      assert.ok(text.includes(word), word);
    const open = await page.run(
      '[...document.querySelectorAll(".md:not(:disabled)")].map((n) => n.innerText.split("\\n")[0])',
    );
    assert.deepEqual(open, [
      "Whisper base",
      "Save memory",
      "Keep Nemotron open",
    ]);
    await page.click("Continue");
    await page.sees("What your Mac asks");
    for (const name of ["Accessibility", "Screen recording", "Microphone"])
      await page.click("Allow " + name);
    await page.until('!document.getElementById("next").disabled');
    await page.click("Continue");
    await page.sees("Isaac is ready");
    await page.sees("to OpenRouter, Anthropic, Google, and to nobody else");
    await page.click("Start");
    await new Promise((resolve) => page.win.once("closed", resolve));
    assert.equal(world.personal.get("size"), "light");
    assert.equal(world.personal.get("isSetUp"), true);
  },

  async "SET-1 everything chosen in the setup can be changed in Settings"(
    start,
  ) {
    const { page, world } = await start(
      { full: true, ready: ["openrouter"] },
      "settings",
      "voice",
    );
    await page.click("Save memory");
    assert.match(await picked(page), /Save memory/);
    assert.equal(world.personal.get("size"), "light");
    await page.click("AI");
    await page.click("Remove");
    await page.click("Remove");
    await page.sees("Nothing yet");
    const list = await world.brains.connections();
    assert.ok(!list.some((c) => c.ready));
    assert.equal(world.personal.playbooks()[2].models, undefined);
  },

  async "SET-2 nobody is asked for the microphone who wants to type"(start) {
    const { page, world } = await start({ ready: ["google"] }, "setup");
    await page.click("Continue");
    await page.sees("I’d rather type");
    await page.run('document.querySelector("[role=switch]").click()');
    await page.click("Continue");
    await page.sees("To press buttons and type for you.");
    assert.doesNotMatch(await page.text(), /Microphone/);
    await page.click("Later");
    await page.sees("Isaac is ready");
    assert.equal(world.personal.get("whenOpened"), "type"); // CAL-6
  },

  async "SET-2 PLT-2 PLT-3 CMD-10 the setup on Linux has no permissions, and says what is missing"(
    start,
  ) {
    const { page, world } = await start(
      { platform: "linux", ready: ["google"] },
      "setup",
    );
    await page.sees("Step 1 of 4");
    await page.click("Continue");
    await page.sees("Step 2 of 4");
    await page.click("Continue");
    await page.sees("What is different on Linux");
    await page.sees("every program can see the screen and use the mouse");
    await page.sees("Recordings of what you do");
    await page.click("Continue");
    await page.sees("Isaac is ready");
    await page.sees("Ctrl");
    assert.doesNotMatch(await page.text(), /fill in logins/); // PWD-1
    assert.equal(world.personal.get("whenOpened"), "listen"); // CAL-6
  },

  async "REC-1 REC-4 REC-5 a playbook records, the list is read, changed and saved, and runs from there"(
    start,
  ) {
    const { page, world } = await start(
      { full: true, ready: ["openrouter"] },
      "settings",
      "playbooks",
    );
    const isWatched = () => !!world.mac.now().watch;
    await page.run('document.querySelectorAll(".name")[1].click()');
    await page.sees("Steps that Isaac repeats exactly.");
    await page.click("Record for this playbook");
    assert.equal(isWatched(), false, "no script starts it");
    await page.click("Record for this playbook", true);
    await page.sees("Isaac is recording.");
    assert.equal(isWatched(), true);
    const event = (action, target, more) =>
      world.mac.now().watch.on({
        at: 1,
        app: "Books",
        window: "Invoices",
        action,
        target,
        ...more,
      });
    event("press", { role: "button", name: "New <b>invoice</b>" });
    event("fill", { role: "text box", name: "Month" }, { text: "March" });
    event(
      "press",
      { role: "button", name: "Save", near: "Bo Smith" },
      { after: "Saved" },
    );
    await world.sign.act.finish();

    page.win.webContents.send("personal:section", "recording");
    await page.sees("New recording");
    const text = await page.text();
    assert.match(
      text,
      /Books · Invoices · Isaac asks first · Then “Saved” is there/,
    );
    assert.doesNotMatch(text, /sees that it was done/);
    // The sentence follows from what the step writes.
    const sentences =
      '[...document.querySelectorAll(".steps p")].map((p) => p.innerText)';
    assert.ok(
      (await page.run(sentences)).includes("Write “March” into “Month”"),
    );
    await page.type(".writes input", "April");
    assert.ok(
      (await page.run(sentences)).includes("Write “April” into “Month”"),
    );
    await page.type(".writes input", "March");
    await page.sees("go to OpenRouter (anthropic/claude-sonnet-5.6)");
    const asksAi = () => world.brains.calls.some(([f]) => f === "write");
    assert.equal(asksAi(), false, "not before the click");
    assert.deepEqual(await page.run(nameless), []);
    await page.click("Word it with AI");
    await page.until('!!document.querySelector(".steps [aria-checked=true]")');
    assert.equal(asksAi(), true);
    assert.equal(world.personal.recordings().length, 0);
    const eased = "changes nothing outside, so Isaac won’t ask there.";
    await page.sees(`The AI says step 2 ${eased}`);
    await page.click("Leave out step 1");
    await page.sees(`The AI says step 1 ${eased}`);
    await page.until('document.querySelectorAll(".steps > li").length === 3');
    await page.click("Save recording");
    await page.sees("Saved. Say “run Monthly invoice”.");
    const [saved] = world.personal.recordings();
    assert.deepEqual(saved.inputs, [{ id: "i1", label: "Month" }]);
    assert.equal(saved.steps.length, 3);
    assert.equal(saved.steps[1].text, undefined);
    await page.sees("3 steps · asks for Month");
    assert.equal(await page.run(titleNow), "Recordings");
    const [, book] = world.personal.playbooks();
    assert.equal(saved.playbookId, book.id);

    await page.click("Run Monthly invoice");
    await page.sees("“Monthly invoice” is running.");
    const [, request] = world.tasks.calls.findLast(([f]) => f === "start");
    assert.equal(request, "Run Monthly invoice");
    await page.click("Edit Monthly invoice");
    await page.until(
      'document.getElementById("title").innerText === "Monthly invoice"',
    );
    assert.doesNotMatch(await page.text(), /Word it with AI/);
    await page.click("Throw away");
    await page.click("Delete Monthly invoice");
    await page.sees("This will be gone:");
    await page.click("Delete");
    await page.sees("None yet.");
    assert.deepEqual(world.personal.recordings(), []);
  },

  async "REC-9 one list holds all recordings, a playbook shows its own, and each can move"(
    start,
  ) {
    const { page, world } = await start(
      { full: true, ready: ["openrouter"] },
      "settings",
      "recordings",
    );
    const { personal, tasks } = world;
    await page.sees("Do this again exactly.");
    await page.sees("None yet.");
    const [, book] = personal.playbooks();
    const step = {
      id: "1",
      label: "Press “Send”",
      app: "Books",
      window: "Invoices",
      action: "press",
      target: { role: "button", name: "Send" },
    };
    const one = {
      id: "r-0000000a",
      playbookId: "general",
      name: "Send it",
      purpose: "Sends the invoice",
      inputs: [],
      steps: [step],
    };
    await personal.saveRecording(one);
    const other = { ...one, id: "r-0000000b", name: "Send it." };
    await personal.saveRecording({ ...other, playbookId: book.id });
    await page.sees("Sends the invoice");
    const place = (id) =>
      page.run(
        `document.getElementById("place-${id}").selectedOptions[0].text`,
      );
    assert.equal(await place(one.id), "Everywhere");
    assert.equal(await place(other.id), book.name);
    assert.deepEqual(await page.run(nameless), []);
    // Also in the smallest window every button is inside.
    page.win.setContentSize(620, 480);
    await page.until("innerWidth === 620");
    assert.equal(
      await page.run(
        '[...document.querySelectorAll(".rec :is(select, button)")].every((n) => n.getBoundingClientRect().right <= innerWidth - 16 && n.offsetWidth >= 36)',
      ),
      true,
    );
    // The other pages: a number, and nothing in Memory.
    await page.run('go("playbooks")');
    await page.sees("1 recording");
    assert.doesNotMatch(await page.text(), /Send it/);
    await page.run('go("memory")');
    await page.sees("Memory and instructions");
    const memory = await page.run('document.getElementById("main").innerText');
    assert.doesNotMatch(memory, /Send it|Recordings/);

    // Names that sound the same can't be in one place. It stays where it was.
    await page.run('go("recordings")');
    await page.sees("Your recordings");
    const move = (id, to) =>
      page.run(
        `{ const s = document.getElementById("place-${id}"); s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event("change")); }`,
      );
    await move(other.id, "general");
    await page.sees(
      "There is already a playbook or a recording with this name.",
    );
    assert.equal(await place(other.id), book.name);
    await personal.saveRecording({
      ...other,
      name: "Print it",
      playbookId: book.id,
    });
    await page.sees("Print it");
    await move(other.id, "general");
    await page.sees("Moved.");
    assert.equal(await place(other.id), "Everywhere");

    // From the page of a playbook, and what is being written there stays.
    await page.run(`go("playbooks", { id: "${book.id}" })`);
    await page.sees("Allowed apps");
    await page.type("textarea", "Goal: something new");
    await page.click("Add an existing one…");
    await page.sees("Print it (Everywhere)");
    await page.run(
      `document.querySelector("dialog select").value = "${other.id}"; document.querySelector("dialog .pri").click()`,
    );
    await page.until(`!!document.getElementById("place-${other.id}")`);
    assert.equal(await page.run("isUnsaved()"), true);
    assert.equal(
      await page.run('document.querySelector("textarea").value'),
      "Goal: something new",
    );
    assert.deepEqual(
      personal.recordings().map((r) => [r.id, r.playbookId]),
      [
        [one.id, "general"],
        [other.id, book.id],
      ],
    );
    assert.ok(!tasks.calls.some(([f]) => f === "start"));
  },

  async "REC-8 PLT-2 on Linux there is no Record, and the page says how else to make one"(
    start,
  ) {
    const { page } = await start(
      { platform: "linux", full: true },
      "settings",
      "recordings",
    );
    await page.sees("click “Save the steps” on its card");
    assert.doesNotMatch(await page.text(), /^Record$/m);
    await page.run('go("playbooks")');
    await page.sees("Your playbooks");
    await page.run('document.querySelectorAll(".name")[1].click()');
    await page.sees("click “Save the steps” on its card");
    assert.doesNotMatch(await page.text(), /^Record$/m);
  },

  async "MIC-4 STT-1 SAF-10 the voice goes to a service only after the user chose it, and the pages say so"(
    start,
  ) {
    const { page, world } = await start(
      { full: true, ready: ["openrouter"] },
      "settings",
      "voice",
    );
    const speech = () => world.personal.get("models")?.speech;
    const calls = (name) => world.brains.calls.filter(([f]) => f === name);
    const here = "What you say is turned into text on this computer.";
    const inUse = () =>
      page.run('document.querySelector("#content .group").innerText');
    await page.sees(here);
    assert.match(await inUse(), /Whisper base · On this Mac[^]*Active/);
    await page.sees("the sound never leaves this computer");
    // Looking at a service that is connected changes nothing.
    await placeTab(page, "OpenRouter");
    await page.sees("free · maker/other");
    assert.equal(await picked(page), "");
    assert.doesNotMatch(await page.text(), /Nemotron/);
    assert.match(await inUse(), /Whisper base · On this Mac/);
    assert.equal(speech(), undefined);

    // ElevenLabs needs a key. Connecting it sends nothing either.
    await page.click("ElevenLabs");
    await page.type("#key", "sk_" + "0123456789abcdef");
    await page.click("Connect");
    await page.sees("From then on ElevenLabs gets what you and others near");
    assert.equal(calls("connect")[0][1].id, "elevenlabs");
    await page.sees("Scribe v2");
    assert.equal(speech(), undefined);
    await page.sees(here);
    await page.run('go("privacy")');
    await page.sees("Your voice is turned into text on this computer");

    // Choosing one of its models does.
    await page.run('go("voice")');
    await placeTab(page, "ElevenLabs");
    await page.click("Scribe v2");
    await page.sees("What you say goes to ElevenLabs as sound.");
    assert.deepEqual(speech(), {
      connection: "elevenlabs",
      model: "scribe_v2",
    });
    assert.match(
      await inUse(),
      /Scribe v2 · ElevenLabs[^]*\$0.20 an hour[^]*Active[^]*Whisper base on this computer still listens for “Stop” and “Pause”/,
    );
    await page.until('document.querySelectorAll(".md").length > 3');
    assert.equal(await picked(page), "Scribe v2");
    await page.click("Test");
    await page.sees("Works. It answered in 0.7 seconds.");
    assert.deepEqual(
      world.ear.calls.filter(([f]) => f === "testService"),
      [["testService", { connection: "elevenlabs", model: "scribe_v2" }]],
    );
    world.ear.next("testService", { fails: "bad_key" });
    await page.click("Test");
    await page.sees("Pretend: bad_key");
    // The model on this computer has a job left, but isn't the chosen one.
    await placeTab(page, "On this Mac");
    await page.sees("Whisper base");
    assert.equal(await picked(page), "Keep Nemotron open");
    assert.equal(speech().model, "scribe_v2");
    await page.run('go("privacy")');
    await page.sees("gets only your voice, as sound");
    assert.doesNotMatch(await page.text(), /voice is turned into text on this/);

    // On the AI page it is a service for speech, and no role can use it.
    await page.run('go("ai")');
    await page.sees("Only for speech. You find it under Voice.");
    await page.click("Fast");
    await page.until('!!document.getElementById("service")');
    assert.deepEqual(
      await page.run(
        '[...document.getElementById("service").options].map((o) => o.value)',
      ),
      ["openrouter"],
    );
    await page.click("Cancel");

    // OpenRouter's own list of speech models, with a search.
    await page.run('go("voice")');
    await placeTab(page, "OpenRouter");
    await page.sees("free · maker/other");
    await page.type("main .find", "hears");
    await page.until(
      '!document.querySelector("main").innerText.includes("Maker: Other")',
    );
    await page.click("Maker: Hears");
    await page.sees("What you say goes to OpenRouter as sound.");
    await page.sees("price unknown");
    assert.deepEqual(speech(), {
      connection: "openrouter",
      model: "maker/hears",
    });

    // One that writes along says so, with its price, also for silence.
    await page.type("main .find", "live");
    await page.until(
      '!document.querySelector("main").innerText.includes("Maker: Hears\\n")',
    );
    await page.click("Maker: Live");
    await page.sees("OpenRouter reads the finished sentence with MAI");
    assert.deepEqual(speech(), {
      connection: "openrouter",
      model: "maker/live",
      live: "elevenlabs_scribe",
    });
    assert.match(await inUse(), /\$0.22 an hour while connected[^]*Live/);

    // Any OpenAI-compatible service, with what it offers or a typed name.
    await page.click("OpenAI-compatible");
    await page.type("#server-name", "My Whisper");
    await page.type("#server-address", "http://127.0.0.1:8001/v1");
    await page.click("Connect");
    await page.sees("whisper-large-v3");
    assert.deepEqual(calls("connect").at(-1)[1], {
      name: "My Whisper",
      address: "http://127.0.0.1:8001/v1",
    });
    assert.equal(speech().connection, "openrouter");
    await page.type("main .find", "my-own");
    await page.click("my-own");
    await page.sees("What you say goes to My Whisper as sound.");
    assert.deepEqual(speech(), {
      connection: "server-1",
      model: "my-own",
    });

    await placeTab(page, "On this Mac");
    await page.click("Whisper base");
    await page.sees(here);
    assert.equal(speech(), undefined);
    assert.match(await inUse(), /Whisper base · On this Mac/);
  },

  async "BRN-3 BRN-12 an OpenAI-compatible service gets a name, a base URL, a key and a model, and all of it can be changed"(
    start,
  ) {
    const { page, world } = await start({}, "settings", "ai");
    const connects = () => world.brains.calls.filter(([f]) => f === "connect");
    await page.click("OpenAI-compatible");
    await page.type("#server-name", "My vLLM");
    await page.type("#server-address", "http://127.0.0.1:8000/v1");
    await page.type("#server-key", "abc");
    await page.click("Connect");
    await page.sees("Which model of My vLLM?");
    await page.click("GPT-OSS 20B");
    await page.click("Use this model");
    await page.sees("http://127.0.0.1:8000/v1");
    const use = {
      connection: "server-1",
      model: "openai/gpt-oss-20b",
      thinking: "normal",
    };
    assert.deepEqual(world.personal.get("models"), { fast: use, deep: use });
    assert.deepEqual(connects()[0][1], {
      name: "My vLLM",
      address: "http://127.0.0.1:8000/v1",
      key: "abc",
    });

    await page.click("Edit My vLLM");
    assert.deepEqual(
      await page.run(
        '["server-name", "server-address", "server-key"].map((id) => document.getElementById(id).value)',
      ),
      ["My vLLM", "http://127.0.0.1:8000/v1", ""],
    );
    await page.type("#server-address", "http://127.0.0.1:9000/v1");
    world.brains.next("connect", { fails: "offline" });
    await page.click("Save");
    await page.sees("Pretend: offline What you had before stays.");
    await page.click("Save it anyway");
    await page.sees("http://127.0.0.1:9000/v1");
    assert.deepEqual(connects().at(-1)[1], {
      id: "server-1",
      name: "My vLLM",
      address: "http://127.0.0.1:9000/v1",
      anyway: true,
    });

    // A model that the server's list doesn't name can be typed.
    world.brains.next("models", { fails: "unreadable" });
    await page.click("Fast");
    await page.sees("You can type the model’s name above.");
    await page.type(".find", "my-own-model");
    await page.click("my-own-model");
    await page.click("Use this model");
    await page.until('!document.querySelector("dialog")');
    await page.sees("my-own-model");
    assert.equal(world.personal.get("models").fast.model, "my-own-model");
  },

  async "BRN-13 the ChatGPT plan is a provider that needs a sign-in and no key"(
    start,
  ) {
    const { page } = await start({}, "settings", "ai");
    await page.click("ChatGPT plan");
    await page.sees("Isaac never sees your password.");
    await page.click("Continue with ChatGPT");
    await page.sees("Uses your plan’s limits, not money per request.");
    await page.sees("When your ChatGPT plan is used up");
  },

  async "SET-1 the first step takes several services and says which one does what"(
    start,
  ) {
    const { page, world } = await start({}, "setup");
    await page.sees("Connect an AI");
    assert.doesNotMatch(await page.text(), /Which AI does what/);
    await page.click("ChatGPT plan");
    await page.click("Continue with ChatGPT");
    await page.sees("Which AI does what");
    await page.click("OpenRouter");
    await page.type("#key", keyOf("sk-or-v1-"));
    await page.click("Connect");
    // What Automatic takes is told, so no new key takes over in silence.
    await page.until(
      'document.getElementById("models-fast")?.innerText.includes("claude-haiku-5.5 · OpenRouter")',
    );
    assert.ok(await page.run('!!document.getElementById("add-google")'));
    assert.equal(world.personal.get("hurry"), true);
    await page.click("Faster answers from ChatGPT");
    await page.click("Use a decision model");
    await page.click("Decision");
    await page.sees("Model for Decision");
    assert.equal(world.personal.get("hurry"), false);
    assert.equal(world.personal.get("decisions"), true);
    await page.type("#service", "openrouter");
    await page.type(".find", "sonnet");
    await page.click("Claude Sonnet 5.6");
    await page.click("Use this model");
    await page.until(
      'document.getElementById("models-decide").innerText.includes("claude-sonnet-5.6")',
    );
    await page.sees("Step 1 of");
    assert.deepEqual(Object.keys(world.personal.get("models")), ["decide"]);
    assert.equal(world.personal.get("models").decide.connection, "openrouter");
    assert.deepEqual(await page.run(nameless), []);
  },

  async "SET-3 every key and every model has a test with a plain result"(
    start,
  ) {
    const { page, world } = await start(
      { ready: ["anthropic", "openrouter"] },
      "settings",
      "ai",
    );
    await page.click("Test anthropic");
    await page.sees("Works. It offers 94 models.");
    world.brains.next("models", { fails: "bad_key" });
    await page.click("Test openrouter");
    await page.sees("Pretend: bad_key");
    // The dialog closes first. The row changes when the choice is saved.
    assert.doesNotMatch(await page.text(), /\bDecision\b/);
    await page.click("Use a decision model");
    const shows = (id, text) =>
      page.until(
        `document.getElementById("models-${id}").innerText.includes("${text}")`,
      );
    for (const [id, role] of [
      ["decide", "Decision"],
      ["fast", "Fast"],
      ["deep", "Deep"],
    ]) {
      await page.click(role);
      await page.sees("Model for " + role);
      await page.type(".find", "sonnet");
      await page.click("Claude Sonnet 5.6");
      await page.click("Test");
      await page.sees("Ready. It answered in 0.8 seconds.");
      await page.click("Use this model");
      await shows(id, "claude-sonnet-5.6");
    }
    const asked = world.brains.calls.filter(([f]) => f === "test");
    assert.deepEqual(
      asked.map(([, id, model, role]) => [id, model, role]),
      ["decide", "fast", "deep"].map((role) => [
        "anthropic",
        "anthropic/claude-sonnet-5.6",
        role,
      ]),
    );
    assert.equal(world.personal.get("models").deep.thinking, "normal");
    await page.click("Deep");
    await page.click("Automatic");
    await shows("deep", "Automatic");
    assert.deepEqual(Object.keys(world.personal.get("models")), [
      "decide",
      "fast",
    ]);
  },

  async "choosing one model keeps a choice that was made meanwhile"(start) {
    const { page, world } = await start(
      { ready: ["anthropic"] },
      "settings",
      "ai",
    );
    await page.click("Fast");
    await page.sees("Model for Fast");
    const decide = { connection: "anthropic", model: "a", thinking: "normal" };
    await world.personal.set("models", { decide });
    await page.type(".find", "sonnet");
    await page.click("Claude Sonnet 5.6");
    await page.click("Use this model");
    await page.until('!document.querySelector("dialog")');
    await page.sees("claude-sonnet-5.6");
    const models = world.personal.get("models");
    assert.deepEqual(models.decide, decide);
    assert.equal(models.fast.model, "anthropic/claude-sonnet-5.6");
  },

  async "a key goes only to the service it is from"(start) {
    const { page, world } = await start({}, "settings", "ai");
    const connects = () => world.brains.calls.filter(([f]) => f === "connect");
    await page.click("Google");
    await page.click("Connect");
    await page.sees("Paste a key first.");
    await page.type("#key", keyOf("sk-ant-"));
    await page.click("Connect");
    await page.sees(
      "This is a key from Anthropic, not from Google. It wasn’t sent.",
    );
    assert.equal(connects().length, 0);
    await page.click("Cancel");
    await page.until('!document.querySelector("dialog")');
    await page.click("Anthropic");
    await page.type("#key", keyOf("sk-ant-"));
    world.brains.next("models", { fails: "bad_key" });
    await page.click("Connect");
    await page.sees("Pretend: bad_key");
    const list = await world.brains.connections();
    assert.ok(!list.some((c) => c.ready), "a wrong key isn't kept");
  },

  async "BRN-12 a new key that can’t be tried is saved only if the user wants that"(
    start,
  ) {
    const { page, world } = await start(
      { ready: ["anthropic"] },
      "settings",
      "ai",
    );
    const connects = () => world.brains.calls.filter(([f]) => f === "connect");
    const anyway = "Save it anyway";
    await page.click("Edit Anthropic");
    await page.type("#key", keyOf("sk-ant-"));
    world.brains.next("connect", { fails: "offline" });
    await page.click("Save");
    await page.sees("Pretend: offline What you had before stays.");
    // Another try takes the offer away.
    world.brains.next("connect", { fails: "bad_key" });
    await page.click("Save");
    await page.sees("Pretend: bad_key");
    assert.ok(!(await page.text()).includes(anyway));
    world.brains.next("connect", { fails: "offline" });
    await page.click("Save");
    await page.click(anyway);
    await page.sees("Anthropic is connected.");
    assert.equal(connects().length, 4);
    const given = { id: "anthropic", key: keyOf("sk-ant-"), anyway: true };
    assert.deepEqual(connects().at(-1)[1], given);
  },

  async "SET-8 the search finds a setting by any of its words, and leads to it"(
    start,
  ) {
    const { page } = await start(
      { full: true, ready: ["openrouter"] },
      "settings",
      "ai",
    );
    const hits = () =>
      page.run(
        '[...document.querySelectorAll("#hits button")].map((b) => b.innerText.split("\\n"))',
      );
    const look = async (words) => {
      await page.run('document.getElementById("search").focus()');
      await page.type("#search", words);
      await page.until(
        'document.getElementById("nav").hidden && !!document.getElementById("hits").innerText.trim()',
      );
      return hits();
    };
    assert.deepEqual((await look("accessib"))[0], [
      "Accessibility",
      "Privacy › Permissions of your Mac",
    ]);
    await page.click("Accessibility");
    await page.until('document.activeElement.id === "allow-control"');
    assert.equal(
      await page.run('document.getElementById("title").innerText'),
      "Privacy",
    );
    assert.equal(
      await page.run(
        "(({ top, bottom }) => top >= 0 && bottom <= innerHeight)(document.activeElement.getBoundingClientRect())",
      ),
      true,
    );
    // Other words for it, words from its explanation, and a button
    for (const [words, title] of [
      ["dark", "Look"],
      ["hands-free", "Permissions"],
      ["cursor colour", null],
      ["money", "Costs"],
      ["record", "Recordings"],
      ["macro", "Recordings"],
      ["Record", "Record a job"],
    ]) {
      const found = await look(words);
      assert.ok(
        title ? found.some(([t]) => t === title) : !found.length,
        `${words}: ${JSON.stringify(found)}`,
      );
    }
    await look("no such thing");
    await page.sees("Nothing found.");
    // The keyboard alone
    await look("record");
    await page.press("Down");
    assert.equal(
      await page.run('!!document.activeElement.closest("#hits")'),
      true,
    );
    await page.type("#search", "");
    await page.until('!document.getElementById("nav").hidden');
  },

  async "SET-8 the search doesn't lose what is being written"(start) {
    const { page } = await start({ full: true }, "settings", "memory");
    await page.type("textarea", "Keep my mails short");
    await page.run('document.getElementById("search").focus()');
    await page.type("#search", "theme");
    await page.until('!!document.querySelector("#hits button")');
    assert.equal(await page.run("isUnsaved()"), true);
    assert.equal(
      await page.run('document.querySelector("textarea").value'),
      "Keep my mails short",
    );
    await page.click("Theme");
    await page.sees("Leave without saving?");
    await page.click("Keep editing");
    assert.equal(
      await page.run('document.getElementById("title").innerText'),
      "Memory and instructions",
    );
  },

  async "MEM-1 a playbook is written, limited to apps, opened and run"(start) {
    const { page, world } = await start(
      { ready: ["openrouter"] },
      "settings",
      "playbooks",
    );
    await page.click("New playbook");
    await page.type("main input", "Friday report");
    await page.type("textarea", "Goal: Send the report");
    await page.type('[aria-label="Add an app"]', "Mail");
    await page.click("Add");
    await page.click("Save playbook");
    await page.sees("Saved.");
    const book = world.personal.playbooks()[1];
    assert.equal(book.name, "Friday report");
    assert.deepEqual(book.apps, ["Mail"]);
    await page.click("All playbooks");
    await page.click("Open Friday report");
    await page.sees("Open now");
    assert.equal(world.personal.active().id, book.id);
    await page.click("Run Friday report");
    // Nothing answers here, so it says so instead of pretending.
    await page.sees("“Friday report” didn’t start.");
  },

  async "changes that aren't saved are not lost by a click"(start) {
    const { page, world } = await start(
      { full: true },
      "settings",
      "playbooks",
    );
    await page.click("Weekly invoices");
    await page.type("textarea", "Goal: Something new");
    await page.click("Costs");
    await page.sees("Leave without saving?");
    await page.click("Keep editing");
    assert.equal(
      await page.run('document.querySelector("textarea").value'),
      "Goal: Something new",
    );
    // News from elsewhere doesn't touch the form either.
    await world.personal.open("general");
    await page.click("Save");
    await page.sees("Saved.");
    assert.equal(
      world.personal.playbooks()[2].instructions,
      "Goal: Something new",
    );
  },

  async "MEM-2 instructions and facts have their own places on the page"(
    start,
  ) {
    const { page, world } = await start(
      { full: true },
      "settings",
      "playbooks",
    );
    await page.click("Weekly invoices");
    await page.sees("How to do this job. Isaac follows them.");
    await page.sees("Facts about this job.");
    await page.type("#fact", "the bank is Example Bank");
    await page.click("Save fact");
    await page.sees("The bank is Example Bank");
    assert.equal(world.personal.playbooks()[2].facts.length, 3);
    assert.equal(world.personal.playbooks()[0].facts.length, 2);
    await page.type("#fact", "the password is hunter2");
    await page.click("Save fact");
    await page.sees("Isaac never saves those as facts");
    assert.equal(world.personal.playbooks()[2].facts.length, 3);
  },

  async "MEM-1 MEM-2 what counts in every job has a section of its own"(start) {
    const { page, world } = await start(
      { full: true },
      "settings",
      "playbooks",
    );
    const general = () => world.personal.playbooks()[0];
    await page.click("General");
    await page.until(
      'document.querySelector("#nav [aria-current]").dataset.name === "memory"',
    );
    assert.equal(
      await page.run('document.querySelector("textarea").value'),
      "Keep my mails short.",
    );
    await page.type("textarea", "Answer in British English.");
    await page.click("Save");
    await page.sees("Saved.");
    assert.equal(general().instructions, "Answer in British English.");
    assert.equal(
      await page.run('document.getElementById("title").innerText'),
      "Memory and instructions",
    );
    await page.type("#fact", "my dentist is Dr. Rao");
    await page.click("Save fact");
    await page.sees("My dentist is Dr. Rao");
    assert.equal(general().facts.length, 3);
    // From here to the ones of a single job.
    await page.click("Weekly invoices");
    await page.sees("How to do this job.");
  },

  async "MEM-7 the page shows what will be lost, and Cancel keeps it"(start) {
    const { page, world } = await start(
      { full: true },
      "settings",
      "playbooks",
    );
    await page.click("Weekly invoices");
    await page.click("Delete this playbook…");
    await page.sees("This will be gone:");
    for (const text of [
      "Its instructions",
      "Fact: Invoices from Acme come as a link",
      "The history of 2 runs",
      "Its shortcut",
      "This can’t be undone.",
    ])
      await page.sees(text);
    assert.equal(await page.run("document.activeElement.innerText"), "Cancel");
    await page.press("Escape");
    await page.until('!document.querySelector("dialog")');
    assert.equal(world.personal.playbooks().length, 3);
    await page.click("Delete this playbook…");
    await page.click("Delete");
    await page.sees("“Weekly invoices” is deleted.");
    assert.equal(world.personal.playbooks().length, 2);
    assert.equal(world.personal.get("shortcuts").length, 2);

    await page.click("Privacy");
    await page.click("Erase playbooks and memory…");
    await page.sees("The playbook “Friday report”");
    await page.sees("Fact: The accountant is Priya");
    await page.click("Erase all");
    await page.sees("All playbooks and memory are erased.");
    assert.equal(world.personal.playbooks().length, 1);
  },

  async "MEM-9 the history shows date, length, result and cost"(start) {
    const { page, world } = await start({ full: true }, "settings", "costs");
    await page.sees("price unknown");
    const text = await page.text();
    for (const word of [
      "$4.38",
      "$1.28",
      "Done",
      "Didn’t work",
      "Stopped",
      "$0.03",
    ])
      assert.ok(text.includes(word), word);
    assert.doesNotMatch(text, /Run the playbook/);
    await page.type("#limit", "abc");
    await page.click("Save");
    await page.sees("Type an amount such as 20");
    await page.type("#limit", "35,5");
    await page.click("Save");
    await page.sees("12% of $35.50");
    assert.equal(world.personal.get("monthlyLimit"), 35.5);
    // Used up, and here is where one can say yes later.
    const reached = "The limit is reached. Raise it to go on.";
    assert.ok(!(await page.text()).includes(reached));
    const speech = { connection: "elevenlabs", model: "scribe_v3" };
    await world.personal.set("models", { speech });
    await page.type("#limit", "4");
    await page.click("Save");
    await page.sees(reached);
    await page.sees(
      "Without your yes, Isaac reads your voice on this computer.",
    );
    await page.type("#limit", "1,000");
    await page.click("Save");
    await page.sees("Isaac will ask you at $1000.00.");
    assert.equal(world.personal.get("monthlyLimit"), 1000);
  },

  async "ASK-8 a finished list opens in the form, and only Save saves it"(
    start,
  ) {
    const { page, world } = await start(
      { full: true },
      "settings",
      "playbooks",
    );
    await page.sees("Keep this list as a playbook?");
    await page.click("Look at it");
    await page.sees("An AI wrote these steps");
    assert.match(
      await page.run('document.querySelector("textarea").value'),
      /^Goal: Rename the photos from the trip\nSteps:\n1\. Open the folder Trip/,
    );
    assert.equal(world.personal.playbooks().length, 3);
    await page.click("Save playbook");
    await page.sees("Saved.");
    assert.equal(world.personal.playbooks().length, 4);
    await page.click("All playbooks");
    await page.sees("Your playbooks");
    assert.doesNotMatch(await page.text(), /Keep this list/);
  },

  async "SAF-10 Privacy names every company, and answers can be taken back"(
    start,
  ) {
    const { page, world } = await start(
      { full: true, ready: ["openrouter", "chatgpt"] },
      "settings",
      "privacy",
    );
    for (const name of [
      "OpenRouter",
      "Anthropic",
      "Google",
      "OpenAI",
      "using your ChatGPT plan",
      "also coding work, which Isaac hands to the Claude Code app",
    ])
      await page.sees(name);
    await page.click("Ask me again about Chess");
    await page.until('!document.body.innerText.includes("Chess")');
    assert.deepEqual(world.personal.get("picturesOfApps"), {
      "com.example.draw": "no",
    });
  },

  async "what is always allowed can be taken back"(start) {
    const { page, world } = await start({ full: true }, "settings", "commands");
    const one = { kind: "send", app: "com.google.Chrome", name: "Chrome" };
    const bin = { kind: "delete", app: "com.apple.finder", name: "Finder" };
    await world.personal.set("alwaysAllowed", [
      bin,
      { ...one, site: "shop.example" },
    ]);
    // The page shows it at once, also while it is open.
    await page.sees("shop.example");
    await page.click("Remove Deleting in Finder");
    await page.until('!document.body.innerText.includes("Finder")');
    assert.deepEqual(world.personal.get("alwaysAllowed"), [
      { ...one, site: "shop.example" },
    ]);
  },

  async "shortcuts are kept only if their keys arrive"(start) {
    const { page, world } = await start(
      { full: true },
      "settings",
      "shortcuts",
    );
    const count = () => world.personal.get("shortcuts").length;
    await page.click("Add keys for “Stop everything”");
    await page.sees("Press the keys you want.");
    await page.press("s");
    await page.sees("so that you can still type this letter");
    await page.press("F9", ["control"]);
    await page.sees("Isaac didn’t get these keys.");
    assert.equal(count(), 3);
    await page.press("s", ["control", "alt"]);
    await page.sees("⌃⌥S works.");
    assert.deepEqual(world.personal.get("shortcuts").at(-1), {
      action: "stop",
      keys: "ctrl+alt+s",
    });
    await page.click("Remove ⌃⌥S from “Stop everything”");
    await page.until(
      '!document.querySelector("main").innerText.includes("⌃⌥S")',
    );
    assert.equal(count(), 3);
  },

  async "Isaac starts with the computer only after the switch, and says what the Mac still wants"(
    start,
  ) {
    const { page, world } = await start({}, "settings", "shortcuts");
    const { login } = world;
    const name = "Open Isaac when you log in";
    const isOn = (on) =>
      page.until(
        `document.getElementById("login").getAttribute("aria-checked") === "${on}"`,
      );
    await isOn(false);
    await page.click(name);
    await isOn(true);
    assert.equal(login.asked, true);
    assert.doesNotMatch(await page.text(), /System Settings/);
    await page.click(name);
    await isOn(false);
    assert.equal(login.asked, false);

    login.mayStart = false;
    await page.click(name);
    await page.sees("Your Mac doesn’t open Isaac yet");
    await page.click("Open System Settings");
    assert.deepEqual(world.opened, [
      "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
    ]);
    // Allowed there. The page sees it when the user comes back.
    login.mayStart = true;
    await page.run('dispatchEvent(new Event("focus"))');
    await page.until('!document.body.innerText.includes("doesn’t open Isaac")');
    await isOn(true);

    login.available = false;
    await page.run('go("shortcuts")');
    await page.until('!document.getElementById("login")');
  },

  async "STT-3 STT-4 a speech model is loaded, used at once, and deleted again"(
    start,
  ) {
    const { promise, resolve } = Promise.withResolvers();
    const { page, world } = await start(
      { loaded: promise },
      "settings",
      "voice",
    );
    await page.click("Load Nemotron 3.5 ASR 0.6B (751 MB)");
    await page.sees("43% loaded");
    await page.sees("Stop loading Nemotron");
    assert.match(await picked(page), /Whisper base/);
    resolve();
    await page.sees("Delete Nemotron");
    assert.match(await picked(page), /Nemotron/);
    assert.equal(world.personal.get("speechModel"), "nemotron-3.5-asr-0.6b");
    await page.click("Delete Whisper base");
    await page.sees("Load Whisper base");
    // One has to stay.
    assert.doesNotMatch(await page.text(), /Delete /);
    await page.click("Load Whisper base (60 MB)");
    await page.click("Delete Nemotron 3.5 ASR 0.6B");
    await page.sees("Load Nemotron");
    assert.match(await picked(page), /Whisper base/);
  },

  async "Commands, Voice and Look save what is chosen"(start) {
    const { page, world } = await start({ full: true }, "settings", "commands");
    const { personal } = world;
    await page.click("Start focus");
    await page.until(
      'document.querySelectorAll("[aria-checked=true]").length === 6',
    );
    assert.equal(personal.get("asks"), "matters");
    await page.click("Almost nothing: hands-free");
    assert.equal(personal.get("asks"), "never");
    assert.deepEqual(personal.get("macShortcuts"), [
      "Resize pictures",
      "Start focus",
    ]);
    await page.click("Isaac’s own browser, hidden");
    await page.until(
      '[...document.querySelectorAll("[aria-checked=true]")].some((n) => n.innerText.startsWith("Isaac’s own browser, hidden"))',
    );
    assert.equal(personal.get("browser"), "hidden");
    await page.click("Add a folder…");
    await page.sees("~/Projects/shop");
    await page.click("Look");
    await page.run('document.querySelectorAll(".theme")[2].click()');
    await page.click("Dark");
    await page.until(
      'document.querySelector(".seg [aria-checked=true]").innerText === "Dark"',
    );
    assert.equal(personal.get("theme"), "ember");
    assert.equal(personal.get("mode"), "dark");
    await page.click("Pink");
    assert.equal(personal.get("cursor"), "pink");
    await page.click("Voice");
    await page.sees("When Isaac opens");
    await page.click("Type");
    assert.equal(personal.get("whenOpened"), "type"); // CAL-6
    await page.type("textarea", "Loom\n\nLoom\nZoom ");
    await page.click("Test");
    await page.sees("Runs well on this computer: 0.6 seconds");
    assert.deepEqual(personal.get("micSharedWith"), ["Loom", "Zoom"]);
  },

  async "OUT-8 OUT-2 other programs may ask only after the switch, and an agent is connected after its command was shown"(
    start,
  ) {
    const { page, world } = await start({}, "settings", "commands");
    const { agents, personal } = world;
    const isOn = `document.getElementById("use-outside").ariaChecked`;
    assert.equal(await page.run(isOn), "false");
    assert.doesNotMatch(await page.text(), /hey-isaac|Codex\n/);
    await page.click("Let other programs ask Isaac");
    await page.sees("hey-isaac");
    assert.equal(personal.get("outside"), true);

    await page.click("Connect Claude Code");
    await page.sees("claude mcp add --scope user isaac -- /Applications/");
    await page.sees("~/.claude/skills/isaac");
    await page.click("Cancel");
    assert.deepEqual(agents.ran, []);
    agents.answers.push({ ok: false, said: "it is broken" });
    await page.click("Connect Claude Code");
    await page.click("Connect");
    await page.sees("Claude Code says: it is broken");
    assert.deepEqual(agents.ran, []);
    await page.click("Connect");
    await page.sees("Works. Claude Code reaches Isaac.");
    await page.sees("Open a new session of Claude Code");
    await page.click("Done");
    await page.sees("Connected");
    assert.equal(agents.ran.length, 1);

    await page.click("Disconnect Claude Code");
    await page.sees("It also deletes Isaac’s guide in ~/.claude/skills/isaac");
    await page.click("Cancel");
    await page.until('!document.querySelector("dialog")');

    // Codex, with a test that says what is wrong.
    await page.click("Connect Codex");
    await page.sees("codex mcp add isaac -- /Applications/");
    assert.doesNotMatch(await page.text(), /skills/);
    agents.test = { ok: false, said: "" };
    await page.click("Connect");
    await page.sees("Codex started, but didn’t reach Isaac.");
    await page.click("Done");
    await page.until('!document.querySelector("dialog")');
    const row =
      'document.getElementById("test-codex").closest(".ln").innerText';
    agents.test = { ok: true };
    await page.click("Test Codex");
    await page.until(`${row}.includes("Works. Codex reaches Isaac.")`);
    agents.test = { ok: false, said: "Failed to connect" };
    await page.click("Test Codex");
    await page.until(
      `${row}.includes("Codex didn’t reach Isaac. It says: Failed to connect")`,
    );
    await page.click("Disconnect Codex");
    await page.sees("codex mcp remove isaac");
    await page.click("Disconnect");
    await page.until('!document.querySelector("dialog")');
    assert.equal(agents.states.codex, "none");
    await page.until('!document.getElementById("test-codex")');

    // Any other agent gets the text to paste.
    await page.click("Copy");
    await page.sees("Copied.");
    assert.deepEqual(JSON.parse(agents.copied[0]), {
      mcpServers: {
        isaac: {
          command: "/Applications/Isaac.app/Contents/Resources/hey-isaac",
          args: ["mcp"],
        },
      },
    });

    // What is there already is repaired, or replaced after a warning.
    Object.assign(agents, { points: "/Old/hey-isaac" });
    agents.states = { claude: "moved", codex: "missing" };
    await page.run('go("commands")');
    await page.sees("Connected to another copy of Isaac: /Old/hey-isaac");
    await page.sees("Not found on this computer.");
    await page.click("Connect Claude Code");
    await page.sees("claude mcp remove --scope user isaac");
    assert.doesNotMatch(await page.text(), /isn’t this app/);
    await page.click("Cancel");
    Object.assign(agents, { points: "/x/other" });
    agents.states = { claude: "none", codex: "other" };
    await page.run('go("commands")');
    await page.click("Connect Codex");
    await page.sees("isn’t this app: /x/other");
    await page.click("Replace");
    await page.sees("Codex knows Isaac now.");
    await page.click("Done");
    await page.until('!document.querySelector("dialog")');
    await page.click("Let other programs ask Isaac");
    await page.until(
      '!document.querySelector("main").innerText.includes("hey-isaac")',
    );
    assert.equal(personal.get("outside"), false);
    assert.doesNotMatch(await page.text(), /Any other agent/);
  },

  async "OUT-8 a computer without the door says so"(start) {
    const { page } = await start(
      { outside: undefined },
      "settings",
      "commands",
    );
    await page.sees("This computer can’t do this yet.");
    assert.equal(
      await page.run('document.getElementById("use-outside").disabled'),
      true,
    );
  },

  async "text from the user or a model is never HTML"(start) {
    const evil = '<img src=x onerror="document.title=1"><b>x</b>';
    const { page, world } = await start(
      { ready: ["openrouter"] },
      "settings",
      "playbooks",
    );
    await world.personal.save({
      id: "new",
      name: evil,
      instructions: evil,
      facts: [],
      usesGeneral: true,
      recordings: [],
      apps: [evil],
    });
    await world.personal.set("picturesOfApps", { [evil]: "yes" });
    world.brains.next("test", { answer: { result: "cannot", message: evil } });
    for (const section of sections) {
      await page.run(`go(${JSON.stringify(section)})`);
      assert.equal(
        await page.run(
          'document.querySelectorAll("main img, main b, main script").length',
        ),
        section === "look" ? 3 : 0,
        section,
      );
    }
    await page.run('go("playbooks")');
    await page.click(evil);
    await page.click("Delete this playbook…");
    await page.sees(evil);
    assert.equal(
      await page.run(
        'document.querySelectorAll("main b, main img, dialog b, dialog img").length',
      ),
      0,
    );
    assert.equal(await page.run("document.title"), "Isaac Settings");
  },

  async "a failure is said in plain words, without paths"(start) {
    const { page, world } = await start({ full: true }, "settings", "look");
    world.desk.set = async () => {
      throw Object.assign(Error("EACCES: " + world.folder), {
        syscall: "open",
      });
    };
    await page.click("Light");
    await page.sees("That didn’t work. Try again, or restart Isaac.");
    assert.ok(!(await page.text()).includes(world.folder));
  },

  async "every control has a name, and the keyboard reaches it"(start) {
    const { page } = await start(
      { full: true, ready: ["openrouter", "chatgpt"] },
      "settings",
      "ai",
    );
    for (const section of sections) {
      await page.run(`go(${JSON.stringify(section)})`);
      assert.deepEqual(await page.run(nameless), [], section);
      assert.equal(
        await page.run("document.activeElement.id"),
        "title",
        "the reader starts at the title",
      );
      assert.equal(
        await page.run(
          'document.querySelector("#nav [aria-current]").dataset.name',
        ),
        section,
      );
      // Tab goes through the page, and what has the focus can be seen.
      const seen = new Set();
      for (let i = 0; i < 6; i++) {
        await page.press("Tab");
        seen.add(
          await page.run("document.activeElement.outerHTML.slice(0, 200)"),
        );
        assert.notEqual(
          await page.run(
            "(({ outlineStyle, boxShadow }) => outlineStyle + boxShadow)(getComputedStyle(document.activeElement))",
          ),
          "nonenone",
          section,
        );
      }
      assert.ok(seen.size > 2, section);
      assert.equal(
        await page.run(
          'document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth',
        ),
        true,
        section + " is too wide",
      );
    }
    await page.run('go("look")');
    await page.run('document.querySelector(".theme").focus()');
    await page.press("Right");
    await page.until(
      'document.querySelectorAll(".theme")[1].getAttribute("aria-checked") === "true"',
    );
  },

  async "every page keeps the same room on both sides, at any size of the window"(
    start,
  ) {
    const { page } = await start(
      {
        full: true,
        ready: ["openrouter", "chatgpt", "elevenlabs"],
        vault: { place: "own", locked: false, ways: ["chip"] },
      },
      "settings",
      "ai",
    );
    for (const width of [620, 761, 920, 1300]) {
      page.win.setContentSize(width, 560);
      await page.until(`innerWidth === ${width}`);
      for (const section of sections) {
        await page.run(`go(${JSON.stringify(section)})`);
        const [left, right] = await page.run(`(() => {
          const main = document.getElementById("main").getBoundingClientRect();
          const all = [...document.querySelectorAll("#main .box, #main .box *, #main .after > *")]
            .filter((n) => n.checkVisibility() && !n.closest(".sr"))
            .map((n) => n.getBoundingClientRect());
          return [
            Math.min(...all.map((b) => b.left)) - main.left,
            main.right - Math.max(...all.map((b) => b.right)),
          ].map(Math.round);
        })()`);
        assert.ok(left >= 16, `${section} at ${width}: ${left} left`);
        assert.equal(right, left, `${section} at ${width}`);
      }
    }
  },

  async "SET-6 every sentence on the pages can be translated"(start) {
    // Everything that went through tr() gets a mark. What has none is listed.
    const mark = `translations.xx = new Proxy({}, {
      getOwnPropertyDescriptor: (_, key) => ({ value: "«" + key, configurable: true }),
      get: (_, key) => "«" + key,
    }); uiLanguage = "xx";`;
    const { page, world } = await start(
      { full: true, ready: ["openrouter", "chatgpt"] },
      "settings",
      "look",
    );
    const speech = { connection: "elevenlabs", model: "scribe_v3" };
    await world.desk.connectKey("sk_" + "0123456789abcdef", "elevenlabs");
    await world.personal.set("models", { speech });
    await page.run(mark);
    const plain = new Set();
    const collect = async () =>
      (
        await page.run(`(() => {
          const nodes = document.createTreeWalker(document.querySelector("dialog") ?? document.querySelector(".page"), 4);
          const found = [];
          while (nodes.nextNode()) if (/[A-Za-z]{3}/.test(nodes.currentNode.data) && !nodes.currentNode.data.includes("«")) found.push(nodes.currentNode.data);
          return found;
        })()`)
      ).forEach((text) => plain.add(text));
    for (const section of sections) {
      await page.run(`go(${JSON.stringify(section)})`);
      await collect();
    }
    const [, , book] = world.personal.playbooks();
    await page.run(`go("playbooks", { id: ${JSON.stringify(book.id)} })`);
    await collect();
    await page.run('go("voice")');
    await page.sees("Scribe v2");
    await collect();
    await page.run("current.place = undefined; redraw()");
    await page.sees("Whisper base");
    await collect();
    await page.run('go("ai")');
    for (const id of ["add-openai", "add-server", "edit-openrouter"]) {
      await page.run(`document.getElementById("${id}").click()`);
      await page.until('!!document.querySelector("dialog input")');
      await collect();
      await page.press("Escape");
      await page.until('!document.querySelector("dialog")');
    }
    // Names, dates and what others wrote stay as they are. The rest of the list
    // are sentences that went through tr() when the page was loaded.
    const early = await page.run(
      "[...Object.values(roles), ...Object.values(accessText)].flatMap((o) => Object.values(o))",
    );
    const data =
      /^(?:OpenRouter|ChatGPT plan|Anthropic|Google|OpenAI|Rename the photos from the trip|General|Friday report|Weekly invoices|ElevenLabs|Scribe v[23](?: · ElevenLabs)?|Whisper base|Qwen3-ASR 0.6B|Nemotron 3.5 ASR 0.6B|English|right ⌥|GitHub|git|Vercel|Claude Code|Codex|\/x\/(?:claude|codex) mcp (?:add|remove) .*|\{\s+"mcpServers"[^]*|"?\/Applications\/Isaac\.app.*|~\/Projects\/website|Resize pictures|Start focus|[A-Z][a-z]+ \d{4}|[A-Z][a-z]{2} \d.*|\d{1,2} [A-Z][a-z]{2},? .*|Chess|com\.example\.draw|Graphite|Blue|Ember|Invoices from Acme come as a link|The accountant is Priya|My editor is Zed|The folder is Finance.*|Mail|Finder|claude-sonnet-5\.6|claude-haiku-5\.5 · OpenRouter)$/;
    assert.deepEqual(
      [...plain].filter((text) => !early.includes(text) && !data.test(text)),
      [],
    );
  },

  async "only the two pages can ask, and only for what the desk offers"(start) {
    const { page, world } = await start({}, "settings", "ai");
    const ask = (...args) => page.run(`isaac.ask(...${JSON.stringify(args)})`);
    assert.ok((await ask("constructor")).error);
    assert.ok((await ask("set", "decisionModels", ["x"])).error);
    assert.ok((await ask("lockLogins")).error); // this world has none
    const { BrowserWindow } = require("electron");
    const other = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: require("node:path").join(
          __dirname,
          "../../../app/isaac/personal/pages/preload.js",
        ),
      },
    });
    await other.loadURL("about:blank");
    assert.deepEqual(
      await other.webContents.executeJavaScript('isaac.ask("start")'),
      { error: "" },
    );
    other.destroy();
  },
};

const pictures = {
  async recording({ open, take }) {
    const page = await open(
      { full: true, ready: ["openrouter"] },
      "settings",
      "playbooks",
    );
    const { recordings, mac, sign } = page.world;
    const [book] = page.world.personal.playbooks().slice(1);
    await recordings.start(book.id);
    const event = (action, role, name, more) =>
      mac.now().watch.on({
        at: 1,
        app: "Books",
        window: "Invoices",
        action,
        target: { role, name },
        ...more,
      });
    event("press", "button", "New invoice", { after: "New invoice" });
    event("fill", "text box", "Month", { text: "March" });
    event("fill", "text box", "Customer", { text: "Bo Smith" });
    event("press", "button", "Save", { after: "Saved" });
    await sign.act.finish();
    await recordings.suggest();
    await page.run('go("recording")');
    await page.sees("New recording");
    await take(page, "recording-draft");
    await page.click("Save recording");
    await page.sees("Saved. Say");
    const { personal } = page.world;
    const [saved] = personal.recordings();
    const more = { inputs: [], steps: saved.steps.slice(0, 2) };
    await personal.saveRecording({
      ...saved,
      ...more,
      id: "r-0000000b",
      playbookId: "general",
      name: "Tidy up the desktop",
      purpose: "Puts the pictures into one folder",
    });
    page.world.saved.library.addRun("general", {
      at: Date.now(),
      seconds: 9,
      result: "done",
      usd: 0,
      unknown: 0,
      planCalls: 0,
      recording: "r-0000000b",
    });
    await page.sees("Tidy up the desktop");
    await page.run('go("recordings")');
    await page.sees("last run");
    await take(page, "recordings");
    await page.run(`go("playbooks", { id: "${book.id}" })`);
    await page.sees("Allowed apps");
    await page.run(
      'document.querySelector("[id^=place-]").closest(".group").scrollIntoView()',
    );
    await take(page, "recording-playbook");
    await page.click("Add an existing one…");
    await page.sees("Add a recording to this playbook");
    await take(page, "recording-add");
    await page.press("Escape");
    page.close();
  },
  async setup({ open, take }) {
    const page = await open({}, "setup");
    await take(page, "setup-1-connect");
    await page.click("OpenRouter");
    await page.type("#key", keyOf("sk-or-v1-"));
    await page.click("Connect");
    await page.sees("Connected");
    await page.click("Continue");
    await page.sees("How Isaac hears you");
    await take(page, "setup-2-hear");
    await page.click("Continue");
    await page.sees("What your Mac asks");
    await page.click("Allow Accessibility");
    await page.sees("Allowed");
    await take(page, "setup-3-permissions");
    await page.click("Later");
    await page.sees("Isaac is ready");
    await take(page, "setup-4-ready");
    page.close();
  },
  async settings({ open, take }) {
    const page = await open(
      { full: true, ready: ["openrouter", "chatgpt"] },
      "settings",
      "ai",
    );
    for (const section of sections) {
      await page.run(`go(${JSON.stringify(section)})`);
      await take(page, "settings-" + section);
    }
    await page.run('go("playbooks")');
    await page.click("Weekly invoices");
    await page.sees("Facts about this job.");
    await take(page, "settings-playbook");
    await page.run(
      'document.getElementById("main").scrollTop = document.getElementById("main").scrollHeight',
    );
    await take(page, "settings-playbook-end");
    await page.click("Delete this playbook…");
    await page.sees("This will be gone:");
    await take(page, "dialog-delete");
    await page.press("Escape");
    await page.run('go("commands")');
    const { agents } = page.world;
    agents.states.codex = "missing";
    await page.click("Connect Claude Code");
    await page.sees("claude mcp add");
    await take(page, "dialog-agent");
    await page.click("Connect");
    await page.sees("Works.");
    await take(page, "dialog-agent-works");
    await page.click("Done");
    await page.until('!document.querySelector("dialog")');
    agents.states.codex = "other";
    agents.points = "/x/other";
    await page.run('go("commands")');
    await page.click("Connect Codex");
    await page.sees("/x/other");
    await take(page, "dialog-agent-replace");
    await page.press("Escape");
    agents.states.codex = "none";
    await page.run('go("commands")');
    await page.click("Test Claude Code");
    await page.sees("Works.");
    await page.run(
      'document.getElementById("use-outside").closest(".group").scrollIntoView()',
    );
    await take(page, "settings-agents");
    await page.run(
      'document.getElementById("main").scrollTop = document.getElementById("main").scrollHeight',
    );
    await take(page, "settings-agents-any");
    await page.click("Disconnect Claude Code");
    await page.sees("claude mcp remove");
    await take(page, "dialog-agent-disconnect");
    await page.press("Escape");
    await page.run('go("voice")');
    await page.click("ElevenLabs");
    await page.type("#key", "sk_" + "0123456789abcdef");
    await page.click("Connect");
    await page.click("Scribe v2");
    await page.sees("as sound.");
    await page.sees("Scribe v3");
    await take(page, "settings-voice-service");
    await placeTab(page, "On this Mac");
    await page.sees("Nemotron");
    await take(page, "settings-voice-local-helps");
    await page.run('go("privacy")');
    await take(page, "settings-privacy-service");
    page.world.login.mayStart = false;
    await page.run('go("shortcuts")');
    await page.click("Open Isaac when you log in");
    await page.sees("doesn’t open Isaac yet");
    await take(page, "settings-login-waits");
    await page.run('go("ai")');
    await page.click("OpenAI");
    await take(page, "dialog-provider-key");
    await page.press("Escape");
    await page.click("OpenAI-compatible");
    await take(page, "dialog-provider-server");
    await page.type("#server-name", "My vLLM");
    await page.type("#server-address", "http://127.0.0.1:8000/v1");
    await page.click("Connect");
    await page.sees("Which model of My vLLM?");
    await take(page, "dialog-provider-model");
    await page.click("Choose later");
    await page.sees("http://127.0.0.1:8000/v1");
    await take(page, "settings-ai-server");
    await page.click("Fast");
    await page.sees("Claude Haiku 4.5");
    await page.click("Claude Haiku 4.5");
    await take(page, "dialog-model");
    page.close();
  },
};

module.exports = {
  tests: { ...tests, ...passwords.tests },
  pictures: { ...pictures, ...passwords.pictures },
};
