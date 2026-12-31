// Which model does what. Without a choice Isaac picks a good one by itself.
const roles = {
  decide: {
    name: tr("Decision"),
    does: tr("Sorts what you say, in a fraction of a second."),
  },
  fast: { name: tr("Fast"), does: tr("Does the steps on your screen.") },
  deep: {
    name: tr("Deep"),
    does: tr("Plans longer jobs and answers hard questions."),
  },
};
const markText = {
  decides: tr("made for decisions"),
  fastest: tr("fastest"),
  strongest: tr("strongest"),
  light_guess: tr("probably light on your plan"),
};
const speeds = [
  ["quick", tr("Quick")],
  ["normal", tr("Normal")],
  ["thorough", tr("Thorough")],
];
const mostShown = 80;
const testKind = { ready: "ok", slow: "warn", names_only: "warn" };

/** All choices with a new one for this role. Null takes it away. */
function withRole(chosen, role, next) {
  const { [role]: _, ...others } = chosen ?? {};
  return next ? { ...others, [role]: next } : others;
}

/**
 * Rows for the roles. chosen: { fast: { connection, model, thinking? } }.
 * change(role, model) saves one, or null for no choice. unset: what a role without one shows.
 * uses: what such a role takes by itself.
 */
function roleRows({ of, chosen, lines, change, unset, uses = {}, prefix }) {
  const nameOf = (id) => lines.find((c) => c.id === id)?.name ?? id;
  const short = ({ model }) => model.split("/").at(-1);
  const itself = (use) =>
    use
      ? h(
          "span.model",
          null,
          unset,
          h("small", null, `${short(use)} · ${nameOf(use.connection)}`),
        )
      : unset;
  return of.map((role) => {
    const mine = chosen[role];
    return opens(
      roles[role].name,
      roles[role].does,
      async () => {
        const next = await pickModel({ role, mine, lines, unset });
        if (next === undefined) return;
        await change(role, next);
      },
      {
        id: `${prefix}-${role}`,
        value: mine
          ? h(
              "span.model",
              null,
              short(mine),
              h("small", null, nameOf(mine.connection)),
            )
          : itself(uses[role]),
      },
    );
  });
}

/** The Decision role is there only while it is switched on. */
const rolesNow = ({ decisions }) => [
  ...(decisions ? ["decide"] : []),
  "fast",
  "deep",
];

/** Who does what, in the setup and in Settings. again(): draws the page anew. */
async function roleGroup(lines, again) {
  const { settings } = await ask("start");
  const { decisions, hurry } = settings;
  return group(
    tr("Which AI does what"),
    tr("Automatic picks good ones from what you connected."),
    ...roleRows({
      of: rolesNow(settings),
      chosen: settings.models ?? {},
      lines,
      async change(role, model) {
        // Another role may have changed since this page was drawn.
        const { settings: now } = await ask("start");
        await ask("set", "models", withRole(now.models, role, model));
        await again();
      },
      unset: tr("Automatic"),
      uses: await ask("uses"),
      prefix: "models",
    }),
    toggles(
      tr("Use a decision model"),
      tr(
        "A small extra AI sorts every sentence first. It can tell when you talk to someone else. Without it, Isaac takes everything it hears as meant for it.",
      ),
      decisions,
      async (on) => {
        await ask("set", "decisions", on);
        await again();
      },
    ),
    lines.some((c) => c.id === "chatgpt" && c.ready) &&
      toggles(
        tr("Faster answers from ChatGPT"),
        tr(
          "Isaac thinks in about half the time. It may use up your plan’s limit sooner.",
        ),
        hurry,
        (on) => ask("set", "hurry", on),
      ),
  );
}

/**
 * All models of a service, with a search. get() -> [{ id, name }].
 * detail(model): what it says below the name. isFirst(model): they come at the top.
 * mayType(): a name that the list doesn't have can be used as well.
 * onPick(id): the chosen one, or undefined while there is none.
 */
