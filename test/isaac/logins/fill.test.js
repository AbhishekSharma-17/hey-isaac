// Signing in with a saved login: which site, which question, and what ends it.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { signIn } = require("../../../app/isaac/sign-in");
const { amazon, secondAmazon, secrets } = require("../pretend/logins");
const {
  amazonUrl,
  onePage,
  page,
  password,
  setup,
  twoPages,
  until,
  user,
} = require("./setup");

const amazonSite = "https://www.amazon.in";
const click = (s, more) =>
  s.onAnswer({ answer: "yes", lasts: "once", ...more });

test("PWD-1 without the feature, or on a computer without it, the user signs in", async () => {
  for (const options of [{ isOn: false }, { logins: null }]) {
    const s = setup(options);
    assert.equal(s.logins.isOn(), false);
    const { status, message, data } = await s.signIn("Amazon");
    assert.deepEqual([status, message], ["refused", signIn]);
    assert.deepEqual(data, { result: "needs_user" });
    assert.deepEqual(s.pauses(), [["login", "t1", signIn]]);
    assert.deepEqual(s.asked, []);
    const names = s.mac.calls.map(([name]) => name);
    assert.ok(!names.some((name) => name.startsWith("logins.")), names);
  }
});

test("PWD-4 PWD-5 one page: the question names login and site, then both boxes are filled", async () => {
  const s = setup();
  const { status, message, data } = await s.signIn();
  assert.equal(status, "done");
  assert.deepEqual(data, { result: "filled", label: "Amazon, work" });
  assert.equal(message, "The login “Amazon, work” was filled in.");
  const [ask, ...more] = s.asked;
  assert.equal(more.length, 0);
  assert.equal(ask.kind, "password");
  assert.equal(ask.target, amazonSite);
  assert.equal(ask.content, "Isaac will fill it and press Sign in once.");
  assert.deepEqual(ask.receipt, [{ label: "Login", value: "Amazon, work" }]);
  assert.equal(s.text("u"), secrets.username);
  assert.equal(s.text("p"), secrets.password);
});

test("PWD-4 two pages: one question while the address stays, a new one for another address", async () => {
  const same = setup({
    shows: twoPages(page(amazonSite + "/ap/password", password)),
  });
  assert.equal((await same.signIn()).data.result, "filled");
  assert.equal(same.asked.length, 1);
  assert.equal(same.count("fill"), 2);

  const known = setup({ shows: twoPages(page(secrets.site + "/x", password)) });
  assert.equal((await known.signIn()).data.result, "filled");
  assert.deepEqual(
    known.asked.map((a) => a.target),
    [amazonSite, secrets.site],
  );

  const strange = setup({
    shows: twoPages(page("https://amazon.in.example.net/", password)),
  });
  const { status, data } = await strange.signIn();
  assert.deepEqual([status, data.result], ["refused", "wrong_site"]);
  assert.equal(strange.asked.length, 1);
  assert.equal(strange.text("p"), "");
});

test("PWD-4 a page that never asks for the password is the user’s", async () => {
  const s = setup({
    shows: twoPages(page(amazonSite + "/code", user)),
    limits: { nextPage: 60 },
  });
  assert.equal((await s.signIn()).data.result, "needs_user");
  assert.equal(s.count("fill"), 1);
  assert.equal(s.pauses().length, 1);
});

test("PWD-4 only the site itself fits: no other address, no http, no frame, no unknown page", async () => {
  for (const [shows, result] of [
    [page("https://www.amazon.in.evil.example/", user, password), "no_match"],
    [page("https://www.arnazon.in/", user, password), "no_match"],
    [page("https://www.xn--amazn-mye.in/", user, password), "no_match"],
    [page("https://www.amazon.in:8443/", user, password), "no_match"],
    [page("https://amazon.in/", user, password), "no_match"],
    [page("http://www.amazon.in/", user, password), "needs_user"],
    [page("https://www.amazon.in@evil.example/", password), "needs_user"],
    [{ ...onePage(), isFramed: true }, "needs_user"],
    [{ ...onePage(), web: "empty" }, "needs_user"],
    [page(amazonUrl), "needs_user"],
  ]) {
    const s = setup({ shows });
    const { data, message } = await s.signIn("Amazon, work");
    assert.equal(data.result, result, shows.page.url);
    assert.equal(message, signIn); // never why
    assert.equal(s.count("fill"), 0);
    assert.deepEqual(s.asked, []);
    assert.equal(s.pauses().length, 1);
  }
});

