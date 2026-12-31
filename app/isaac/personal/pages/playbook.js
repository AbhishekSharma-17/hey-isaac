// One playbook: how to do the job, and the facts about it. The two are kept and
// saved apart: the form with Save, facts one by one.
async function playbookPage(book) {
  const isNew = book.id === "new";
  const isGeneral = book.id === "general";
  const hasRecordings = !isNew && !isGeneral;
  const [{ settings }, lines, runs, recordings] = await Promise.all([
    ask("start"),
    ask("connections"),
    isNew ? [] : ask("history", book.id),
    hasRecordings && recordingsGroup(book),
  ]);
  const form = {
    id: book.id,
    name: book.name,
    instructions: book.instructions,
    usesGeneral: book.usesGeneral,
    models: book.models ?? {},
    apps: book.apps ?? null,
  };
  const before = JSON.stringify(form);
  const isChanged = () => JSON.stringify(form) !== before;

  const name = input({
    value: book.name,
    maxlength: info.limits.name,
    placeholder: tr("Weekly invoices"),
  });
  const text = h("textarea.area" + (isGeneral ? ".middle" : ".tall"), {
    dir: "auto",
    spellcheck: "true",
  });
  text.value = book.instructions;
  const count = h("p.note");
  const save = does("pri", isNew ? tr("Save playbook") : tr("Save"), store);
  function mark() {
    form.name = name.value;
    form.instructions = text.value;
    const isLong = text.value.trim().length > info.limits.short;
    count.textContent = isLong
      ? tr(
          "Long instructions go only to the Deep model. Fast gets the part under “Rules:”.",
        )
      : isGeneral
        ? tr(
            "For example: “Keep my mails short” or “Save downloads in Finance”.",
          )
        : tr(
            "Say what the goal is, the steps, what never to do, and when it’s done.",
          );
    save.disabled = !isNew && !isChanged();
  }
  name.oninput = text.oninput = mark;

  async function store() {
    if (!isGeneral && !name.value.trim()) {
      name.focus();
      return notice(tr("Give it a name first."), "warn");
    }
    const saved = await ask("savePlaybook", form);
    isUnsaved = () => false;
    await (isGeneral ? go("memory") : go("playbooks", { id: saved.id }));
    notice(tr("Saved."), "ok");
  }

  const apps = h(".cell");
  function drawApps() {
    const isLimited = form.apps !== null;
    const add = input({
      placeholder: tr("Name of an app, such as Mail"),
      "aria-label": tr("Add an app"),
    });
    const list = h(
      "ul.chips",
      null,
      ...(form.apps ?? []).map((app) =>
        h(
          "li",
          null,
          app,
          round("", tr("Remove {app}", { app }), "close", () => {
            const left = form.apps.filter((a) => a !== app);
            form.apps = left.length ? left : null;
            drawApps();
          }),
        ),
      ),
    );
    const adder = h(
      "form.key",
      null,
      add,
      h("button.btn.sec", null, tr("Add")),
    );
    adder.lastChild.type = "submit";
    adder.onsubmit = (event) => {
      event.preventDefault();
      const app = add.value.trim();
      if (!app) return;
      form.apps = [...new Set([...(form.apps ?? []), app])];
      drawApps();
      apps.querySelector("input").focus();
    };
    apps.replaceChildren(
      h(
        "p",
        null,
        isLimited
          ? tr("Isaac uses only these apps in this playbook:")
          : tr("Every app. Add one to allow only the apps in this list."),
      ),
      list,
      adder,
    );
    mark();
  }
  const models = h("div");
  const drawModels = () => {
    models.replaceChildren(
      ...roleRows({
        of: rolesNow(settings),
        chosen: form.models,
        lines,
        change: async (role, model) => {
          form.models = withRole(form.models, role, model);
          drawModels();
        },
        unset: tr("As in Settings"),
        prefix: "book-models",
      }),
    );
    mark();
  };
  if (!isGeneral) {
    drawApps();
    drawModels();
  }
  mark();

  return {
    title: isNew ? tr("New playbook") : book.name,
    before: round("", tr("All playbooks"), "back", () => go("playbooks")),
    tools: save,
    isChanged,
    nodes: [
      isNew &&
        book.name &&
        h(
          "p.tip.lead",
          null,
          tr(
            "An AI wrote these steps while it worked. Read them, change what you like, then save.",
          ),
        ),
      group(
        tr("Instructions"),
        isGeneral
          ? tr("How Isaac should work. It follows them in every job.")
          : tr("How to do this job. Isaac follows them."),
        !isGeneral && field(tr("Name"), name),
        field(tr("What Isaac should do"), text),
        count,
      ),
      isNew
        ? group(
            tr("Memory"),
            null,
            h("p.empty", null, tr("You can add facts after saving.")),
          )
        : factsGroup(book, isGeneral),
      recordings,
      !isGeneral &&
        group(
          tr("General memory"),
          null,
          toggles(
            tr("Use what General knows"),
            tr("Facts of this playbook win where the two differ."),
            form.usesGeneral,
            (on) => {
              form.usesGeneral = on;
              mark();
            },
          ),
        ),
      !isGeneral && group(tr("Allowed apps"), null, apps),
      !isGeneral && group(tr("Models"), null, models),
      runs.length > 0 && group(tr("Runs"), null, runTable(runs, false)),
      !isNew &&
        !isGeneral &&
        group(
          null,
          null,
          line(
            tr("Delete"),
            null,
            btn("sec", tr("Delete this playbook…"), async () => {
              const gone = await lose((lossId) =>
                ask("removePlaybook", book.id, lossId),
              );
              if (!gone) return;
              isUnsaved = () => false;
              await go("playbooks");
              notice(tr("“{name}” is deleted.", { name: book.name }));
            }),
          ),
        ),
    ],
  };
}

