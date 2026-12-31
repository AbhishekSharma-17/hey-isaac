// What becomes of the words, and when. The voice is made up, see voice.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { ear, say, silence, noise, settle } = require("./voice");
const {
  byName,
  isWhole,
  withoutStop,
} = require("../../../app/isaac/ear/words");

const on = async (options) => {
  const e = ear(options);
  await e.isaac.mic(true);
  await e.hear(silence(400));
  return e;
};
/** No service that writes along. */
const noService = {
  turn: () => ({
    isOn: () => false,
    grow() {},
    pause() {},
    more() {},
    end: async () => null,
  }),
};
const cloud = { speech: { connection: "elevenlabs", model: "scribe_v2" } };

test("MIC-4 sound stays on this computer unless the user chose a service", async () => {
  const sent = [];
  const brains = { sound: async (id) => (sent.push(id), { text: "Hello" }) };
  const here = await on({ brains });
  await here.hear(say("open mail"), silence(1300));
  const local = { speech: { connection: "local", model: "whisper-base" } };
  const chosen = await on({ brains, settings: { models: local } });
  await chosen.hear(say("open mail"), silence(1300));
  assert.deepEqual(
    [here.texts(), chosen.texts()],
    [["open mail"], ["open mail"]],
  );
  assert.deepEqual(sent, []);
  const there = await on({ brains, settings: { models: cloud } });
  await there.hear(say("open mail"), silence(1300));
  assert.deepEqual(there.texts(), ["Hello"]);
  assert.deepEqual(sent, ["elevenlabs"]);
});

test("MIC-4 a service gets nothing before the sentence is finished, and then all of it once", async () => {
  const { wordsIn } = require("./voice");
  const sent = [];
  const brains = {
    async sound(_, { form }) {
      sent.push(wordsIn(await form.get("file").arrayBuffer()));
      return { text: sent.at(-1) };
    },
  };
  const e = await on({ brains, settings: { models: cloud } });
  await e.hear(say("open the"), silence(1000));
  assert.deepEqual(sent, []);
  await e.hear(say("red book"), silence(200));
  assert.deepEqual(sent, []);
  await e.hear(silence(200));
  assert.deepEqual(sent, ["open the red book"]);
  // Nor anything of a sentence that never ended.
  await e.hear(say("send it to"), silence(200));
  await e.isaac.mic(false);
  await settle(50);
  assert.deepEqual(e.texts(), ["open the red book"]);
});

test("MIC-6 a sentence that sounds finished goes out 0.3 s after its last word", async () => {
  const e = await on();
  await e.hear(say("open the browser"), silence(240));
  assert.deepEqual(e.texts(), []);
  await e.hear(silence(40));
  assert.deepEqual(e.texts(), ["open the browser"]);
});

test("MIC-6 any other goes out after 1.2 s of silence at the latest", async () => {
  const e = await on();
  await e.hear(say("send it to"), silence(1180));
  assert.deepEqual(e.texts(), []);
  await e.hear(silence(40));
  assert.deepEqual(e.texts(), ["send it to"]);
});

test("MIC-6 a noisy room and a knock don’t keep a sentence open", async () => {
  const fan = await on();
  await fan.hear(noise(5000, 900)); // it becomes the room
  await fan.hear(say("open mail"), noise(1300, 900));
  assert.equal(fan.texts().at(-1), "open mail");
  const knock = await on();
  await knock.hear(say("send it to"), silence(600), noise(40, 2500));
  await knock.hear(silence(600));
  assert.deepEqual(knock.texts(), ["send it to"]);
});

/** Music with a beat: loud and nearly silent in turns, but never for long. */
const music = (ms, level = 1500) =>
  Array.from({ length: ms / 300 }, () => [
    ...noise(200, level),
    ...noise(100, 60),
  ]).flat();

test("MIC-6 with music in the room a sentence is over when nobody says words any more", async () => {
  const e = await on();
  await e.hear(music(3000, 1000), say("send it to"), music(1200, 1000));
  assert.deepEqual(e.texts(), [], "a pause of up to 1.2 s belongs to it");
  await e.hear(music(900, 1000));
  assert.deepEqual(e.texts(), ["send it to"]);
  const { startedAt, endedAt } = e.all("Final")[0];
  assert.ok(endedAt - startedAt < 6000);
  // Half as loud as the voice it takes a second longer to be sure.
  const loud = await on();
  await loud.hear(say("send it to"), music(2100));
  assert.deepEqual(loud.texts(), []);
  await loud.hear(music(1200));
  assert.deepEqual(loud.texts(), ["send it to"]);
});

