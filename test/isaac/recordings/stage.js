// A pretend program, "Books", in front of the real Tasks. A press changes it, and
// the test sees what was pressed and what the AI was asked.
const { world, button, until } = require("../tasks/setup");
const { signIn } = require("../../../app/isaac/sign-in");
const { readyOf } = require("../../../app/isaac/recordings/ready");
const { toSteps } = require("../../../app/isaac/recordings/steps");

const box = (ref, name) => ({ ...button(ref, name), role: "text box" });
const pressed = (name, more) => ({
  at: 1,
  app: "Books",
  window: "Invoices",
  action: "press",
  target: { role: "button", name },
  ...more,
});

/** A saved recording of these things. */
function recorded(events, more) {
  const { steps, inputs } = toSteps(events);
  return {
    id: "r-0000000a",
    playbookId: "general",
    name: "Invoice",
    purpose: "",
    inputs,
    steps,
    ...more,
  };
}

/**
 * stage({ controls, does, think, checks }): does[name](screen, step) says what a press on
 * this name changes in screen: { app, window, controls }. asked: the inputs of
 * think(). pressed: the names, in order. logIn(screen): what the saved login does.
 * Without it the gate pauses, as it does if none fits.
 */
function stage({
  controls = [],
  does = {},
  think,
  logIn,
  checks = false,
  limits,
  ...more
} = {}) {
  let frame = 0;
  let last;
  const screen = { app: "Books", window: "Invoices", controls };
  const s = { screen, asked: [], pressed: [], looks: 0, logins: 0 };
  const perform = ({ step, taskId }) => {
    if (step.action === "use_login") {
      s.logins++;
      if (logIn) return logIn(screen) ?? {};
      s.w.tasks.pause("login", taskId);
      return { status: "refused", message: signIn };
    }
    if (step.action === "open_app") {
      screen.app = step.input.app;
      return {};
    }
    const { name } = last.controls.find((c) => c.ref === step.ref) ?? {};
    s.pressed.push(step.text ? `${name}: ${step.text}` : name);
    does[name]?.(screen, step);
    return {};
  };
  const eyes = {
    capture: () => {
      s.looks++;
      s.onLook?.(screen);
      last = {
        frameId: ++frame,
        at: Date.now(),
        picture: new Uint8Array([1]),
        width: 100,
        height: 100,
        area: { x: 0, y: 0, w: 100, h: 100 },
        app: { pid: 1, name: screen.app, id: `test.${screen.app}` },
        window: screen.window,
        where: "screen",
        controls: [...screen.controls],
        complete: true,
      };
      return last;
    },
  };
  const w = world({
    think: (role, input) => {
      s.asked.push(input);
      return (
        think?.(input, screen, s) ?? { text: "I can’t", handOver: "unsure" }
      );
    },
    checks: (ask) => {
      s.asked.push({ ask });
      return checks;
    },
    eyes,
    perform,
    limits: { find: 0, again: 1, ...limits },
    ...more,
  });
  /** Words count only if they came after what Isaac did last, by the clock. */
  s.type = async (text) => {
    const now = Date.now();
    await until(() => Date.now() > now);
    return w.type(text);
  };
  /** Starts a recording with these words in its gaps. */
  s.run = (recording, values = {}) =>
    w.tasks.start(
      `run ${recording.name}`,
      "general",
      readyOf(recording, values),
    );
  return Object.assign(s, { w });
}

module.exports = { box, pressed, recorded, stage };