/** Facts are saved at once, each by its own click (MEM-5). */
function factsGroup(book, isGeneral) {
  const list = h("ul.facts");
  const add = input({
    id: "fact",
    dir: "auto",
    maxlength: info.limits.fact,
    placeholder: tr("The accountant is Priya"),
    "aria-label": tr("A new fact"),
  });
  const status = h("p.tip", { role: "status" });
  const clear = btn("sec", tr("Forget all…"), async () => {
    if (
      await lose(
        (lossId) => ask("forget", book.id, null, lossId),
        tr("Forget all"),
      )
    )
      await fresh();
  });
  const form = h(
    "form.key",
    null,
    add,
    h("button.btn.sec", null, tr("Save fact")),
  );
  form.lastChild.type = "submit";
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!add.value.trim()) return add.focus();
    try {
      const { warning } = await ask("addFact", add.value.trim(), book.id);
      add.value = "";
      status.className = "tip ok";
      status.textContent = [tr("Saved."), warning].filter(Boolean).join(" ");
      await fresh();
    } catch (error) {
      status.className = "tip warn";
      status.textContent = error.message;
    }
    add.focus();
  };
  async function fresh() {
    const now = (await ask("playbooks")).list.find((b) => b.id === book.id);
    show(now.facts);
  }
  function show(facts) {
    list.replaceChildren(
      ...facts.map((f) =>
        h(
          "li",
          null,
          h("span", { dir: "auto" }, f.text),
          round(
            "",
            tr("Forget “{text}”", { text: f.text }),
            "close",
            async () => {
              const gone = await lose(
                (lossId) => ask("forget", book.id, f.id, lossId),
                tr("Forget"),
              );
              if (gone) await fresh();
              add.focus();
            },
          ),
        ),
      ),
    );
    clear.hidden = facts.length < 2;
  }
  show(book.facts);
  return group(
    tr("Memory"),
    isGeneral
      ? tr(
          "Facts about you and your work. Isaac uses them, but they aren’t orders. It saves one only when you write it here or say “remember that…”.",
        )
      : tr(
          "Facts about this job. You can also say “remember that…” while it is open.",
        ),
    list,
    h(".cell", null, form, status),
    h(".after", null, clear),
  );
}