test("PWD-4 only the very page of the question is filled: no other address, page, window or browser", async () => {
  const safari = { pid: 999, name: "Safari", bundle: "com.apple.Safari" };
  for (const [what, change] of Object.entries({
    "another address": page("https://evil.example/", user, password),
    "another page of the site": page(amazonSite + "/other", user, password),
    "another window": { windowNumber: 2 },
    "another browser": { app: safari },
  })) {
    const s = setup({
      answer(window) {
        s.mac.change(change);
        click(window);
      },
    });
    const { status, data, message } = await s.signIn();
    assert.deepEqual([status, data.result], ["refused", "needs_user"], what);
    assert.equal(message, signIn);
    assert.equal(s.count("fill"), 0, what);
    assert.deepEqual([s.text("u"), s.text("p")], ["", ""]);
  }
});

test("PWD-4 the second page counts only in the window of the question", async () => {
  const next = page(amazonSite + "/ap/password", password);
  const s = setup({ shows: twoPages({ ...next, windowNumber: 2 }) });
  assert.equal((await s.signIn()).data.result, "needs_user");
  assert.equal(s.count("fill"), 1);
  assert.equal(s.text("p"), "");
});

test("PWD-4 a page that changes behind the finger window is the user’s", async () => {
  const s = setup();
  const { unlock } = s.mac.logins;
  s.mac.logins.unlock = async (...args) => {
    const got = await unlock(...args);
    s.mac.change(page(amazonSite + "/other", user, password));
    return got;
  };
  assert.equal((await s.signIn()).data.result, "needs_user");
  assert.deepEqual(s.asked, []);
});

test("PWD-4 more logins than a question can show: the user signs in", async () => {
  const saved = (n) =>
    Array.from({ length: n }, (_, i) => ({
      ...amazon,
      id: String(i).padStart(32, "0"),
      label: `Amazon ${i}`,
    }));
  const many = setup({ logins: { saved: saved(31) } });
  assert.equal((await many.signIn()).data.result, "needs_user");
  assert.deepEqual(many.asked, []);
  assert.match(many.pauses()[0][2], /^More than 30 saved logins fit here/);
  const some = setup({ logins: { saved: saved(30) }, answer: "no" });
  await some.signIn();
  assert.equal(some.asked[0].picks.length, 30);
});

test("PWD-4 the hint only sorts. Of two logins that fit, the user clicks one", async () => {
  const s = setup({
    logins: { saved: [amazon, secondAmazon] },
    answer(window) {
      window.onAnswer({ answer: "yes", lasts: "once" }); // no pick: no yes
      window.onAnswer({ answer: "yes", lasts: "once", pick: 2 });
      window.onAnswer({ answer: "yes", lasts: "once", pick: "length" });
      click(window, { pick: 1 });
    },
  });
  const { data } = await s.signIn("home amazon");
  assert.deepEqual(s.asked[0].picks, ["Amazon, home", "Amazon, work"]);
  assert.equal(s.asked[0].answers, "click"); // a voice can't say which
  assert.deepEqual(data, { result: "filled", label: "Amazon, work" });

  const other = setup({ shows: page("https://bank.example/", password) });
  assert.equal((await other.signIn("Amazon, work")).data.result, "no_match");
});

