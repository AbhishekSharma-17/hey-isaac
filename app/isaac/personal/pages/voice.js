// How Isaac hears. speechTable() and memoryGroup() are in the setup too.
/** Choosing "light" ends Nemotron once (ear/index.js). Nothing else reads this setting. */
const memoryGroup = (size, choose, suggested) =>
  group(
    tr("Computer memory"),
    tr(
      "This is only about Nemotron, the larger speech model on this computer. Whisper base is small.",
    ),
    choices(
      tr("Computer memory"),
      [
        {
          value: "light",
          title: tr("Save memory"),
          detail: tr(
            "Closes Nemotron now, which frees about 320 MB. It opens again when you next speak.",
          ),
        },
        {
          value: "standard",
          title: tr("Keep Nemotron open"),
          detail: tr("It is ready at once whenever you speak."),
        },
      ].map((s) => ({ ...s, badge: s.value === suggested && tr("Suggested") })),
      size,
      choose,
    ),
  );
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
        ? tr("Not downloaded")
        : m.id === "whisper-base"
          ? tr("Built in")
          : tr("Downloaded");
/**
 * All speech models with what they can do. Only a ready one can be chosen.
 * used: the id of the one in use, or null while a service hears instead.
 */
function speechTable(models, choose, used = hearsWith(models)?.id) {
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
    used,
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

const onThisComputer = () =>
  info.platform === "darwin" ? tr("On this Mac") : tr("On this computer");

async function voicePage() {
  const { size, language, whenOpened, micSharedWith } = info.settings;
  const [models, services] = await Promise.all([
    ask("speech"),
    ask("speechServices"),
  ]);
  const usable = hearsWith(models);
  follow(models);
  const { speech } = info.settings.models ?? {};
  const hears =
    speech &&
    (services.find((s) => s.id === speech.connection)?.name ??
      speech.connection);
  const set = (key) => (value) => ask("set", key, value);
  const places = services.filter((s) => s.ready);
  // Whose models are shown. Looking changes nothing, and lasts until another page opens.
  const place = "place" in current ? current.place : speech?.connection;
  const looked = places.find((s) => s.id === place);
  const look = async (id) => {
    current.place = id;
    await redraw();
  };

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

  const local = () => [
    group(
      onThisComputer(),
      tr(
        "Free, works without internet, and the sound never leaves this computer.",
      ),
      models.length
        ? speechTable(
            models,
            async (id) => {
              await set("speechModel")(id);
              if (speech) await saveSpeech(null);
              else await redraw();
            },
            speech ? null : usable?.id,
          )
        : h("p.empty", null, tr("No speech model here. You can still type.")),
      usable && h(".after", null, ...speechButtons(models)),
    ),
    memoryGroup(size, set("size")),
  ];

  return {
    title: tr("Voice"),
    lead: hears
      ? tr("What you say goes to {name} as sound.", { name: hears })
      : tr("What you say is turned into text on this computer."),
    nodes: [
      inUse({ speech, hears, services, usable }),
      group(
        tr("Choose a speech model"),
        tr("First where it runs, then the model. The green dot is in use now."),
        h(
          ".cell",
          null,
          placeTabs(places, speech?.connection, looked?.id, look),
        ),
      ),
      ...(looked ? [serviceGroup(looked, speech, Boolean(usable))] : local()),
      moreServices(services, look, Boolean(usable)),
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
        tr("Calls"),
        tr("When another app uses the microphone, Isaac stops listening."),
        field(tr("Keep listening beside these apps"), shared),
      ),
    ],
  };
}
