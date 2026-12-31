const test = require("node:test");
const assert = require("node:assert/strict");
const {
  names,
  themeCss,
  themes,
} = require("../../../app/isaac/show/design/themes");
const { contrast } = require("../../../app/isaac/show/design/themes.json");
const tokens = require("../../../design/tokens.json");

const parse = (hex) => {
  const [r, g, b, a = 255] = hex
    .slice(1)
    .match(/../g)
    .map((n) => parseInt(n, 16));
  return { rgb: [r, g, b], alpha: a / 255 };
};
const over = ({ rgb, alpha }, below) =>
  rgb.map((n, i) => n * alpha + below[i] * (1 - alpha));
const light = (rgb) =>
  rgb
    .map((n) => n / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
    .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const sets = names.flatMap((name) =>
  ["light", "dark"].map((mode) => [
    `${name}, ${mode}`,
    themes[name][mode],
    mode,
  ]),
);

test("SET-4 has Graphite first, Blue and Ember, each light and dark", () => {
  assert.deepEqual(names, ["graphite", "blue", "ember"]);
  const needed = Object.keys(tokens.color).filter((n) => !n.startsWith("$"));
  for (const [what, colours] of sets) {
    const missing = needed.filter((name) => !colours[name]);
    assert.deepEqual(missing, [], `${what} lacks colours`);
    assert.deepEqual(Object.keys(colours), Object.keys(sets[0][1]), what);
  }
  assert.equal(themeCss("no such theme"), themeCss("graphite"));
});

test("SET-4 the themes share their surfaces and differ only in the accent", () => {
  const accent = [
    "primary",
    "accent",
    "on-accent",
    "on-light",
    "ice",
    "key-face",
  ];
  for (const [what, colours, mode] of sets)
    for (const [name, value] of Object.entries(colours))
      if (!accent.includes(name))
        assert.equal(value, themes.graphite[mode][name], `${what}: ${name}`);
  for (const mode of ["light", "dark"])
    assert.equal(new Set(names.map((n) => themes[n][mode].accent)).size, 3);
});

test("SET-5 text can be read in every theme, whatever is behind the window", () => {
  const wrong = [];
  for (const [what, colours] of sets)
    for (const [text, back, least] of contrast)
      for (const behind of [
        [255, 255, 255],
        [0, 0, 0],
      ]) {
        const under = over(parse(colours[back]), behind);
        const got = ratio(over(parse(colours[text]), under), under);
        if (got < least)
          wrong.push(`${what}: ${text} on ${back} is ${got.toFixed(2)}`);
      }
  assert.deepEqual(wrong, []);
});

test("SET-4 the states can be told apart by brightness, not only by colour", () => {
  // Thinking and working are the pair that red-green colour blindness mixes up.
  // The shapes differ as well, see the glyph.
  for (const [what, c] of sets) {
    const got = ratio(parse(c["state-think"]).rgb, parse(c["state-act"]).rgb);
    assert.ok(got > 1.15, `${what}: ${got.toFixed(2)}`);
  }
});

test("SET-7 the switch says what others can still see, and why", () => {
  const { source } = require("./sources");
  const words = source("ui.js");
  assert.match(words, /Quiet while sharing/);
  assert.match(
    words,
    /The buttons for Pause and Stop and questions stay, and people you share with can see those two\. macOS no longer lets an app hide from screen sharing\./,
  );
});

test("SHW-1 no page of Show has anything that speaks or plays", () => {
  const fs = require("node:fs");
  const { show, source } = require("./sources");
  for (const file of fs.readdirSync(show).filter((f) => /\.(js|html)$/.test(f)))
    assert.doesNotMatch(
      source(file),
      /speechSynthesis|SpeechSynthesis|new Audio|AudioContext|<audio|shell\.beep/,
      file,
    );
});