test("MIC-5 the noise of a room alone is no request, and no service gets it", async () => {
  const sent = [];
  const e = await on({
    settings: { models: cloud },
    brains: { sound: async (...call) => (sent.push(call), { text: "la la" }) },
  });
  await e.hear(music(9000));
  await e.hear(silence(1300));
  assert.deepEqual(e.texts(), []);
  assert.equal(sent.length, 0);
  assert.equal(e.all("NoWords").length, e.all("SpeechStarted").length);
});

/** A Mac that takes out all but voices: the words of these tests, and a television. */
const isVoice = (level) => level >= 3000 || level === 2000;
const voiceOnly = (sound) => {
  const level = Math.abs(Buffer.from(sound).readInt16LE(0));
  return Buffer.from(isVoice(level) ? sound : new Uint8Array(sound.length));
};

test("MIC-6 where noise can be taken out, a loud room is like a silent one", async () => {
  const e = await on({ start: { voiceOnly } });
  await e.hear(music(9000, 2500));
  assert.equal(e.all("SpeechStarted").length, 0, "music wakes nobody");
  const long = "write to anna that we meet on monday";
  const over = say(long).map((level, i) => level || music(300, 2500)[i % 15]);
  await e.hear(over, music(1200, 2500));
  assert.deepEqual(e.texts(), [long]);
  await e.hear(music(3000, 2500));
  assert.equal(e.all("SpeechStarted").length, 1);
});

test("MIC-6 words that the music hides are read again without it", async () => {
  const e = await on({ start: { voiceOnly } });
  e.whisper.answers.push("");
  await e.hear(say("play the music"), music(1500, 2500));
  assert.deepEqual(e.texts(), ["play the music"]);
});

test("MIC-6 if the noise can’t be taken out, everything goes on as before, and the log says so", async () => {
  const fails = () => {
    throw Error("no unit");
  };
  for (const voiceOnly of [fails, () => null]) {
    const told = [];
    const onNoise = (isOut) => told.push(isOut);
    const e = await on({ start: { voiceOnly }, onNoise });
    await e.hear(say("send it to"), silence(1300));
    assert.deepEqual(e.texts(), ["send it to"]);
    assert.deepEqual(told, [false]);
  }
});

test("MIC-6 somebody who goes on talking over music isn’t cut off", async () => {
  const e = await on();
  const long = "write to anna that we meet on monday";
  const over = say(long).map((level, i) => level || music(300)[i % 15]);
  await e.hear(music(1500), over, music(3300));
  assert.equal(e.texts().length, 1);
  assert.match(e.texts()[0], /^write.* monday$/);
});

test("MIC-6 a piece of speech that is read as empty by itself doesn’t cut the sentence", async () => {
  const e = await on();
  const long =
    "open the mail and find the budget file that anna sent me on monday";
  e.whisper.answers.push("", "");
  await e.hear(say(long), silence(1300));
  assert.ok(e.whisper.reads.length > 2, "it was read in between");
  assert.deepEqual(e.texts(), [long]);
});

test("MIC-6 a much softer voice in the room doesn’t keep a sentence open", async () => {
  const e = await on();
  await e.hear(say("send it to"), noise(1240, 450)); // a seventh as loud
  assert.deepEqual(e.texts(), ["send it to"]);
});

test("MIC-5 what a soft voice says right behind a request is no request, but “stop” is", async () => {
  const behind = async (words, before = "open mail", first = say(before)) => {
    const e = await on();
    await e.hear(first, silence(600));
    e.whisper.answers.push(words, words, words);
    await e.hear(noise(400, 500), silence(1300));
    return e.texts();
  };
  assert.deepEqual(await behind("the weather today"), ["open mail"]);
  assert.deepEqual(await behind("stop"), ["open mail", "stop"]);
  assert.deepEqual(await behind("hey Isaac, scroll down"), [
    "open mail",
    "scroll down",
  ]);
  // A slammed door is no voice, so it doesn't make the next one a soft one.
  assert.deepEqual(
    await behind("scroll down", "", [...noise(400, 9000), ...silence(1300)]),
    ["scroll down"],
  );
});

