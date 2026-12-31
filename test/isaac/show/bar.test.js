// The bar without real windows: typing, its buttons, its place, and Quiet.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { clock, pass, place, setUp, steps, task } = require("./fakes");

const words = (n) => "word ".repeat(Math.ceil(n / 5)).slice(0, n - 1) + ".";
const off = { on: false, reason: "user" };
const say = (s, look, text = "") =>
  s.show.state({ look, text, mic: off, waiting: 0 });
const tell = (s, id, text) => {
  s.show.start(id);
  s.show.append(id, text);
  s.show.end(id);
};
const point = (label) => ({ tool: "point", ref: 1, ...(label && { label }) });

test("ASK-3 what is typed goes to Tasks whole, as a typed request", async (t) => {
  clock(t);
  const s = setUp();
  s.ear.tell("Call", { action: "open", phase: "once", source: "key" });
  assert.equal(s.win("bar").hasKeyboard, 1);
  const text = "ä".repeat(20_000);
  await s.win("bar").on.typed({ text, startedAt: 999_000 });
  const [, final] = s.tasks.calls.find(([name]) => name === "offer");
  assert.equal(final.text, text);
  assert.equal(final.source, "typed");
  assert.equal(final.startedAt, 999_000);
});

test("ASK-3 more than 20,000 characters is refused with a message and all of it comes back", async (t) => {
  clock(t);
  const s = setUp();
  s.ear.tell("Call", { action: "open", phase: "once", source: "key" });
  const text = "x".repeat(20_001);
  await s.win("bar").on.typed({ text });
  await pass(t);
  assert.ok(!s.tasks.calls.some(([name]) => name === "offer"));
  assert.equal(s.view("bar").refused.text, text);
  assert.match(s.view("bar").refused.why, /20,000.*Nothing was sent/);
});

test("ASK-3 a request that Tasks refuses or loses comes back into the box", async (t) => {
  clock(t);
  const s = setUp();
  s.ear.tell("Call", { action: "open", phase: "once", source: "key" });
  s.tasks.next("offer", { fails: "gone" }, { answer: "pass" });
  await s.win("bar").on.typed({ text: "one" });
  assert.equal(s.view("bar").refused.text, "one");
  await s.win("bar").on.typed({ text: "two" });
  assert.equal(s.view("bar").refused.text, "two");
});

test("the bar and the card make room for a marked thing, and the bar comes back", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", words(300));
  say(s, "listening");
  await pass(t);
  const [bar, card] = [s.win("bar"), s.win("card")];
  card.on.size({ width: 380, height: 300 });
  const [home, was] = [bar.at, card.at];
  s.show.mark("a", point(), place(home.x + 10, home.y + 5, 60, 20));
  s.show.mark("a", point(), place(was.x + 10, was.y + 250, 60, 20));
  assert.ok(bar.at.y > 700, "at the lower edge");
  assert.notDeepEqual([card.at.x, card.at.y], [was.x, was.y]);
  s.show.clear();
  assert.deepEqual(bar.at, home);
});

test("a bar that grows over a marked thing makes room as well", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "Here.");
  await pass(t);
  const bar = s.win("bar");
  s.show.mark("a", point(), place(bar.at.x + 20, bar.at.y + 80, 60, 20));
  const { y } = bar.at;
  bar.on.size({ width: 420, height: 130 });
  assert.ok(bar.at.y > y + 500);
});

test("a bar and a card that the user moved stay where they are", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", words(300));
  await pass(t);
  const card = s.win("card");
  card.on.size({ width: 380, height: 300 });
  card.at = { ...card.at, x: 300, y: 300 };
  card.moved();
  s.show.mark("a", point(), place(320, 320, 60, 20));
  assert.deepEqual([card.at.x, card.at.y], [300, 300]);
});

test("SET-7 quiet keeps the card, the marks and all text off the screen", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", words(300));
  s.show.mark("a", point(), place(10, 10, 20, 20));
  await pass(t);
  s.show.quiet(true);
  assert.ok(s.opened.every((w) => !w.isShown));
  say(s, "working", "Opening Mail");
  tell(s, "b", words(200));
  tell(s, "c", "Short.");
  s.show.mark("c", point(), place(10, 10, 20, 20));
  s.ear.tell("Partial", { utteranceId: "u", text: "secret", at: 1 });
  s.ear.tell("Call", { action: "open", phase: "once", source: "key" });
  await pass(t, 500);
  s.win("card").on.size({ width: 380, height: 200 });
  assert.ok(s.opened.every((w) => !w.isShown || w.kind === "bar"));
  const { text, partial, answers } = s.view("bar");
  assert.deepEqual([text, partial, answers], ["", "", []], "only its buttons");
  assert.equal(s.marks().length, 0);
  s.show.quiet(false);
  await pass(t);
  assert.ok(s.win("card").isShown, "nothing was lost");
});

