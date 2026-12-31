// Recordings: the group on the list of playbooks (all of them) and on a playbook's own
// page, and the page where a list of steps is read, changed and saved. Nothing is saved before the click on Save (REC-4).
function recordingsGroup(book, { list, canWatch, isOn, isShut }, books) {
  const mine = books ? list : list.filter((r) => r.playbookId === book.id);
  const home = ({ playbookId }) =>
    playbookId !== book.id && books?.find((b) => b.id === playbookId)?.name;
  const row = (one) => {
    const { id, name, steps, inputs } = one;
    const asks = inputs.map((i) => i.label).join(", ");
    const about = (text) => ({ "aria-label": tr(text, { name }) });
    return line(
      name,
      [
        home(one),
        plural(steps.length, "{n} step", "{n} steps"),
        asks && tr("asks for {list}", { list: asks }),
      ]
        .filter(Boolean)
        .join(" · "),
      btn(
        "sec.sm",
        tr("Edit"),
        async () => {
          await ask("editRecording", id);
          await go("recording");
        },
        about("Edit {name}"),
      ),
      btn(
        "sec.sm",
        tr("Delete…"),
        async () => {
          if (await lose((lossId) => ask("removeRecording", id, lossId)))
            await redraw();
        },
        about("Delete {name}"),
      ),
      does(
        "sec.sm",
        tr("Run"),
        async () => {
          await ask("runRecording", id);
          notice(tr("“{name}” is running.", { name }), "ok");
        },
        about("Run {name}"),
      ),
    );
  };
  // Recording never begins by itself (REC-1).
  const record = btn("sec", tr("Record"), async (event) => {
    if (!event.isTrusted) return;
    await ask("startRecording", book.id);
    notice(
      tr(
        "Isaac is recording. Do the job once, then click Finish in the red sign.",
      ),
    );
  });
  record.disabled = isOn;
  return group(
    tr("Recordings"),
    canWatch
      ? tr("Do the job once, and Isaac repeats it. Say “run” and its name.")
      : tr(
          "Isaac can’t watch what you do on this computer. When it has done a task itself, click “Save the steps” on its card.",
        ),
    ...mine.map(row),
    !mine.length && h("p.empty", null, tr("None yet.")),
    isShut &&
      h(
        "p.note",
        null,
        tr(
          "The system’s key store is locked, so saved recordings can’t be read.",
        ),
      ),
    canWatch && h(".after", null, record),
  );
}

/** On the list of playbooks, while a recording waits for Save. */
const recordingCard = (draft) =>
  h(
    "section.offer",
    { "aria-labelledby": "recording-offer" },
    h(
      "div",
      null,
      h("h2", { id: "recording-offer" }, tr("This recording isn’t saved yet")),
      h(
        "p",
        { dir: "auto" },
        draft.name || plural(draft.steps.length, "{n} step", "{n} steps"),
      ),
    ),
    h(
      ".two",
      null,
      btn("sec", tr("Throw away"), async () => {
        await ask("dropRecording");
        await redraw();
      }),
      btn("pri", tr("Look at it"), () => go("recording")),
    ),
  );