test("SPD-2 “scroll down” goes out at once and waits for no service", async () => {
  const sent = [];
  const e = await on({
    settings: { models: cloud },
    brains: { sound: async (...call) => (sent.push(call), { text: "there" }) },
  });
  await e.hear(say("scroll down a little"), silence(280));
  assert.deepEqual(e.texts(), ["scroll down a little"]);
  assert.equal(sent.length, 0);
  await e.hear(silence(400), say("scroll down to the prices"), silence(280));
  assert.equal(e.texts()[1], "there", "anything else is read by the service");
});

test("MIC-7 going on after a pause is one sentence, with every word once and whole", async () => {
  const e = await on();
  await e.hear(
    say("press the"),
    silence(1100),
    say("red button"),
    silence(400),
  );
  assert.deepEqual(e.texts(), ["press the red button"]);
  assert.equal(e.all("SpeechStarted").length, 1);
});

test("MIC-7 going on after the words went out: the next part is told at once, so Tasks can join both", async () => {
  const e = await on();
  await e.hear(say("press sign in"), silence(300));
  assert.deepEqual(e.texts(), ["press sign in"]);
  const [first] = e.all("Final");
  await e.hear(say("with").slice(0, 5));
  const { at, utteranceId } = e.all("SpeechStarted").at(-1);
  assert.notEqual(utteranceId, first.utteranceId);
  assert.ok(at >= first.endedAt && at <= e.now() - 100);
  await e.hear(say("with").slice(5), silence(40), say("google"), silence(400));
  assert.deepEqual(e.texts(), ["press sign in", "with google"]);
  assert.ok(e.all("Final")[1].startedAt - first.endedAt < 2000);
});

test("a sentence that starts while the last one is still being read loses nothing", async () => {
  const e = await on();
  const slow = Promise.withResolvers();
  e.whisper.answers.push(slow.promise);
  await e.hear(say("open the mail"), silence(1240), say("find anna"));
  assert.deepEqual(e.texts(), []);
  assert.equal(e.all("SpeechStarted").length, 2);
  await e.hear(silence(1300));
  assert.deepEqual(e.texts(), [], "the second waits for the first");
  slow.resolve("open the mail");
  await settle(50);
  assert.deepEqual(e.texts(), ["open the mail", "find anna"]);
  const [a, b] = e.all("Final");
  assert.ok(b.startedAt > a.endedAt);
});

test("“stop” overtakes a sentence that is still being read, and the order stays afterwards", async () => {
  const e = await on();
  const slow = Promise.withResolvers();
  e.whisper.answers.push(slow.promise);
  await e.hear(say("open the mail"), silence(1300));
  await e.hear(say("stop"), silence(300));
  assert.deepEqual(e.texts(), ["stop"]);
  await e.hear(say("find anna"), silence(1300));
  slow.resolve("open the mail");
  await settle(50);
  assert.deepEqual(e.texts(), ["stop", "open the mail", "find anna"]);
});

test("“hey Isaac, stop” overtakes too, also with words before it", async () => {
  const e = await on();
  e.whisper.answers.push(new Promise(() => {}));
  await e.hear(say("open the mail"), silence(1300));
  e.whisper.answers.push("Okay then. Hey Isaac, stop");
  await e.hear(say("okay then hey isaac stop"), silence(300));
  assert.deepEqual(e.texts(), ["stop"]);
});

test("on a slow computer only one early reading runs at a time", async () => {
  const e = await on();
  const slow = (text) => new Promise((yes) => setTimeout(yes, 300, text));
  e.whisper.answers.push(slow("open mail"));
  await e.hear(say("open mail"), silence(1300));
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.deepEqual(e.texts(), ["open mail"]);
  const before = e.whisper.reads.length;
  e.whisper.answers.push(slow("open"));
  await e.hear(
    say("open"),
    silence(200),
    say("the"),
    silence(200),
    say("mail"),
  );
  await e.hear(silence(200));
  assert.equal(e.whisper.reads.length, before + 1);
});

test("“carry on” waits for the correction before it", async () => {
  const e = await on();
  const slow = Promise.withResolvers();
  e.whisper.answers.push(slow.promise);
  await e.hear(say("use the other folder"), silence(1300));
  await e.hear(say("carry on"), silence(300));
  assert.deepEqual(e.texts(), []);
  slow.resolve("use the other folder");
  await settle(50);
  assert.deepEqual(e.texts(), ["use the other folder", "carry on"]);
});

test("“stop” goes out after 0.3 s, also on a slow computer", async () => {
  const e = await on();
  const slow = new Promise((yes) => setTimeout(yes, 700, "open mail"));
  e.whisper.answers.push(slow);
  await e.hear(say("open mail"), silence(1300));
  await slow;
  await e.hear(say("stop"), silence(280));
  assert.deepEqual(e.texts(), ["open mail", "stop"]);
});