test("PWD-5 “Allow Amazon” counts in silence. “Allow”, typed words and noise don’t", async () => {
  for (const [words, isYes] of [
    [{ text: "Allow Amazon" }, true],
    [{ text: "Allow" }, false],
    [{ text: "yes" }, false],
    [{ text: "Allow Google" }, false],
    [{ text: "Allow Amazon", source: "typed" }, false],
    [{ text: "Allow Amazon", noise: true }, false],
  ]) {
    const s = setup({
      async answer({ onAnswer }) {
        s.mac.change({ sound: !!words.noise });
        await s.gate.answer({
          askId: s.open.askId,
          answer: "yes",
          by: words.source === "typed" ? "typed" : "voice",
          heard: words.text,
          startedAt: Date.now() - 5,
          endedAt: Date.now(),
        });
        onAnswer({ answer: "no" });
      },
    });
    s.gate.on("ask", (ask) => (s.open = ask));
    const { data } = await s.signIn();
    assert.equal(data.result, isYes ? "filled" : "declined", words.text);
    assert.equal(s.open.sayWord, "amazon");
  }
});

test("PWD-5 “click only”: the question offers no voice, and a spoken yes does nothing", async () => {
  for (const voice of [false, undefined, "yes", 1]) {
    const s = setup({
      logins: { saved: [{ ...amazon, voice }] },
      async answer({ onAnswer }) {
        await s.gate.answer({
          askId: s.open.askId,
          answer: "yes",
          by: "voice",
          heard: "Allow Amazon",
          startedAt: Date.now() - 5,
          endedAt: Date.now(),
        });
        onAnswer({ answer: "no" });
      },
    });
    s.gate.on("ask", (ask) => (s.open = ask));
    assert.equal((await s.signIn()).data.result, "declined", String(voice));
    assert.equal(s.open.answers, "click");
    assert.equal(s.open.sayWord, undefined);
  }
});

test("PWD-5 PWD-9 for another program the question names it, and only a click counts", async () => {
  const s = setup({ from: "tool" });
  assert.equal((await s.signIn()).data.result, "filled");
  assert.equal(s.asked[0].answers, "click");
  assert.deepEqual(s.asked[0].receipt.at(-1), {
    label: "Asked by",
    value: "Claude Code",
  });
});

test("PWD-5 a no, and nobody there, fill nothing", async () => {
  const s = setup({ answer: "no" });
  const { status, data } = await s.signIn();
  assert.deepEqual([status, data.result], ["refused", "declined"]);
  assert.equal(s.count("fill"), 0);
  assert.equal(s.pauses().length, 0);
});

test("PWD-5 PWD-13 a no at the question or the finger holds until the user does something", async () => {
  for (const [options, windows] of [
    [{ answer: "no" }, (s) => s.asked.length],
    [{ logins: { finger: "declined" } }, (s) => s.count("unlock")],
  ]) {
    const s = setup(options);
    for (let i = 0; i < 10; i++) {
      const { status, data } = await s.signIn();
      assert.deepEqual([status, data.result], ["refused", "declined"]);
    }
    assert.equal(windows(s), 1);
    s.carryOn();
    await s.signIn();
    await s.signIn();
    assert.equal(windows(s), 2);
    s.otherTask();
    await s.signIn();
    assert.equal(windows(s), 3);
  }
});

test("PWD-5 a yes counts for 60 seconds, and for a second page until 2 minutes are over", async () => {
  const s = setup({
    answer(window) {
      click(window);
      s.skip(61_000);
    },
  });
  assert.equal((await s.signIn()).data.result, "needs_user");
  assert.equal(s.count("fill"), 0);

  for (const [ms, result] of [
    [100_000, "filled"],
    [121_000, "needs_user"],
  ]) {
    const next = page(amazonSite + "/ap/password", password);
    const shows = twoPages(next);
    const two = setup({
      shows: {
        ...shows,
        onEnter(c) {
          shows.onEnter(c);
          two.skip(ms);
        },
      },
      limits: { nextPage: 1e6 },
    });
    assert.equal((await two.signIn()).data.result, result, String(ms));
    assert.equal(two.asked.length, 1);
    assert.equal(two.text("p") !== "", result === "filled");
  }
});

test("PWD-5 the yes counts once. The next sign-in asks again", async () => {
  const s = setup();
  await s.signIn();
  s.mac.change(onePage());
  await s.signIn();
  assert.equal(s.asked.length, 2);
});