async function recordingPage() {
  const { draft } = await ask("recordings");
  const back = (id) =>
    round("", tr("All playbooks"), "back", () => go("playbooks", id && { id }));
  if (!draft)
    return {
      title: tr("Recording"),
      before: back(),
      nodes: [group(null, null, h("p.empty", null, tr("Nothing to save.")))],
    };
  const writer = draft.isNew ? await ask("recordingWriter") : null;
  const asked = (id) => draft.inputs.find((i) => i.id === id)?.label;
  const form = {
    name: draft.name,
    purpose: draft.purpose,
    steps: draft.steps.map(
      ({ id, action, text, asks, asksFor, inputId, target }) => ({
        id,
        ...(action === "fill" && text != null && { text }),
        asks: !!(asks || inputId),
        asksFor: asksFor ?? asked(inputId) ?? target?.name ?? "",
      }),
    ),
  };
  const before = JSON.stringify(form);
  const isChanged = () => JSON.stringify(form) !== before;

  const name = input({
    value: form.name,
    maxlength: info.limits.name,
    placeholder: tr("Monthly invoice"),
  });
  const purpose = input({
    value: form.purpose,
    maxlength: 300,
    placeholder: tr("Makes the invoice of a month"),
  });
  name.oninput = purpose.oninput = () => {
    form.name = name.value;
    form.purpose = purpose.value;
    mark();
  };

  const word = does(
    "sec",
    tr("Word it with AI"),
    async () => {
      await ask("wordRecording");
      await redraw();
    },
    { working: tr("Wording…") },
  );
  function mark() {
    // Its answer would take the place of what was just typed.
    word.disabled = isChanged();
  }

  const list = h("ol.facts.steps");
  const eased = h("p.note");
  /** What Isaac no longer asks because of the AI is said before Save (REC-7). */
  function drawEased() {
    const all = form.steps.flatMap(({ id }, i) =>
      draft.eased?.includes(id) ? [String(i + 1)] : [],
    );
    eased.hidden = !all.length;
    eased.textContent = tr(
      all.length === 1
        ? "The AI says step {list} changes nothing outside, so Isaac won’t ask there."
        : "The AI says steps {list} change nothing outside, so Isaac won’t ask there.",
      { list: new Intl.ListFormat(uiLanguage).format(all) },
    );
  }
  const short = (title) =>
    title.length > 40 ? title.slice(0, 39).trimEnd() + "…" : title;
  const about = ({ id, app, window, site, action, expect }) =>
    [
      action !== "open_app" && (site?.replace(/^https?:\/\//, "") ?? app),
      window !== app && short(window),
      draft.asksFirst.includes(id) && tr("Isaac asks first"),
      ["sign_in", "by_hand"].includes(action) && tr("You do this yourself"),
      expect?.there && tr("Then “{name}” is there", { name: expect.there }),
      expect?.gone && tr("Then “{name}” is gone", { name: expect.gone }),
    ]
      .filter(Boolean)
      .join(" · ");
  function drawSteps() {
    drawEased();
    list.replaceChildren(
      ...form.steps.map((edit, i) => {
        const step = draft.steps.find((s) => s.id === edit.id);
        const sentence = h("p", { dir: "auto" }, step.label);
        // The sentence follows from what is written, never the other way round.
        const isLong = /\n/.test(edit.text ?? "");
        const props = {
          maxlength: 2000,
          dir: "auto",
          "aria-label": tr("What step {n} writes", { n: i + 1 }),
        };
        const writes =
          edit.text !== undefined &&
          (isLong ? h("textarea.area.short", props) : input(props));
        if (writes) writes.value = edit.text;
        if (writes)
          writes.oninput = () => {
            edit.text = writes.value;
            sentence.textContent = step.label.replace(
              `“${step.text}”`,
              () => `“${edit.text}”`,
            );
            mark();
          };
        const remove = round(
          "",
          tr("Leave out step {n}", { n: i + 1 }),
          "close",
          () => {
            form.steps = form.steps.filter((s) => s !== edit);
            drawSteps();
            mark();
            (list.querySelectorAll("li > .rnd")[i] ?? name).focus();
          },
        );
        const canAsk = !!step.inputId || (step.action === "fill" && step.text);
        const what = input({
          value: edit.asksFor,
          maxlength: info.limits.name,
          placeholder: tr("Month"),
          "aria-label": tr("What step {n} asks for", { n: i + 1 }),
        });
        what.hidden = !edit.asks;
        if (writes) writes.hidden = edit.asks;
        what.oninput = () => {
          edit.asksFor = what.value;
          mark();
        };
        const asks = toggles(tr("Asks each time"), null, edit.asks, (on) => {
          edit.asks = on;
          what.hidden = !on;
          if (writes) writes.hidden = on;
          mark();
        });
        // Its text was never kept, so there is nothing else to write.
        asks.disabled = !!step.inputId;
        return h(
          "li",
          null,
          h("span.n", { "aria-hidden": "true" }, String(i + 1)),
          h(
            "div",
            null,
            sentence,
            !!about(step) && h("small", { dir: "auto" }, about(step)),
            writes && h(".writes", null, writes),
            canAsk && h(".asks", null, asks, what),
          ),
          remove,
        );
      }),
    );
  }
  drawSteps();
  mark();
  const steps = group(tr("Steps"), tr("Isaac does them in this order."), list);
  steps.querySelector(".note").after(eased); // above the list, so that it is seen

  const save = does("pri", tr("Save recording"), async () => {
    if (!name.value.trim()) {
      name.focus();
      return notice(tr("Give it a name first."), "warn");
    }
    const { playbookId } = await ask("saveRecording", form);
    isUnsaved = () => false;
    await go("playbooks", { id: playbookId });
    notice(tr("Saved. Say “run {name}”.", { name: name.value.trim() }), "ok");
  });
  const home = draft.isHomeless ? undefined : draft.playbookId;
  const drop = btn("sec", tr("Throw away"), async () => {
    await ask("dropRecording");
    isUnsaved = () => false;
    await go("playbooks", home && { id: home });
  });

  return {
    title: draft.isNew ? tr("New recording") : draft.name,
    lead: tr(
      "Read the steps and change what you like. A saved recording allows nothing: Isaac still asks before it sends, pays or deletes.",
    ),
    before: back(home),
    tools: save,
    isChanged,
    nodes: [
      draft.isHomeless &&
        h(
          "p.note",
          null,
          tr("Its playbook was deleted, so it will be saved in General."),
        ),
      writer &&
        group(
          null,
          null,
          line(
            tr("Let the AI word it"),
            tr(
              "The names, window titles and texts in this list go to {service} ({model}). No pictures.",
              writer,
            ),
            word,
          ),
        ),
      group(
        tr("What it is"),
        null,
        field(tr("Name"), name),
        field(tr("What it is for"), purpose),
      ),
      steps,
      group(
        null,
        null,
        line(
          draft.isNew ? tr("Don’t keep it") : tr("Leave it as it was"),
          null,
          drop,
        ),
      ),
    ],
  };
}