test("a soft beginning and a soft end stay in the sentence", async () => {
  const e = await on();
  const soft = noise(100, 250); // below what counts as loud
  await e.hear(soft, say("open mail"), soft, silence(400));
  const [{ startedAt, endedAt }] = e.all("Final");
  // 440 ms of words, 100 ms soft before and after, 50 ms for the way to us.
  assert.equal(endedAt - startedAt, 690);
  // The first reading was from before the soft end. So it was read again.
  const quick = await on();
  await quick.hear(say("open mail"), silence(160), noise(40, 250));
  await quick.hear(silence(400));
  assert.equal(quick.whisper.reads.length, 2);
});

test("a soft beginning just when the last sentence ends belongs to the next one", async () => {
  const e = await on();
  await e.hear(say("send it to"), silence(1120));
  const began = e.now();
  await e.hear(noise(80, 250), say("find anna"), silence(400));
  assert.deepEqual(e.texts(), ["send it to", "find anna"]);
  assert.equal(e.all("Final")[1].startedAt, began - 50);
});

test("somebody who talks for more than two minutes loses no word", async () => {
  const e = await on();
  const words = Array.from({ length: 640 }, (_, i) => "w" + (i % 60));
  await e.hear(say(words.join(" ")), silence(1300));
  const [first, second, ...more] = e.texts();
  assert.deepEqual(more, []);
  assert.ok(`${first} ${second}` === words.join(" "));
});

test("when a sentence began is right although the sound comes late and in a bunch", async () => {
  const { block } = require("./voice");
  const e = await on();
  const began = e.now();
  const sounds = [...silence(100), ...say("allow")];
  e.pass(sounds.length * 20 + 300); // the app was busy, now all of it comes at once
  for (const level of sounds) e.mics[0].onBlock(block(level));
  e.pass(-300); // and what follows is in time again
  await e.hear(silence(400));
  const [{ startedAt, endedAt }] = e.all("Final");
  assert.equal(startedAt, began + 100 - 50);
  assert.equal(endedAt, began + 300);
  // The same if it is late only at the end.
  const next = e.now();
  await e.hear(say("allow"), silence(100));
  e.pass(300);
  await e.hear(silence(300));
  assert.equal(e.all("Final")[1].startedAt, next - 50);
  assert.equal(e.all("Final")[1].endedAt, next + 200);
});

test("what was heard while the computer played sound is marked", async () => {
  const heard = [];
  const { createHearing } = require("../../../app/isaac/ear/hearing");
  const answers = [true, false, null];
  const hearing = createHearing({
    local: { read: async () => "Allow", hasTime: () => true },
    along: noService,
    cloud: { wake() {}, isChosen: () => false },
    control: () => null,
    playedBetween: async (from, to) => (
      heard.push([from, to]),
      answers.shift()
    ),
    language: () => "en",
    onTrouble() {},
    tell: (event, message) => event === "Final" && heard.push(message.playing),
  });
  for (let i = 0; i < 3; i++) {
    const s = { id: "s" + i, startedAt: 10, beganAt: 10, endedAt: 20 };
    Object.assign(s, {
      blocks: [],
      sound: 20,
      last: 0,
      quiet: 60,
      pcm: Buffer,
      voicePcm: () => null,
    });
    s.pcm = () => Buffer.alloc(0);
    s.voicePcm = () => null;
    s.voice = () => 0;
    hearing.start(s);
    hearing.end(s, false);
    await settle();
  }
  assert.deepEqual(heard, [[10, 20], true, [10, 20], false, [10, 20], null]);
});

test("“Hey Isaac” leaves the text, but the message says that it was there", async () => {
  const { createHearing } = require("../../../app/isaac/ear/hearing");
  for (const [text, wanted] of [
    ["Hey Isaac, approved.", ["approved", true]],
    ["Approved.", ["Approved", undefined]],
  ]) {
    const got = [];
    const hearing = createHearing({
      local: { read: async () => text, hasTime: () => true },
      along: noService,
      cloud: { wake() {}, isChosen: () => false },
      control: () => null,
      playedBetween: async () => true,
      language: () => "en",
      onName() {},
      onTrouble() {},
      tell: (event, m) => event === "Final" && got.push(m.text, m.named),
    });
    const s = { id: "s", startedAt: 10, beganAt: 10, endedAt: 20, blocks: [] };
    Object.assign(s, { sound: 20, last: 0, quiet: 60 });
    s.pcm = () => Buffer.alloc(0);
    s.voicePcm = () => null;
    s.voice = () => 0;
    hearing.start(s);
    hearing.end(s, false);
    await settle(20);
    assert.deepEqual(got, wanted);
  }
});

