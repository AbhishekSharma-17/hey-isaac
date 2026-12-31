// All recordings, wherever they belong. A playbook's own page shows its own with the
// same rows, and recording.js is the page of one that isn't saved yet.
async function recordingsPage() {
  const [all, { list: books }] = await Promise.all([
    ask("recordings"),
    ask("playbooks"),
  ]);
  const { list, draft, canWatch } = all;
  return {
    title: tr("Recordings"),
    lead: tr("Do a job once, and Isaac repeats it. Say “run” and its name."),
    nodes: [
      draft && recordingCard(draft),
      canWatch
        ? group(
            null,
            null,
            line(
              tr("Record a job"),
              tr("Do it once, then click Finish in the red sign."),
              recordButton("pri", tr("Record"), all, "general"),
            ),
          )
        : h("p.note.lead", null, cantWatch()),
      group(
        tr("Your recordings"),
        null,
        ...list.map((one) => recordingRow(one, all, books, redraw)),
        !list.length && h("p.empty", null, tr("None yet.")),
        all.isShut && shutNote(),
      ),
      group(
        tr("Recording or playbook?"),
        null,
        line(
          tr("Recording: “Do this again exactly.”"),
          tr("It repeats your steps. In a playbook, it follows its rules too."),
        ),
        line(
          tr("Playbook: “This is how I want it done.”"),
          tr("Instructions and facts for one kind of work."),
        ),
      ),
    ],
  };
}

const cantWatch = () =>
  tr(
    "Isaac can’t watch what you do on this computer. When it has done a task itself, click “Save the steps” on its card.",
  );
const shutNote = () =>
  h(
    "p.note",
    null,
    tr("The system’s key store is locked, so saved recordings can’t be read."),
  );

/** Recording never begins by itself (REC-1). */
function recordButton(kind, text, { isOn }, playbookId) {
  const node = btn(kind, text, async (event) => {
    if (!event.isTrusted) return;
    await ask("startRecording", playbookId);
    notice(
      tr(
        "Isaac is recording. Do the job once, then click Finish in the red sign.",
      ),
    );
  });
  node.disabled = isOn;
  return node;
}

/** changed(): it was moved or deleted. */
function recordingRow(one, { lastRuns }, books, changed) {
  const { id, name, purpose, steps, inputs, playbookId } = one;
  const asks = inputs.map((i) => i.label).join(", ");
  const about = (text) => ({ "aria-label": tr(text, { name }) });
  const facts = [
    plural(steps.length, "{n} step", "{n} steps"),
    asks && tr("asks for {list}", { list: asks }),
    lastRuns[id] && tr("last run {when}", { when: dateText(lastRuns[id]) }),
  ];
  const place = h(
    "select.pick",
    { id: "place-" + id, ...about("Where “{name}” belongs") },
    ...books.map((b) =>
      h("option", { value: b.id, dir: "auto" }, placeName(b)),
    ),
  );
  place.value = playbookId;
  place.onchange = async () => {
    try {
      await ask("moveRecording", id, place.value);
    } catch (error) {
      place.value = playbookId;
      throw error;
    }
    await changed();
    notice(tr("Moved. It keeps its name and steps."), "ok");
  };
  return h(
    ".ln.rec",
    null,
    h(
      "div",
      null,
      h("span", { dir: "auto" }, name),
      purpose && h("small", { dir: "auto" }, purpose),
      h("small", { dir: "auto" }, facts.filter(Boolean).join(" · ")),
    ),
    h(
      "span.r",
      null,
      h("label.place", null, h("span", null, tr("Belongs to")), popup(place)),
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
            await changed();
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
    ),
  );
}
const placeName = ({ id, name }) =>
  id === "general" ? tr("Everywhere") : name;

/** On the page of a playbook. It draws itself again, so a form there keeps its changes. */
async function recordingsGroup(book) {
  const [all, { list: books }] = await Promise.all([
    ask("recordings"),
    ask("playbooks"),
  ]);
  const mine = all.list.filter((r) => r.playbookId === book.id);
  const others = all.list.filter((r) => r.playbookId !== book.id);
  const fresh = async () => node.replaceWith(await recordingsGroup(book));
  const node = group(
    tr("Recordings"),
    all.canWatch
      ? tr(
          "Steps that Isaac repeats exactly. They follow this playbook’s rules.",
        )
      : cantWatch(),
    ...mine.map((one) => recordingRow(one, all, books, fresh)),
    !mine.length && h("p.empty", null, tr("None yet.")),
    all.isShut && shutNote(),
    h(
      ".after",
      null,
      others.length > 0 &&
        btn("sec", tr("Add an existing one…"), async () => {
          const id = await chosenOf(others, books);
          if (!id) return;
          await ask("moveRecording", id, book.id);
          await fresh();
        }),
      all.canWatch &&
        recordButton("sec", tr("Record for this playbook"), all, book.id),
    ),
  );
  return node;
}
/** Which recording goes into the playbook, or undefined. */
function chosenOf(list, books) {
  const from = ({ playbookId }) =>
    placeName(books.find((b) => b.id === playbookId));
  const pick = h(
    "select.pick",
    { autofocus: true },
    ...list.map((one) =>
      h("option", { value: one.id }, `${one.name} (${from(one)})`),
    ),
  );
  const label = h("label.place", null, h("span", null, tr("Recording")));
  label.append(popup(pick));
  return dialog(tr("Add a recording to this playbook"), (close) => [
    label,
    h("p.note", null, tr("It moves here and keeps its name and steps.")),
    h(
      ".ends",
      null,
      btn("sec", tr("Cancel"), () => close()),
      btn("pri", tr("Add"), () => close(pick.value)),
    ),
  ]);
}

/** While a recording waits for Save. */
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
