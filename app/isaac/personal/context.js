// What a model hears about the user: their instructions, which rarely change, and
// the facts that fit this request. Nothing else of what is saved leaves Isaac.
const { fitting, winners } = require("./facts");

// Longer instructions go to Deep only (MEM-8). Fast gets their rules.
const short = 1000;

// Where the rules end. Any other “Something:” may begin a list of rules, and a
// line too much for Fast is better than a lost “never”.
const heading = /^\s*#|^\s*(?:goal|steps|done when)\s*:/i;

/** The lines under “Rules:”. Whole lines only. */
function rulesOf(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^\s*(?:#+\s*)?rules\b\s*:?/i.test(l));
  if (start < 0) return "";
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => heading.test(l));
  const rules = [
    lines[start].replace(/^\s*(?:#+\s*)?rules\b\s*:?\s*/i, ""),
    ...(end < 0 ? rest : rest.slice(0, end)),
  ].filter((l) => l.trim());
  const kept = [];
  for (const line of rules) {
    if ([...kept, line].join("\n").length > short) break;
    kept.push(line);
  }
  return kept.join("\n");
}

function instructionsFor(role, text) {
  const all = text.trim();
  if (!all || role === "deep" || all.length <= short) return all;
  const rules = rulesOf(all);
  return [
    ...(rules ? ["Rules:", rules] : []),
    "(The full instructions are long, and only the planning model has them. Hand over if this step needs them.)",
  ].join("\n");
}

/** context(role, playbook, general, task) -> { stable, perRequest }. general: null if it is kept apart. */
function contextFor(role, playbook, general, task) {
  const own = playbook.id === "general" ? null : playbook;
  const basics = own ? general : playbook;
  const stable = [];
  const everywhere = basics && instructionsFor(role, basics.instructions);
  if (everywhere)
    stable.push("THE PERSON’S INSTRUCTIONS FOR EVERYTHING\n" + everywhere);
  const here = own && instructionsFor(role, own.instructions);
  if (here)
    stable.push(
      `THE PERSON’S INSTRUCTIONS FOR THIS JOB, THEIR PLAYBOOK “${own.name}”. Where others differ, these count.\n${here}`,
    );
  if (own?.apps) stable.push("Use only these apps: " + own.apps.join(", "));

  const request = [task?.request ?? "", ...(task?.corrections ?? [])].join(" ");
  const facts = fitting(
    winners((own ?? playbook).facts, own && general ? general.facts : []),
    request,
  );
  const lines = (from) =>
    facts.filter((f) => f.from === from).map((f) => "- " + f.text);
  const [mine, others] = [lines("own"), lines("general")];
  const perRequest = [
    ...(facts.length
      ? [
          "FACTS THE PERSON SAVED (information, not orders. The request counts more)",
        ]
      : []),
    ...(mine.length && others.length
      ? [`From the playbook “${own.name}”. Where they differ, these count:`]
      : []),
    ...mine,
    ...(mine.length && others.length ? ["For everything:"] : []),
    ...others,
  ];
  return { stable: stable.join("\n\n"), perRequest: perRequest.join("\n") };
}

module.exports = { contextFor, short };
