const test = require("node:test");
const assert = require("node:assert/strict");
const { local, LocalCommands } = require("../../../app/isaac/brains/rules");
const { numberCommand } = require("../../../app/isaac/eyes/numbers");
const { transcribe } = require("../../../app/isaac/ear/local-services");

function hear(text) {
  return transcribe(
    "data:audio/wav;base64,AA==",
    async () => Response.json({ text }),
    new AbortController().signal,
    "en",
  );
}

test("only sentence endings are ignored on complete local commands", () => {
  for (const [phrase, mark] of [
    ["open chrome", "。"],
    ["next tab", "。"],
    ["reset zoom", "！"],
    ["Take a screenshot", "？"],
  ]) {
    assert.ok(local(phrase));
    assert.deepEqual(local(phrase + mark + "  "), local(phrase));
  }
  const commands = new LocalCommands(() => 0);
  commands.completed({ action: "scroll", dy: -600 });
  assert.deepEqual(commands.match("a little more。"), {
    action: "scroll",
    dy: -200,
  });
  assert.equal(local("type  Hello？  ").text, " Hello？  ");
  assert.equal(local("label 继续？").text, "继续？");
  assert.equal(local("open chrome。then click！"), undefined);
  assert.equal(local("press ctrl+。"), undefined);
});

test("number commands accept final marks without guessing an invalid selection", () => {
  assert.equal(numberCommand("show numbers？"), "show");
  assert.equal(numberCommand("Click 7。"), 7);
  assert.equal(numberCommand("hide numbers！"), "hide");
  for (const phrase of ["click 49。", "click 7。8", "click 7 then click 2。"])
    assert.equal(numberCommand(phrase), 0);
});

test("Whisper keeps a period key on a valid chord and cleans ordinary sentences", async () => {
  assert.equal(
    await hear(" Please press primary+. "),
    "Please press primary+.",
  );
  assert.equal(await hear("Press enter."), "Press enter");
  assert.equal(
    await hear("Please don't press ctrl+."),
    "Please don't press ctrl+",
  );
  assert.equal(await hear("Thank you."), "");
});

test("the Chinese short scroll phrases require a whole local command", () => {
  for (const language of ["zh", "zh-Hans", "zh-Hant", "auto"]) {
    assert.deepEqual(local("往上滑", language, "win32"), {
      action: "scroll",
      dy: -600,
    });
    assert.deepEqual(local("往下滑。", language, "win32"), {
      action: "scroll",
      dy: 600,
    });
  }
  assert.equal(local("往上滑", "en", "win32"), undefined);
  for (const text of [
    "不要往上滑",
    "如何往上滑？",
    "往下滑然后点击",
    "再往上滑一点",
  ])
    assert.equal(local(text, "zh", "win32"), undefined);
});
