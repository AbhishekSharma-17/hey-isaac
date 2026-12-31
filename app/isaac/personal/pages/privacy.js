// Who gets what (SAF-10), and everything one can take back.
const accessText = {
  control: {
    name: tr("Accessibility"),
    why: tr("To press buttons and type for you."),
  },
  screen: {
    name: tr("Screen recording"),
    why: tr(
      "To see what is on your screen. Isaac takes single pictures and records nothing.",
    ),
  },
  mic: { name: tr("Microphone"), why: tr("To hear you. You can also type.") },
};
/** A row per permission. The reason stands beside the button, before the Mac asks (SET-2). */
const accessRows = (list, again) =>
  list.map(({ id, on }) =>
    line(
      accessText[id].name,
      accessText[id].why,
      on
        ? badge(tr("Allowed"), "ok")
        : btn(
            "sec.sm",
            tr("Allow…"),
            async () => {
              await ask("askAccess", id);
              await again();
            },
            {
              id: "allow-" + id,
              "aria-label": tr("Allow {name}", accessText[id]),
            },
          ),
    ),
  );

/** What stands behind a name that the user may not have connected themselves. */
const ways = {
  ChatGPT: () => tr("Isaac thinks with it, using your ChatGPT plan"),
  "Claude Code": (isAll) =>
    isAll
      ? tr(
          "Only coding work, which Isaac hands to the Claude Code app on this computer. Turn this off under Commands",
        )
      : tr(
          "also coding work, which Isaac hands to the Claude Code app on this computer",
        ),
};

async function privacyPage() {
  const [companies, pictures, access] = await Promise.all([
    ask("companies"),
    ask("pictures"),
    ask("access"),
  ]);
  const { keepRequests } = info.settings;
  const how = ({ through, isServer, used, hears, onlyHears }) =>
    [
      isServer && tr("your own server"),
      hears &&
        (onlyHears
          ? tr("gets only your voice, as sound")
          : tr("also gets your voice, as sound")),
      ...through
        .filter(Boolean)
        .map(
          (t) =>
            ways[t]?.(through.length === 1) ??
            tr("Isaac reaches it through {name}", { name: t }),
        ),
      !used && tr("connected, but gets nothing now"),
    ]
      .filter(Boolean)
      .join(" · ");
  return {
    title: tr("Privacy"),
    nodes: [
      problemsGroup(),
      group(
        tr("Who receives something"),
        tr(
          "While you work with Isaac: your words, pictures of the screen, names of buttons, windows and open apps, and the instructions and facts that fit.",
        ),
        ...(companies.length
          ? companies.map((c) => row(c.company, how(c)))
          : [h("p.empty", null, tr("Nobody. No AI service is connected."))]),
        h(
          "p.note",
          null,
          companies.some((c) => c.hears)
            ? tr("Nobody else. Isaac sends no usage data.")
            : tr(
                "Nobody else. Your voice is turned into text on this computer, and Isaac sends no usage data.",
              ),
        ),
      ),
      group(
        tr("Apps that Isaac may look at"),
        tr(
          "Isaac reads most apps as text. A few, such as games and drawing programs, it can only see in a picture of their window. Before the first picture it asks you, and your answer is kept here.",
        ),
        ...(pictures.length
          ? pictures.map(({ id, name, answer }) =>
              line(
                name ?? id,
                answer === "yes"
                  ? tr(
                      "Allowed. Your AI provider may get pictures of its window.",
                    )
                  : tr("Not allowed. No picture of it is sent."),
                btn(
                  "sec.sm",
                  tr("Ask me again"),
                  async () => {
                    await ask("takeBack", id);
                    await redraw();
                  },
                  {
                    "aria-label": tr("Ask me again about {name}", {
                      name: name ?? id,
                    }),
                  },
                ),
              ),
            )
          : [
              h(
                "p.empty",
                null,
                tr("None yet. Isaac asks you when it needs one."),
              ),
            ]),
      ),
      access.length > 0 &&
        group(
          tr("Permissions of your Mac"),
          null,
          ...accessRows(access, redraw),
        ),
      group(
        tr("History"),
        null,
        toggles(
          tr("Keep what I asked"),
          tr(
            "Beside date, length, result and cost. Deleted after 30 days, and at once when you turn this off.",
          ),
          keepRequests,
          (on) => ask("set", "keepRequests", on),
        ),
      ),
      group(
        tr("Erase"),
        null,
        line(
          tr(
            "Deletes every playbook, instruction, fact and run. Your settings stay.",
          ),
          null,
          btn("sec", tr("Erase playbooks and memory…"), async () => {
            const gone = await lose(
              (lossId) => ask("forget", "everything", null, lossId),
              tr("Erase all"),
            );
            if (gone) notice(tr("All playbooks and memory are erased."));
          }),
        ),
      ),
    ],
  };
}

/** What couldn't be read at the start. Nothing of it was thrown away. */
function problemsGroup() {
  if (!info.problems.length) return;
  const what = {
    settings: tr("Your settings"),
    playbook: tr("A playbook"),
    recording: tr("A recording"),
  };
  return group(
    tr("Damaged files"),
    null,
    ...info.problems.map((p) =>
      h(
        ".ln",
        null,
        h(
          "div",
          null,
          p.restored
            ? tr("{what}: the file was damaged. Isaac uses its copy.", {
                what: what[p.what],
              })
            : tr("{what}: the file is damaged and there is no copy.", {
                what: what[p.what],
              }),
          h("small", null, tr("The damaged file is kept, not deleted.")),
        ),
      ),
    ),
  );
}