function modelFinder({ get, detail, isFirst = () => false, mayType, onPick }) {
  let picked;
  let all = [];
  let turn = 0;
  const find = h("input.find", {
    type: "search",
    placeholder: tr("Find a model"),
    "aria-label": tr("Find a model"),
  });
  const list = h(".models.box");
  const mark = () =>
    onPick(mayType() || all.some((m) => m.id === picked) ? picked : undefined);
  function draw() {
    const typed = find.value.trim();
    const wanted = typed.toLowerCase().split(/\s+/);
    const found = all.filter((m) =>
      wanted.every((w) => `${m.name} ${m.id}`.toLowerCase().includes(w)),
    );
    if (mayType() && typed && !all.some((m) => m.id === typed))
      found.push({ id: typed, name: typed, isTyped: true });
    // The chosen one and those made for this role come first.
    const rank = (m) => (m.id === picked) * 2 + (!m.isTyped && isFirst(m));
    const shown = found
      .toSorted((a, b) => rank(b) - rank(a))
      .slice(0, mostShown);
    list.replaceChildren(
      shown.length
        ? choices(
            tr("Models"),
            shown.map((m) => ({
              value: m.id,
              title: m.name,
              detail: m.isTyped ? tr("the name you typed") : detail(m),
            })),
            picked,
            (id) => {
              picked = id;
              mark();
            },
          )
        : h("p.note", null, tr("No model with this name.")),
      ...(found.length > shown.length
        ? [
            h(
              "p.note",
              null,
              tr("{n} more. Type a part of the name.", {
                n: found.length - shown.length,
              }),
            ),
          ]
        : []),
    );
  }
  async function load(id) {
    const mine = ++turn;
    picked = id;
    all = [];
    list.replaceChildren(h("p.note", null, tr("Getting the list…")));
    mark();
    try {
      const found = await get();
      if (mine !== turn) return;
      all = found;
      draw();
      mark();
    } catch (error) {
      if (mine !== turn) return;
      list.replaceChildren(h("p.tip.warn", null, error.message));
      if (mayType())
        list.append(
          h("p.note", null, tr("You can type the model’s name above.")),
        );
    }
  }
  find.oninput = draw;
  return { find, list, load };
}

/** -> { connection, model, thinking }, null for no choice, or undefined after Cancel. */
function pickModel({ role, mine, lines, unset }) {
  const ready = lines.filter((c) => c.ready && !c.speechOnly);
  return dialog(tr("Model for {role}", { role: roles[role].name }), (close) => {
    if (!ready.length)
      return [
        h("p", null, tr("Connect an AI service first.")),
        h(
          ".ends",
          null,
          btn("pri", tr("Close"), () => close()),
        ),
      ];
    let picked;
    let thinking = mine?.thinking ?? (role === "deep" ? "normal" : "quick");
    const service = h(
      "select.pick",
      { id: "service" },
      ...ready.map(({ id, name }) => h("option", { value: id }, name)),
    );
    if (ready.some((c) => c.id === mine?.connection))
      service.value = mine.connection;
    const status = h("p.tip", { role: "status" });
    const use = btn("pri", tr("Use this model"), () =>
      close({ connection: service.value, model: picked, thinking }),
    );
    const test = does(
      "sec",
      tr("Test"),
      async () => {
        const model = picked;
        status.className = "tip";
        status.textContent = tr("Asking the model one small question…");
        try {
          const { result, message } = await ask(
            "testModel",
            { connection: service.value, model },
            role,
          );
          if (model !== picked) return;
          status.className = "tip " + (testKind[result] ?? "warn");
          status.textContent = message;
        } catch (error) {
          status.className = "tip warn";
          status.textContent = error.message;
        }
      },
      { working: tr("Testing…") },
    );
    const { find, list, load } = modelFinder({
      get: () => ask("models", service.value),
      detail: (m) =>
        [
          m.sees ? tr("sees pictures") : tr("text only"),
          ...m.marks.map((k) => markText[k]).filter(Boolean),
        ].join(" · "),
      isFirst: (m) => role === "decide" && m.marks.includes("decides"),
      // Someone's own server may offer models that its list doesn't name.
      mayType: () => !!ready.find((c) => c.id === service.value)?.address,
      onPick(model) {
        if (model !== picked) status.textContent = "";
        picked = model;
        use.disabled = test.disabled = !picked;
      },
    });
    const start = () =>
      load(service.value === mine?.connection ? mine.model : undefined);
    service.onchange = start;
    start();
    return [
      h("p.note", null, roles[role].does),
      h(
        ".pickers",
        null,
        h("label.sr", { for: "service" }, tr("Service")),
        popup(service),
        find,
      ),
      list,
      role !== "decide" &&
        h(
          ".ln",
          null,
          words(
            tr("Thinking"),
            tr(
              "Quick leaves thinking out where the AI allows it. More thinking helps with big jobs, and takes longer.",
            ),
          ),
          h(
            "span.r",
            null,
            segments(tr("Thinking"), speeds, thinking, (v) => (thinking = v)),
          ),
        ),
      status,
      h(
        ".ends",
        null,
        test,
        h("i"),
        btn("sec", unset, () => close(null)),
        btn("sec", tr("Cancel"), () => close()),
        use,
      ),
    ].filter(Boolean);
  });
}