test("a thank-you that only the service heard was a noise in the room", async () => {
  const { createHearing } = require("../../../app/isaac/ear/hearing");
  const said = async (here, there) => {
    const texts = [];
    const hearing = createHearing({
      local: { read: async () => here, hasTime: () => true },
      along: noService,
      cloud: {
        wake() {},
        isChosen: () => true,
        limit: 1000,
        read: async () => there,
      },
      control: () => null,
      playedBetween: async () => false,
      language: () => "en",
      onTrouble() {},
      tell: (event, { text }) => event === "Final" && texts.push(text),
    });
    const s = { id: "s", startedAt: 10, beganAt: 10, endedAt: 20, blocks: [] };
    Object.assign(s, { sound: 20, last: 0, quiet: 60 });
    s.pcm = () => Buffer.alloc(0);
    s.voicePcm = () => null;
    s.voice = () => 0;
    hearing.start(s);
    hearing.end(s, false);
    await settle(20);
    return texts;
  };
  assert.deepEqual(await said("", "Thank you."), []);
  assert.deepEqual(await said("", "Thanks for watching!"), []);
  assert.deepEqual(await said("", "*Sounds of people walking*"), []);
  assert.deepEqual(await said("", "*cough* *cough*."), []);
  assert.deepEqual(await said("", "Open *mail*"), ["Open *mail*"]);
  assert.deepEqual(await said("Thank you", "Thank you."), ["Thank you"]);
  assert.deepEqual(await said("", "Open mail."), ["Open mail"]);
});

test("what was heard while sound played says so", async () => {
  const e = await on();
  e.mac.next("sound.playedBetween", { answer: true });
  await e.hear(say("allow"), silence(400));
  assert.equal(e.all("Final")[0].playing, true);
});

test("the sound watch is on before a sentence, and stays on when the gate lets go", async () => {
  const e = ear({ start: { sound: true } });
  await e.isaac.mic(true);
  await e.mac.sound.watch(true, "gate");
  await e.mac.sound.watch(false, "gate");
  await e.hear(silence(400), say("allow"), silence(400));
  const asked = e.mac.calls.find(([name]) => name === "sound.playedBetween");
  const [final] = e.all("Final");
  assert.deepEqual(asked.slice(1), [final.startedAt, final.endedAt]);
  await e.isaac.mic(false);
  assert.deepEqual(e.mac.calls.at(-1), ["sound.watch", false, "ear"]);
  assert.equal(await e.mac.sound.playedBetween(0, 1), null);
});

test("a sound check that never answers doesn’t hold up the words", async () => {
  const e = await on();
  e.mac.next("sound.playedBetween", { never: true });
  await e.hear(say("open mail"), silence(400));
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.deepEqual(e.texts(), ["open mail"]);
});

test("with the microphone on, the name in the middle cuts nothing off", async () => {
  const e = await on();
  e.whisper.answers.push("Write a reply. Hey Isaac says hello");
  await e.hear(say("write a reply hey isaac"), silence(400));
  assert.deepEqual(e.texts(), ["Write a reply. Hey Isaac says hello"]);
});

test("a noise without words ends, and says how long it was", async () => {
  const e = await on();
  await e.hear(noise(200, 2500), silence(1300));
  assert.deepEqual(e.texts(), []);
  const [{ ms }] = e.all("NoWords");
  assert.ok(ms >= 200 && ms <= 260);
  e.whisper.answers.push(".");
  await e.hear(noise(200, 2500), silence(1300));
  assert.equal(e.all("NoWords").length, 2);
  assert.deepEqual(e.all("Call"), []);
});

test("Whisper that fails once is asked again. If it stays broken, that shows", async () => {
  const e = await on();
  e.whisper.answers.push(Error("gone"));
  await e.hear(say("open mail"), silence(1300));
  assert.deepEqual(e.texts(), ["open mail"]);
  const errors = Array.from({ length: 9 }, () => Error("gone"));
  e.whisper.answers.push(...errors);
  await e.hear(say("open notes"), silence(1300));
  assert.deepEqual(e.all("MicState").at(-1), { on: true, reason: "error" });
  assert.equal(e.all("NoWords").length, 1);
  assert.ok(e.whisper.answers.length >= 6, "not again and again");
  e.whisper.answers.length = 0;
  await e.hear(say("open notes"), silence(1300));
  assert.deepEqual(e.all("MicState").at(-1), { on: true });
  assert.equal(e.texts().at(-1), "open notes");
});

