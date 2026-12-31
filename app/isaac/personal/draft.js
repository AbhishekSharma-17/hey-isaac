// A finished list as the draft of a playbook (ASK-8). Only a draft: it is shown
// in the form, and nothing is saved until the user has read it and clicks Save.
const longestName = 60;

const outline = "Goal: \nSteps:\n1. \nRules: \nDone when: ";

function nameFrom(request) {
  const line = request
    .trim()
    .split(/[\n.!?]/)[0]
    .replace(/\s+/g, " ")
    .trim();
  if (line.length <= longestName) return line || "New playbook";
  const end = line.lastIndexOf(" ", longestName);
  return line.slice(0, end > 0 ? end : longestName);
}

/** Null if the task isn't a finished list of the user's own. */
function draftFrom(task) {
  const steps = task.steps.filter((s) => s.status === "done");
  const isMine =
    task.from === "you" && (task.playbookId ?? "general") === "general";
  if (!isMine || task.state !== "done" || steps.length < 2) return null;
  const list = (lines) => lines.map((l) => l.replace(/\s+/g, " ").trim());
  return {
    id: "new",
    name: nameFrom(task.request),
    instructions: [
      "Goal: " + task.request.trim(),
      "Steps:",
      ...list(steps.map((s) => s.label)).map((l, i) => `${i + 1}. ${l}`),
      // What the user corrected is often the most useful part.
      ...(task.corrections.length
        ? ["Rules:", ...list(task.corrections).map((c) => "- " + c)]
        : []),
    ].join("\n"),
    facts: [],
    usesGeneral: true,
    recordings: [],
  };
}

module.exports = { draftFrom, longestName, outline };
