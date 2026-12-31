// “Open Invoices”, “run Invoices for March”, “back to General”. Names are
// compared on this computer. A model never opens or runs a playbook.
const plain = (text) =>
  text
    .toLowerCase()
    .replace(/[“”"'’.,!?]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const start = /^(?:(?:please|okay|ok|hey|hi|isaac|now|and)\s+)*/;
const kind = "(?:playbook|session)";
const back = new RegExp(
  `^(?:(?:go )?back to general|(?:leave|close|exit) (?:the |this )?${kind})$`,
);
const orders = [
  ["run", new RegExp(`^(?:run|do|start) (?:the |my )?(?:${kind} )?(.+)$`)],
  [
    "open",
    new RegExp(`^(?:open|switch to|go to) (?:the |my )?(?:${kind} )?(.+)$`),
  ],
];

/**
 * said(text, playbooks) -> { what: "open" | "run", id }, or null if it is an
 * ordinary request. Only “run” may go on after the name.
 */
function said(text, playbooks) {
  const words = plain(text).replace(start, "");
  if (back.test(words)) return { what: "open", id: "general" };
  for (const [what, pattern] of orders) {
    const rest = pattern.exec(words)?.[1];
    if (!rest) continue;
    const found = playbooks
      .map(({ id, name }) => ({ id, name: plain(name) }))
      .filter(
        ({ id, name }) =>
          rest === name ||
          rest === name + " playbook" ||
          rest === name + " session" ||
          (what === "run" && id !== "general" && rest.startsWith(name + " ")),
      )
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (found)
      return { what: found.id === "general" ? "open" : what, id: found.id };
  }
  return null;
}

module.exports = { said };