test("a listener that fails doesn’t cost the others the words", async (t) => {
  t.mock.method(console, "error", () => {});
  const e = ear();
  e.isaac.on("Final", () => {
    throw Error("broken");
  });
  const got = [];
  const off = e.isaac.on("Final", (f) => got.push(f.text));
  await e.isaac.mic(true);
  await e.hear(silence(400), say("open mail"), silence(400));
  off();
  await e.hear(say("open notes"), silence(400));
  assert.deepEqual(got, ["open mail"]);
});

test("what sounds finished, and what doesn’t", () => {
  for (const text of [
    "Open the browser.",
    "Press sign in",
    "Stop.",
    "Turn it on",
  ])
    assert.ok(isWhole(text), text);
  for (const text of [
    "",
    "Open the.",
    "Open",
    "Send it to...",
    "Find the file and",
    "First,",
    "मेल खोलो और",
  ])
    assert.ok(!isWhole(text), text);
  assert.equal(withoutStop("Open mail."), "Open mail");
  assert.equal(withoutStop("Is it open?"), "Is it open?");
  assert.equal(withoutStop("press ctrl+."), "press ctrl+.");
});

test("the name is found at the start of a sentence only, however it is written", () => {
  for (const [text, rest] of [
    ["Hey Isaac, open Downloads.", "open Downloads."],
    ["Hey, Issac. Open Downloads.", "Open Downloads."],
    ["hey aizak", ""],
    ["Hey ISEC, open mail", "open mail"],
    ["- Hey Isaac.", ""],
    ["He Isaac", ""],
    ["[Music] Hey Isaac, open mail", "open mail"],
    ["I told him so. Hey Isaac, open mail", "open mail"],
    ["हे आइज़ैक मेल खोलो", "मेल खोलो"],
    // From 14 computer voices, as Nemotron and Whisper wrote them
    ["A Isaac, open the calculator.", "open the calculator."],
    ["A. Isaac", ""],
    ["Heysaac.", ""],
    ["Heysaq opened a calculator.", "opened a calculator."],
    ["He Izek, open the calculator.", "open the calculator."],
    ["AIsak, open the calculator.", "open the calculator."],
    ["Hi Isaac", ""],
  ])
    assert.deepEqual(
      { named: byName(text).named, rest: byName(text).rest },
      { named: true, rest },
      text,
    );
  for (const text of [
    "Message Isaac I'm late",
    "Hey, I said open mail",
    "Hey Isaacson",
    "Hey Isaac's here",
    "They say hey Isaac all day",
    "Isaac, open mail",
    "It was he. Isaac is here",
    "Yeah, Isaac.",
    "Hey, I seek help",
    "AI is a calculator",
    "Is a Isaac there",
    "A Isaacson",
    "A Isaac Newton documentary is on tonight.",
    "A. Isaac is our accountant.",
    "Hi Isaac is here",
    "Hey, I was like...",
    "She said he, Isaac, was late",
  ])
    assert.equal(byName(text).named, false, text);
});

test("MIC-5 with the name in front a sentence is told to be for Isaac, and goes out without it", async () => {
  const e = await on();
  await e.hear(say("hey isaac open the downloads"), silence(400));
  assert.deepEqual(
    e.told.map(([event]) => event),
    ["MicState", "SpeechStarted", "Partial", "Call", "Final"],
  );
  assert.deepEqual(e.all("Call"), [
    { action: "open", phase: "once", source: "wake" },
  ]);
  // As Nemotron writes it
  e.whisper.answers.push("A Isaac, open the calculator");
  await e.hear(say("x y z"), silence(400));
  await e.hear(say("open mail"), silence(400));
  assert.deepEqual(e.texts(), [
    "open the downloads",
    "open the calculator",
    "open mail",
  ]);
  assert.equal(e.all("Call").length, 2);
});

test("MIC-5 the name alone is told too, and is no request", async () => {
  const e = await on();
  await e.hear(say("hey isaac"), silence(1300));
  assert.equal(e.all("Call").length, 1);
  assert.equal(e.all("NoWords").length, 1);
  await e.hear(say("open mail"), silence(400));
  assert.deepEqual(e.texts(), ["open mail"]);
});
