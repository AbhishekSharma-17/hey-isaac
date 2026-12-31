// A control as a View has it, for the screen and for Isaac's own browser.
const areas = require("./areas");

/** Only what a model may know. Never what is in a text box. */
function toControl(control, i, shot) {
  const { role, name, filled, near, state = {} } = control;
  const flags = ["disabled", "focused", "selected", "open"]
    .filter((f) => typeof state[f] === "boolean")
    .map((f) => [f, state[f]]);
  if (/^(?:on|off|mixed|-?[\d.]+)$/.test(state.value ?? ""))
    flags.push(["value", state.value]);
  return {
    ref: i + 1,
    role,
    name: name ?? "",
    ...(typeof filled === "boolean" && { filled }),
    ...(near && { near }),
    ...(flags.length && { state: Object.fromEntries(flags) }),
    ...areas.toPicture(shot, control),
  };
}

module.exports = { toControl };
