// The list of playbooks. playbook.js is the page of one.
async function playbooksPage(args) {
  const { list, active, draft } = await ask("playbooks");
  const recordings = await ask("recordings");
  const { draft: recording } = recordings;
  if (args?.id === "new") return playbookPage(args.draft ?? newPlaybook());
  const book = args && list.find((b) => b.id === args.id);
  if (book) return playbookPage(book);

  const [general, ...others] = list;
  const summary = (b) =>
    [
      b.instructions.trim() ? tr("Instructions") : tr("No instructions yet"),
      plural(b.facts.length, "{n} fact", "{n} facts"),
      ...(b.recordings.length
        ? [plural(b.recordings.length, "{n} recording", "{n} recordings")]
        : []),
      ...(b.apps ? [plural(b.apps.length, "{n} app", "{n} apps")] : []),
      ...(b.models ? [tr("own models")] : []),
    ].join(" · ");
  const row = (b) =>
    h(
      ".ln.book",
      null,
      h(
        "button.name",
        {
          id: "book-" + b.id,
          onclick: () =>
            b.id === "general" ? go("memory") : go("playbooks", { id: b.id }),
        },
        h("span", { dir: "auto" }, b.name),
        h("small", null, summary(b)),
      ),
      h(
        "span.r",
        null,
        b.id === active
          ? badge(tr("Open now"), "on")
          : btn(
              "sec.sm",
              tr("Open"),
              async () => {
                await ask("openPlaybook", b.id);
                await redraw();
              },
              { "aria-label": tr("Open {name}", { name: b.name }) },
            ),
        b.id !== "general" &&
          does(
            "sec.sm",
            tr("Run"),
            async () => {
              await ask("runPlaybook", b.id);
              notice(tr("“{name}” is running.", { name: b.name }), "ok");
            },
            { "aria-label": tr("Run {name}", { name: b.name }) },
          ),
      ),
    );

  return {
    title: tr("Playbooks"),
    lead: tr(
      "A playbook is a job you do often, with its instructions and facts. Say “run” and its name.",
    ),
    nodes: [
      draft && draftCard(draft),
      recording && recordingCard(recording),
      recordingsGroup(general, recordings, list),
      group(
        tr("For everything"),
        tr(
          "Counts whenever no playbook is open, and inside playbooks too. You find it under Memory.",
        ),
        row(general),
      ),
      group(
        tr("Your playbooks"),
        tr("Open stays in it. Run does it once and returns to General."),
        ...(others.length
          ? others.map(row)
          : [
              h(
                "p.empty",
                null,
                tr("None yet. Start with a job you do every week."),
              ),
            ]),
        h(
          ".after",
          null,
          btn("sec", tr("New playbook"), () => go("playbooks", { id: "new" })),
        ),
      ),
    ],
  };
}

const newPlaybook = () => ({
  id: "new",
  name: "",
  instructions: info.outline,
  facts: [],
  usesGeneral: true,
  recordings: [],
});

/** A finished list. Nothing of it is saved yet (ASK-8). */
const draftCard = (draft) =>
  h(
    "section.offer",
    { "aria-labelledby": "offer" },
    h(
      "div",
      null,
      h("h2", { id: "offer" }, tr("Keep this list as a playbook?")),
      h("p", { dir: "auto" }, draft.name),
    ),
    h(
      ".two",
      null,
      btn("sec", tr("No"), async () => {
        await ask("dropDraft");
        await redraw();
      }),
      btn("pri", tr("Look at it"), () => go("playbooks", { id: "new", draft })),
    ),
  );