test("SET-7 a question stays while it is quiet, and nothing but the question", async (t) => {
  clock(t);
  const s = setUp({ settings: { quiet: true } });
  tell(s, "a", "Private.");
  s.tasks.tell("change", [
    task({
      state: "waiting",
      reason: "answer",
      steps: steps(["One", "done"], ["Two", "doing"]),
    }),
  ]);
  say(s, "asking", "Which Priya?");
  await pass(t);
  assert.ok(s.win("bar").isShown);
  const { text, answers, count } = s.view("bar");
  assert.deepEqual([text, answers, count], ["Which Priya?", [], null]);
  assert.equal(s.all("card").filter((w) => w.isShown).length, 0);
  say(s, "working", "Opening Mail");
  await pass(t);
  assert.ok(s.win("bar").isShown, "Pause and Stop stay");
  assert.equal(s.view("bar").text, "");
  say(s, "ready");
  await pass(t);
  assert.ok(!s.win("bar").isShown);
});

test("SET-7 the switch in the settings works at once, and from the start", async (t) => {
  clock(t);
  const s = setUp();
  say(s, "working", "Opening Mail");
  await pass(t);
  assert.ok(s.win("bar").isShown);
  s.personal.tell("change", "quiet", true);
  assert.equal(s.view("bar").text, "");
});

test("the buttons reach their part, and one that fails says so", async (t) => {
  clock(t);
  const s = setUp();
  say(s, "paused", "Paused.");
  await pass(t);
  const { on } = s.win("bar");
  on.pause();
  on.stop();
  on.mic(false);
  s.tasks.next("resume", { fails: "gone" });
  on.resume();
  await pass(t);
  for (const name of ["pause", "stop"])
    assert.ok(s.tasks.calls.some(([f, how]) => f === name && how === "button"));
  assert.ok(s.ear.calls.some(([f, is]) => f === "mic" && is === false));
  assert.deepEqual(s.view("bar").answers[0].notes, ["I couldn’t go on."]);
});

test("one ×: it closes the bar and turns the microphone off, and the task goes on", async (t) => {
  clock(t);
  const s = setUp();
  say(s, "working", "Opening Mail");
  s.ear.tell("MicState", { on: true });
  await pass(t);
  s.win("bar").on.hide();
  await pass(t);
  assert.ok(!s.win("bar").isShown);
  assert.deepEqual(
    s.ear.calls.filter(([f]) => f === "mic"),
    [["mic", false]],
  );
  assert.ok(!s.tasks.calls.some(([f]) => ["stop", "pause"].includes(f)));
  say(s, "working", "Writing to Priya");
  await pass(t);
  assert.ok(!s.win("bar").isShown, "the next step doesn’t bring it back");
  say(s, "asking", "Which Priya?");
  await pass(t);
  assert.ok(s.win("bar").isShown, "a question does");
});

test("choose() shows buttons of its own and tells which one was clicked", async (t) => {
  clock(t);
  const s = setUp();
  const chosen = [];
  const choices = ["save", "ignore"];
  s.show.choose({ text: "I like tea", choices }, (c) => chosen.push(c));
  await pass(t);
  assert.deepEqual(s.view("bar").doubt, { text: "I like tea", choices });
  s.win("bar").on.choose("save");
  await pass(t);
  assert.deepEqual(chosen, ["save"]);
  assert.equal(s.view("bar").doubt, null);
});

test("words count as pasted unless the page says that they were typed", async (t) => {
  clock(t);
  const s = setUp();
  s.ear.tell("Call", { action: "open", phase: "once", source: "key" });
  await s.win("bar").on.typed({ text: "a", pasted: false });
  await s.win("bar").on.typed({ text: "b", pasted: true });
  await s.win("bar").on.typed({ text: "c" });
  const offers = s.tasks.calls.filter(([name]) => name === "offer");
  assert.deepEqual(
    offers.map(([, final]) => final.pasted),
    [false, true, true],
  );
});