test("PWD-5 PWD-6 Stop in the middle of a password: the box is empty and nothing is pressed", async () => {
  let letters = 0;
  let pressed = 0;
  const s = setup({
    shows: {
      ...onePage(),
      onLetter: async (kind) => {
        if (kind === "password" && ++letters === 4) await s.stop();
      },
      onEnter: () => pressed++,
    },
  });
  const { status, message } = await s.signIn();
  assert.deepEqual(
    [status, message],
    ["refused", "Stopped. Nothing was done."],
  );
  assert.deepEqual([letters, pressed, s.text("p")], [4, 0, ""]);
  assert.deepEqual(s.told, []);
});

test("PWD-6 a box that can’t be emptied: the user is told", async () => {
  const s = setup({
    shows: {
      ...onePage(),
      cannotEmpty: true,
      onLetter: async (kind) => kind === "password" && (await s.stop()),
    },
  });
  await s.signIn();
  assert.deepEqual(s.told, [
    "I stopped, but I couldn’t empty the password box. Please empty it yourself.",
  ]);
});

test("PWD-5 Stop, Pause or a correction during the question ends it, also after a yes", async () => {
  const s = setup({
    async answer(window) {
      await s.stop();
      click(window);
    },
  });
  assert.equal((await s.signIn()).message, "Stopped. Nothing was done.");
  assert.equal(s.count("fill"), 0);
  s.carryOn();
  assert.equal(s.count("fill"), 0); // the old yes does nothing any more
});

test("PWD-5 switched off in the middle, nothing is filled", async () => {
  const s = setup({
    answer(window) {
      s.settings.passwords = false;
      click(window);
    },
  });
  await s.signIn();
  assert.equal(s.count("fill"), 0);
});

test("PWD-6 what goes wrong in the library says nothing, locks, and is the user’s turn", async () => {
  const told = [];
  const usual = console.error;
  console.error = (...args) => told.push(args.map(String).join(" "));
  try {
    for (const name of ["page", "state", "matches", "fill"]) {
      const s = setup();
      s.mac.vault.next("logins." + name, { fails: secrets.password });
      const result = await s.signIn();
      assert.equal(result.data.result, "needs_user", name);
      assert.ok(!JSON.stringify(result).includes(secrets.password));
      assert.equal(s.count("lock"), 1, name);
    }
    const s = setup({ limits: { fill: 20 } });
    s.mac.vault.next("logins.fill", { never: true });
    assert.equal((await s.signIn()).data.result, "needs_user");
    assert.equal(s.count("lock"), 1);
  } finally {
    console.error = usual;
  }
  assert.ok(!told.join().includes(secrets.password));
});

test("PWD-7 a library that says more than it may is not believed", async () => {
  const s = setup();
  s.mac.vault.next("logins.matches", {
    answer: [{ ...amazon, protected: false }],
  });
  const result = await s.signIn();
  assert.equal(result.data.result, "needs_user");
  assert.deepEqual(s.asked, []);
  s.mac.vault.next("logins.fill", { answer: secrets.password });
  s.carryOn();
  const second = await s.signIn();
  assert.equal(second.data.result, "needs_user");
  assert.ok(!JSON.stringify([result, second, s.asked]).includes("secret"));
});

test("PWD-13 a locked store asks for the finger once. No finger, no login", async () => {
  const open = setup();
  await open.signIn();
  assert.equal(open.count("unlock"), 1);
  const already = setup({ logins: { locked: false } });
  await already.signIn();
  assert.equal(already.count("unlock"), 0);
  for (const [finger, result, words] of [
    ["declined", "declined", null],
    ["too_many", "locked", /Too many wrong tries/],
  ]) {
    const s = setup({ logins: { finger } });
    const { data, message } = await s.signIn();
    assert.equal(data.result, result);
    assert.equal(s.count("matches"), 0);
    if (!words) continue;
    assert.equal(message, "The logins are locked.");
    assert.match(s.pauses()[0][2], words);
  }
});

