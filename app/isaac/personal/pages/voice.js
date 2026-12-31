// How Isaac hears. speechTable() is in the setup too.
const sizes = () => [
  {
    value: "light",
    title: tr("Light"),
    detail: tr("Least memory and battery."),
  },
  {
    value: "standard",
    title: tr("Standard"),
    detail: tr("The best speech model for your languages."),
  },
];
/** The one Isaac hears with. Without the chosen one's file it's the built-in one. */
const hearsWith = (models) => {
  const ready = models.filter((m) => m.state === "ready");
  return ready.find((m) => m.id === info.settings.speechModel) ?? ready[0];
};
const speechBadge = (m) =>
  m.available === false
    ? tr("Later")
    : m.state === "loading"
      ? tr("{n}% loaded", { n: m.percent ?? 0 })
      : m.state === "none"
        ? tr("Not loaded")
        : m.id === "whisper-base"
          ? tr("Built in")
          : tr("Loaded");
/** All speech models with what they can do. Only a ready one can be chosen. */
function speechTable(models, choose) {
  return choices(
    tr("Speech model"),
    models.map((m) => ({
      value: m.id,
      title: m.name,
      detail: [
        m.good,
        [
          m.languages.map(languageName).join(", "),
          tr("{size} on disk", { size: sizeText(m.sizeMb) }),
          tr("{size} of memory", { size: sizeText(m.memoryMb) }),
        ].join(" · "),
      ]
        .filter(Boolean)
        .join("\n"),
      badge: speechBadge(m),
      disabled: m.state !== "ready",
    })),
    hearsWith(models)?.id,
    choose,
  );
}

/** Below the table: getting a model, stopping that, and deleting it. The last one stays. */
function speechButtons(models) {
  const ready = models.filter((m) => m.state === "ready");
  return models
    .filter((m) => m.available !== false)
    .filter((m) => m.state !== "ready" || ready.length > 1)
    .map((m) => {
      const { id, name, state } = m;
      if (state === "ready")
        return btn("sec", tr("Delete {name}", { name }), async () => {
          await ask("removeSpeech", id);
          await redraw();
        });
      if (state === "loading")
        return btn("sec", tr("Stop loading {name}", { name }), () =>
          ask("stopSpeech", id),
        );
      return btn(
        "sec",
        tr("Load {name} ({size})", { name, size: sizeText(m.sizeMb) }),
        async () => {
          const done = ask("downloadSpeech", id);
          done.finally(() => shown() && redraw()).catch(() => {}); // told below
          await redraw();
          await done;
        },
      );
    });
}
const shown = () => current?.name === "voice";
let looking;
/** The percentage goes on while a model loads. */
function follow(models) {
  clearTimeout(looking);
  if (!models.some((m) => m.state === "loading")) return;
  looking = setTimeout(async () => {
    if (!shown()) return;
    const isBusy = /^(?:INPUT|TEXTAREA|SELECT)$/.test(
      document.activeElement.tagName,
    );
    if (isBusy || document.querySelector("dialog, [aria-busy]"))
      return follow(models);
    await redraw();
  }, 1000);
}

async function voicePage() {
  const { size, language, whenOpened, micSharedWith } = info.settings;
  const [models, services] = await Promise.all([
    ask("speech"),
    ask("speechServices"),
  ]);
  const usable = hearsWith(models);
  follow(models);
  const { speech } = info.settings.models ?? {};
  const hears = services.find((s) => s.id === speech?.connection)?.name;
  const set = (key) => (value) => ask("set", key, value);

  const spoken = h(
    "select.pick",
    { id: "language" },
    ...(usable?.languages ?? ["en"]).map((code) =>
      h("option", { value: code }, languageName(code)),
    ),
    h("option", { value: "auto" }, tr("Several languages")),
  );
  spoken.value = language;
  spoken.onchange = () => set("language")(spoken.value);

  const shared = h("textarea.area.short", {
    placeholder: tr("One app per line, such as Loom"),
    spellcheck: "false",
  });
  shared.value = micSharedWith.join("\n");
  shared.onchange = () =>
    set("micSharedWith")([
      ...new Set(
        shared.value
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
      ),
    ]);

  return {
    title: tr("Voice"),
    lead: hears
      ? tr("What you say goes to {name} as sound.", { name: hears })
      : tr("What you say is turned into text on this computer."),
    nodes: [
      group(
        tr("When Isaac opens"),
        null,
        choices(
          tr("When Isaac opens"),
          [
            {
              value: "listen",
              title: tr("Listen"),
              detail: tr("The microphone goes on at once. You can still type."),
            },
            {
              value: "type",
              title: tr("Type"),
              detail: tr(
                "The text box is ready. The microphone stays as it was.",
              ),
            },
          ],
          whenOpened,
          set("whenOpened"),
        ),
      ),
      group(
        tr("How much Isaac uses"),
        null,
        choices(tr("How much Isaac uses"), sizes(), size, async (value) => {
          await set("size")(value);
          await redraw();
        }),
      ),
      speechPlace(speech, services, Boolean(usable)),
      speech && serviceGroup(speech, services),
      group(
        tr("Local models"),
        hears
          ? tr(
              "Isaac still uses it for “Stop”, and when {name} can’t be reached.",
              { name: hears },
            )
          : tr("The sound never leaves this computer."),
        models.length
          ? speechTable(models, async (id) => {
              await set("speechModel")(id);
              await redraw();
            })
          : h("p.empty", null, tr("No speech model here. You can still type.")),
        usable &&
          h(
            ".after",
            null,
            ...speechButtons(models),
            does(
              "sec",
              tr("Test on this computer"),
              async () => {
                const { seconds, verdict } = await ask("testSpeech", usable.id);
                notice(
                  tr("{verdict}: {n} seconds for a short sentence.", {
                    verdict,
                    n: seconds,
                  }),
                  "ok",
                );
              },
              { working: tr("Testing…") },
            ),
          ),
      ),
      group(
        tr("Language"),
        null,
        line(
          h("label", { for: "language" }, tr("I speak")),
          tr(
            "With several languages, short commands can be misheard more often.",
          ),
          popup(spoken),
        ),
      ),
      group(
        tr("Calls"),
        tr("When another app uses the microphone, Isaac stops listening."),
        field(tr("Keep listening beside these apps"), shared),
      ),
    ],
  };
}