test("an unused bar goes away, one with something to say stays", async (t) => {
  clock(t);
  const s = setUp();
  s.ear.tell("Call", { action: "open", phase: "once", source: "wake" });
  await pass(t, 5000);
  assert.ok(s.win("bar").isShown);
  await pass(t, 1500);
  assert.ok(!s.win("bar").isShown);
  tell(s, "a", "Done.");
  await pass(t, 20_000);
  assert.ok(s.win("bar").isShown);
  await pass(t, 20_000);
  assert.ok(!s.win("bar").isShown);
});

test("Esc in the bar closes the answer and hides a bar without work", async (t) => {
  clock(t);
  const s = setUp();
  tell(s, "a", "Done.");
  await pass(t);
  s.win("bar").on.leave();
  assert.ok(!s.win("bar").isShown);
  say(s, "working", "Opening Mail");
  await pass(t);
  s.win("bar").on.leave();
  assert.ok(s.win("bar").isShown);
});

test("SET-7 a short answer from the quiet time is there afterwards, also after a while", async (t) => {
  clock(t);
  const s = setUp();
  s.show.quiet(true);
  tell(s, "a", "Done.");
  await pass(t, 60_000);
  s.show.quiet(false);
  await pass(t);
  assert.ok(s.win("bar").isShown);
  assert.equal(s.view("bar").answers[0].text, "Done.");
});

test("SET-7 no answer from the quiet time is lost behind a later one", async (t) => {
  clock(t);
  const s = setUp();
  s.show.quiet(true);
  tell(s, "a", "One.");
  tell(s, "b", words(200));
  await pass(t, 10_000);
  tell(s, "c", "Two.");
  tell(s, "d", words(210));
  await pass(t, 10_000);
  s.show.quiet(false);
  await pass(t);
  const texts = () => s.view("bar").answers.map((a) => a.text);
  assert.deepEqual(texts(), ["One.", "Two."]);
  assert.equal(s.view("card").text, words(200));
  assert.equal(s.view("card").more, 1);
  // Saying it again must not give them more time.
  await pass(t, 20_000);
  s.show.quiet(false);
  await pass(t, 11_000);
  assert.ok(!s.win("bar").isShown);
});

test("a doubt goes when you say it again, but not by its own words", async (t) => {
  clock(t);
  const s = setUp();
  const say = (text) =>
    s.ear.tell("Final", {
      utteranceId: "u",
      text,
      startedAt: 1,
      endedAt: 2,
      source: "spoken",
    });
  s.show.choose({ text: "blue", choices: ["save"] }, () => {});
  say("blue");
  await pass(t);
  assert.equal(s.view("bar").doubt.text, "blue");
  say("take the blue one");
  await pass(t);
  assert.equal(s.view("bar").doubt, null);
});

const press = (s, source = "key") =>
  s.ear.tell("Call", { action: "open", phase: "once", source });
const mics = (s) =>
  s.ear.calls.filter(([name]) => name === "mic").map(([, on]) => on);
/** The pretend Ear, that also says how the microphone is. */
function withMic(settings, state = (on) => ({ on, reason: "user" })) {
  const s = setUp({
    settings,
    answers: {
      ear: {
        mic(wanted) {
          const { on, reason } = state(!!wanted);
          const now = { on, ...(!on && { reason }) };
          s.ear.tell("MicState", now);
          return now;
        },
      },
    },
  });
  return s;
}

test("CAL-6 the shortcut closes an open bar, and a draft and a running task stay", async (t) => {
  clock(t);
  const s = setUp({ settings: { whenOpened: "type" } });
  press(s);
  const bar = s.win("bar");
  assert.ok(bar.isShown);
  bar.on.draft(true);
  say(s, "working", "Reading");
  await pass(t);
  press(s);
  await pass(t);
  assert.ok(!bar.isShown && bar.gaveBack);
  // More of the same work doesn't bring it back. News for the user does.
  say(s, "thinking", "Still reading");
  await pass(t);
  assert.ok(!bar.isShown);
  assert.ok(!s.tasks.calls.some(([name]) => name === "stop"));
  say(s, "asking", "Which one?");
  await pass(t);
  assert.ok(bar.isShown);
  assert.equal(s.win("bar"), bar, "the same page, with the draft in it");
});

