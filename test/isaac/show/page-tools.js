// What the checks of the real pages have in common.
const LONG = "This sentence is here to make the answer long. ".repeat(6);
const off = { on: false, reason: "user" };
const say = (s, look, text = "", mic = off) =>
  s.show.state({ look, text, mic, waiting: 0 });
const tell = (s, id, text) => {
  s.show.start(id);
  s.show.append(id, text);
  s.show.end(id);
};
const run = (o, code) => o.contents.executeJavaScript(code, true);
const press = (o, keyCode, modifiers = []) => {
  for (const type of ["keyDown", "char", "keyUp"])
    if (type !== "char" || keyCode === "Enter")
      o.contents.sendInputEvent({ type, keyCode, modifiers });
};
/** Asks until it is true, or fails after three seconds with the last value. */
async function until(ask, words) {
  const { wait } = require("./stage");
  let value;
  for (let i = 0; i < 60; i++) {
    value = await ask();
    if (value) return value;
    await wait(50);
  }
  throw Error(words ?? `never true: ${ask}`);
}
const openBar = async (s) => {
  s.ear.tell("Call", { action: "open", phase: "once", source: "key" });
  await until(() => s.last("bar").win.isVisible());
  await until(() => run(s.last("bar"), `document.activeElement.id === "text"`));
  return s.last("bar");
};
const offers = (s) => s.tasks.calls.filter(([name]) => name === "offer");
const valueOf = (o) => run(o, `document.getElementById("text").value`);

async function reduceMotion({ contents }) {
  contents.debugger.attach();
  await contents.debugger.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
}

module.exports = {
  LONG,
  offers,
  openBar,
  press,
  reduceMotion,
  run,
  say,
  tell,
  until,
  valueOf,
};
