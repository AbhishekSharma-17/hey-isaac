// A pretend desk for the tests of Eyes and Finder. Everything is made up.
const { computer } = require("../pretend/computer");
const { pretend } = require("../pretend/part");
const { part } = require("../../../app/isaac/parts");
const { createEyes } = require("../../../app/isaac/eyes");

const secret = "made-up-secret";
const button = (ref, name, y = 100, more) => ({
  ref,
  role: "button",
  name,
  x: 40,
  y,
  w: 80,
  h: 24,
  ...more,
});
const password = (y = 200, more) => ({
  ref: "pw",
  role: "password box",
  name: "Password",
  text: secret,
  x: 40,
  y,
  w: 200,
  h: 24,
  ...more,
});
const chrome = { pid: 300, name: "Chrome", bundle: "com.google.Chrome" };

function memory(start = {}) {
  const values = { ...start };
  return {
    values,
    get: (key) => values[key],
    set: async (key, value) => {
      values[key] = value;
      return { ok: true };
    },
  };
}

/** The real Eyes, checked against parts.js, in front of the pretend computer. */
function desk(start, { answer, store = memory(), ...more } = {}) {
  const c = computer({ controls: [button("save", "Save")], ...start });
  const gate = pretend("gate", {
    ask: () => ({
      askId: "a1",
      answer: "yes",
      by: "click",
      startedAt: 1,
      endedAt: 2,
      ...answer,
    }),
  });
  const made = createEyes({
    computer: c,
    gate,
    store,
    settleMs: 1,
    limitMs: 2000,
    ...more,
  });
  return { c, gate, store, eyes: part("eyes", made) };
}
/** Runs `then` right after the next `times` calls of this name have their answer. */
function after(c, name, then, times = 1) {
  const [group, inner] = name.split(".");
  const [on, key] = inner ? [c[group], inner] : [c, group];
  const usual = on[key];
  let left = times;
  on[key] = async (...args) => {
    const answer = await usual(...args);
    if (left-- > 0) await then(args);
    return answer;
  };
}
/** The same before the call. */
function before(c, name, then, times = 1) {
  const usual = c[name];
  let left = times;
  c[name] = async (...args) => {
    if (left-- > 0) await then(args);
    return usual(...args);
  };
}
const shows = (view) => view.picture.toString();
const asked = (c, name) => c.calls.filter(([called]) => called === name);

const centre = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
/** The middle of control `ref` in the picture, as a model would answer it. */
const at = (view, ref) => centre(view.controls[ref - 1]);
const word = (text, x, y, sure) => ({
  text,
  x,
  y,
  w: 60,
  h: 12,
  ...(sure && { sure }),
});

async function seen(start, more) {
  const all = desk(start, more);
  return { ...all, view: await all.eyes.capture() };
}

module.exports = {
  at,
  seen,
  word,
  after,
  asked,
  before,
  button,
  chrome,
  desk,
  memory,
  password,
  secret,
  shows,
};