test("CAL-6 a bar without the keyboard gets it from the shortcut", async (t) => {
  clock(t);
  const s = setUp({ settings: { whenOpened: "type" } });
  press(s);
  s.win("bar").left(); // the user clicked into another app
  press(s);
  assert.ok(s.win("bar").isShown);
  assert.equal(s.win("bar").hasKeyboard, 2);
});

test("CAL-6 Type leaves the microphone as it is, and the name gives the text box the cursor", async (t) => {
  clock(t);
  const s = withMic({ whenOpened: "type" });
  press(s);
  press(s);
  await pass(t);
  assert.deepEqual(mics(s), []);
  press(s, "wake");
  assert.equal(s.win("bar").hasKeyboard, 2);
  const listens = withMic({ whenOpened: "listen" });
  press(listens, "wake");
  assert.equal(listens.win("bar").hasKeyboard, 0);
});

test("CAL-6 Listen turns the microphone on, and off again only if it did", async (t) => {
  clock(t);
  const settings = { whenOpened: "listen" };
  const s = withMic(settings);
  press(s);
  await pass(t);
  assert.equal(s.win("bar").hasKeyboard, 1);
  assert.deepEqual(mics(s), [true]);
  press(s);
  await pass(t);
  assert.deepEqual(mics(s), [true, false]);
  assert.ok(!s.win("bar").isShown);
  // The user's own stays on.
  s.ear.tell("MicState", { on: true });
  press(s);
  await pass(t);
  press(s);
  await pass(t);
  assert.equal(mics(s).length, 2);
  assert.ok(!s.win("bar").isShown);
});

test("CAL-6 a microphone the user switched off and on is theirs", async (t) => {
  clock(t);
  const s = withMic({ whenOpened: "listen" });
  press(s);
  await pass(t);
  s.win("bar").on.mic(false);
  await pass(t);
  s.win("bar").on.mic(true);
  await pass(t);
  press(s);
  await pass(t);
  assert.deepEqual(mics(s), [true, false, true]);
});

test("CAL-6 if the microphone can’t go on, it opens for typing and says why once", async (t) => {
  clock(t);
  for (const [reason, says] of [
    ["other_app", /Another app uses the microphone/],
    ["error", /isn’t ready/],
    ["no_permission", /Allow the microphone in Settings/],
  ]) {
    const s = withMic({ whenOpened: "listen" }, (on) => ({
      on: false,
      reason: on ? reason : "user",
    }));
    press(s);
    await pass(t, 200);
    assert.equal(s.win("bar").hasKeyboard, 1);
    const { answers } = s.view("bar");
    assert.equal(answers.length, 1, reason);
    assert.match(JSON.stringify(answers), says);
    // Nothing goes on later by itself.
    assert.deepEqual(mics(s), [true, false], reason);
  }
});

test("CAL-6 the Mac isn’t asked for the microphone because of a shortcut", async (t) => {
  clock(t);
  const s = setUp({
    settings: { whenOpened: "listen" },
    mayListen: () => false,
  });
  press(s);
  await pass(t);
  assert.deepEqual(mics(s), []);
  assert.match(
    JSON.stringify(s.view("bar").answers),
    /Settings, under Privacy/,
  );
});

test("CAL-6 the menu and a second start open it the same way, and never close it", async (t) => {
  clock(t);
  const s = withMic({ whenOpened: "listen" });
  s.show.open();
  await pass(t);
  assert.deepEqual(mics(s), [true]);
  s.show.open();
  await pass(t);
  assert.ok(s.win("bar").isShown);
  assert.deepEqual(mics(s), [true]);
});

test("CAL-6 MIC-3 a closed bar comes back when the microphone goes on", async (t) => {
  clock(t);
  const s = withMic({ whenOpened: "type" });
  press(s);
  await pass(t);
  press(s);
  await pass(t);
  assert.ok(!s.win("bar").isShown);
  s.ear.tell("MicState", { on: true }); // by its own shortcut
  await pass(t);
  assert.ok(s.win("bar").isShown);
});

test("CAL-6 it says why it doesn’t listen, also if another app took the microphone meanwhile", async (t) => {
  clock(t);
  const s = withMic({ whenOpened: "listen" });
  press(s);
  await pass(t);
  s.ear.tell("MicState", { on: false, reason: "other_app" });
  s.win("bar").on.leave();
  await pass(t);
  press(s);
  await pass(t, 200);
  assert.match(JSON.stringify(s.view("bar").answers), /Another app uses/);
  assert.deepEqual(mics(s), [true]);
});