test("PWD-13 a locked keychain is asked once, and again only after the user did something", async () => {
  const s = setup({
    logins: { place: "keychain", keychain: "works", broken: "keychain_locked" },
  });
  const asks = () => s.vault.calls.length;
  assert.equal((await s.signIn()).data.result, "locked");
  assert.match(s.pauses()[0][2], /^Your Mac’s keychain is locked\. Unlock it/);
  const once = asks();
  assert.equal(s.count("state"), 1);
  for (let i = 0; i < 20; i++) {
    assert.equal((await s.signIn()).data.result, "locked");
    await s.logins.state();
  }
  s.otherTask();
  await s.signIn();
  s.mac.tell("lock", { state: "unlocked" });
  await s.logins.state();
  assert.equal(asks(), once);

  s.carryOn(); // “carry on” is the user, and that is one more try
  s.otherTask();
  assert.equal(asks(), once);
  assert.equal((await s.logins.state(true)).broken, "keychain_locked");
  assert.equal(asks(), once + 1);
  s.vault.change({ broken: undefined });
  assert.equal((await s.logins.state(true)).broken, undefined);
  assert.equal((await s.signIn()).data.result, "filled");
});

test("PWD-13 “carry on” tries a locked keychain once more", async () => {
  const s = setup({
    logins: { place: "keychain", keychain: "works", broken: "keychain_locked" },
  });
  await s.signIn();
  s.carryOn();
  await s.signIn();
  await s.signIn();
  assert.equal(s.count("state"), 2);
  assert.equal(s.count("unlock"), 0);
});

test("PWD-13 a store that doesn’t open says why to the user, and only “locked” to the AI", async () => {
  for (const [vault, words] of [
    [{ broken: "file_refused" }, /Isaac didn’t write this file/],
    [{ broken: "chip_gone", ways: ["chip"] }, /security chip is gone/],
    [{ broken: "entry_changed", ways: ["chip"] }, /changed Isaac’s entry/],
  ]) {
    const s = setup({ logins: vault });
    const { data, message } = await s.signIn();
    assert.equal(data.result, "locked");
    assert.equal(message, "The logins are locked.");
    assert.match(s.pauses()[0][2], words);
    assert.equal(s.count("unlock"), 0);
  }
  // The master password still opens this one.
  const s = setup({ logins: { broken: "chip_gone" } });
  s.vault.next("logins.unlock", { answer: "open" });
  await s.signIn();
  assert.equal(s.count("unlock"), 1);
});

test("PWD-13 no store, or a Keychain way that has ended: the user signs in as before", async () => {
  for (const vault of [
    { place: null },
    { place: "keychain", keychain: "ended" },
  ]) {
    const s = setup({ logins: vault });
    assert.equal((await s.signIn()).message, signIn);
    assert.equal(s.count("unlock"), 0);
  }
});

test("PWD-13 two days before the Keychain way ends the user hears it once", async () => {
  const endsAt = new Date(2027, 0, 1, 12).getTime(); // a Friday
  const s = setup({
    logins: { place: "keychain", keychain: "ends_soon", endsAt },
  });
  await s.logins.state();
  await s.logins.state();
  await s.signIn();
  assert.equal(s.told.length, 1);
  assert.match(s.told[0], /^Your Keychain logins stop working on Friday\./);
});

test("PWD-13 a locked screen, sleep, the switch and “Lock now” lock the logins", async () => {
  const s = setup();
  for (const [n, state] of ["locked", "sleeping"].entries()) {
    s.vault.change({ locked: false });
    s.mac.tell("lock", { state });
    await until("the lock", () => s.vault.now().locked);
    assert.equal(s.count("lock"), n + 1);
  }
  s.vault.change({ locked: false });
  await s.logins.lock();
  assert.equal(s.vault.now().locked, true);
  s.vault.change({ locked: false });
  s.personal.tell("change", "passwords", false);
  await until("the lock", () => s.vault.now().locked);
});

test("PWD-2 only the four windows of the computer open", async () => {
  const s = setup();
  for (const which of ["add", "list", "setup", "move"])
    assert.equal(await s.logins.window(which), undefined);
  await assert.rejects(s.logins.window("export"));
  assert.equal(s.count("window"), 4);
});
