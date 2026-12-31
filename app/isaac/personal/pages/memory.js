// What Isaac follows and knows in every job. A playbook has the same two for
// itself, on its own page (playbook.js).
async function memoryPage() {
  const { list } = await ask("playbooks");
  const [general, ...others] = list;
  const { nodes, tools, isChanged } = await playbookPage(general);
  const summary = ({ instructions, facts }) =>
    [
      instructions.trim() ? tr("Instructions") : tr("No instructions yet"),
      plural(facts.length, "{n} fact", "{n} facts"),
    ].join(" · ");
  return {
    title: tr("Memory and instructions"),
    lead: tr(
      "Instructions tell Isaac how to work. Memory is what it knows about you. Both count in every job.",
    ),
    tools,
    isChanged,
    nodes: [
      ...nodes,
      group(
        tr("Only for one job"),
        tr(
          "A playbook has its own instructions and memory. Its memory wins where the two differ.",
        ),
        ...(others.length
          ? others.map((b) =>
              opens(b.name, summary(b), () => go("playbooks", { id: b.id })),
            )
          : [
              opens(
                tr("New playbook"),
                tr("For a job you do often, such as weekly invoices."),
                () => go("playbooks", { id: "new" }),
              ),
            ]),
      ),
    ],
  };
}
