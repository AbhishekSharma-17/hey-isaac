// What Isaac did in a task, step by step and by name, so that it can be repeated
// (REC-6, REC-8). In memory only, and never a position.
const { siteOf } = require("../recordings/compare");
const { plain } = require("./control");

/** One step that happened. view: what the model saw, results: what was found before. */
function entryOf(step, view, { stepId, effect, place, results }) {
  const { action, ref, text, input } = step;
  const control = ref != null && view?.controls.find((c) => c.ref === ref);
  const value = control?.state?.value;
  const site = siteOf(view?.page);
  const known = results.find((r) => Object.values(input ?? {}).includes(r.id));
  return {
    app: (action === "open_app" && input?.app) || view?.app.name || "Isaac",
    window: view?.window ?? "",
    ...(site && { site }),
    ...(place === "browser" && { where: "browser" }),
    action,
    ...(control && {
      target: {
        role: control.role,
        ...(control.name && { name: control.name }),
        ...(control.near && { near: control.near }),
        ...(["on", "off", "mixed"].includes(value) && { state: value }),
      },
    }),
    ...(text != null && { text }),
    ...(input && { input }),
    effect,
    ...(known && { says: `${action.replaceAll("_", " ")} “${known.label}”` }),
    stepId,
    view, // until the next look says what changed
  };
}

const namesIn = (view) => new Set(view.controls.map((c) => plain(c.name)));

/** What a person would see as the difference: a new title, a name gone or new. */
function changeIn({ target, view }, now) {
  if (!view || view.held) return {};
  if (now.window && plain(now.window) !== plain(view.window))
    return { after: now.window };
  const names = namesIn(now);
  if (target?.name && now.complete && !names.has(plain(target.name)))
    return { gone: target.name };
  const old = namesIn(view);
  // A name with a number in it may be another one the next time.
  const fresh = now.controls.find(
    ({ name }) => plain(name) && !/\d/.test(name) && !old.has(plain(name)),
  );
  return fresh ? { after: fresh.name } : {};
}

/** The trail after the next look. Only the last step can have caused the change. */
const seenAfter = (trail, now) =>
  trail.map((entry, i) => {
    if (!entry.view) return entry;
    const { view, ...rest } = entry;
    return i === trail.length - 1 ? { ...rest, ...changeIn(entry, now) } : rest;
  });

module.exports = { entryOf, seenAfter };
