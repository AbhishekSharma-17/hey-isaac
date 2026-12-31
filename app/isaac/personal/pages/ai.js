// The AI services, and which model does what.
async function aiPage() {
  const lines = await ask("connections");
  const { whenPlanIsUp } = info.settings;
  const ready = lines.filter((c) => c.ready);
  const plan = lines.find((c) => c.id === "chatgpt");
  const changePlan = async (role, model) => {
    const { settings } = await ask("start");
    const next = withRole(settings.whenPlanIsUp, role, model);
    await ask("set", "whenPlanIsUp", next);
    await redraw();
  };
  const testRow = (id) =>
    does(
      "sec.sm",
      tr("Test"),
      async () => {
        const { models: n } = await ask("testKey", id);
        notice(
          tr("Works. It offers {models}.", {
            models: plural(n, "{n} model", "{n} models"),
          }),
          "ok",
        );
      },
      { working: tr("Testing…"), "aria-label": tr("Test {id}", { id }) },
    );
  const row = (c) => {
    const { id, name, address, speechOnly } = c;
    return line(
      name,
      id === "chatgpt"
        ? tr("Uses your plan’s limits, not money per request.")
        : speechOnly
          ? tr("Only for speech. You find it under Voice.")
          : (address ?? tr("With your API key.")),
      ...(id === "chatgpt"
        ? [btn("sec.sm", tr("See usage"), () => ask("openUsage"))]
        : []),
      !speechOnly && testRow(id),
      id !== "chatgpt" &&
        btn("sec.sm", tr("Edit…"), () => connectDialog(c, () => redraw()), {
          id: "edit-" + id,
          "aria-label": tr("Edit {name}", { name }),
        }),
      btn("sec.sm", id === "chatgpt" ? tr("Sign out") : tr("Remove"), () =>
        leave(id, name),
      ),
    );
  };

  return {
    title: tr("AI"),
    lead: tr(
      "Isaac thinks with an AI provider that you choose. You pay it directly.",
    ),
    nodes: [
      group(
        tr("Connected"),
        null,
        ...(ready.length
          ? ready.map(row)
          : [
              h(
                "p.empty",
                null,
                tr("Nothing yet. Isaac can’t work without one. Add one below."),
              ),
            ]),
      ),
      group(
        tr("Add a provider"),
        tr(
          "Choose who runs the AI. Your keys stay on this computer, encrypted.",
        ),
        ...providerRows(lines, () => redraw()),
      ),
      await roleGroup(lines, redraw),
      plan?.ready &&
        group(
          tr("When your ChatGPT plan is used up"),
          tr("Choose what Isaac goes on with. This then costs money."),
          ...roleRows({
            of: ["fast", "deep"],
            chosen: whenPlanIsUp ?? {},
            lines: lines.filter((c) => c.id !== "chatgpt"),
            change: changePlan,
            unset: tr("Stop and tell me"),
            prefix: "plan",
          }),
        ),
    ],
  };
}

async function leave(id, name) {
  const isPlan = id === "chatgpt";
  const sure = await dialog(
    isPlan ? tr("Sign out of ChatGPT?") : tr("Remove {name}?", { name }),
    (close) => [
      h(
        "p",
        null,
        isPlan
          ? tr("Isaac can’t use your plan until you sign in again.")
          : tr(
              "Isaac deletes its key. Models from {name} that you chose go back to Automatic.",
              { name },
            ),
      ),
      h(
        ".ends",
        null,
        btn("sec", tr("Cancel"), () => close(false), { autofocus: true }),
        btn("danger", isPlan ? tr("Sign out") : tr("Remove"), () =>
          close(true),
        ),
      ),
    ],
  );
  if (!sure) return;
  const done = await ask(...(isPlan ? ["signOut"] : ["disconnect", id]));
  await redraw();
  if (done?.revoked === false)
    notice(
      tr(
        "Signed out here. OpenAI couldn’t be reached, so end the session in your ChatGPT settings too.",
      ),
      "warn",
    );
}
