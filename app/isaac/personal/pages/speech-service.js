// Where speech becomes text: on this computer, or at a provider (MIC-4). A provider
// gets nothing before the user chooses one of its models or presses Test then.
// Most cost for each hour of speech. Some that write along cost while they are connected.
const hourly = (model) =>
  model?.usdPerHour === 0
    ? tr("free")
    : model?.usdPerHour
      ? tr(
          model.isByTime
            ? "{price} an hour while connected, silence too"
            : "{price} an hour of speech",
          { price: money(model.usdPerHour) },
        )
      : tr("price unknown");

async function saveSpeech(next) {
  // Another page may have changed the other roles since this one was drawn.
  const { settings } = await ask("start");
  await ask("set", "models", withRole(settings.models, "speech", next));
  await redraw();
}

/**
 * The one model that is in use, with a test. speech: { connection, model } of a
 * service called hears, or nothing. usable: the model on this computer.
 */
function inUse({ speech, hears, services, usable }) {
  if (!speech && !usable)
    return group(
      tr("In use now"),
      null,
      line(tr("No speech model"), tr("You can still type.")),
    );
  const known = services
    .find((s) => s.id === speech?.connection)
    ?.models.find((m) => m.id === speech.model);
  const test = async () => {
    if (speech) {
      const { seconds } = await ask("testService", speech);
      return tr("Works. It answered in {n} seconds.", { n: seconds });
    }
    const { seconds, verdict } = await ask("testSpeech", usable.id);
    return tr("{verdict}: {n} seconds for a short sentence.", {
      verdict,
      n: seconds,
    });
  };
  return group(
    tr("In use now"),
    null,
    line(
      h(
        "span.used",
        null,
        speech
          ? `${known?.name ?? speech.model} · ${hears}`
          : `${usable.name} · ${onThisComputer()}`,
      ),
      speech ? hourly(known) : tr("Free. Your voice stays here."),
      badge(tr("Active"), "ok"),
      speech?.live && badge(tr("Live"), "ok"),
      does("sec.sm", tr("Test"), async () => notice(await test(), "ok"), {
        id: "test-speech",
        working: tr("Testing…"),
      }),
    ),
    speech &&
      usable &&
      h(
        "p.note",
        null,
        tr(
          "{model} on this computer still listens for “Stop” and “Pause”, and takes over when {name} can’t be reached.",
          { model: usable.name, name: hears },
        ),
      ),
    speech?.live &&
      h(
        "p.note",
        null,
        tr(
          "It writes along while you speak. If the live connection isn’t there, {name} reads the finished sentence with MAI-Transcribe 2.5.",
          { name: hears },
        ),
      ),
  );
}

/** On this computer, and each connected service. active and looked: ids, or nothing for this computer. */
const placeTabs = (places, active, looked, look) =>
  segments(
    tr("Where the speech model runs"),
    [{ id: undefined, name: onThisComputer() }, ...places].map(
      ({ id, name }) => [
        id,
        id === active
          ? h(
              "span.badge.ok",
              null,
              name,
              h("span.sr", null, tr("(in use now)")),
            )
          : name,
      ],
    ),
    looked,
    look,
  );

const needsLocal = () =>
  tr(
    "First load a speech model on this computer. It hears “Stop” without internet.",
  );
/** The models of a connected service. A click on one uses it from then on. */
function serviceGroup({ id, name }, speech, hasLocal) {
  if (!hasLocal && !speech)
    return group(name, null, h("p.empty", null, needsLocal()));
  const used = speech?.connection === id ? speech.model : undefined;
  const { find, list, load } = modelFinder({
    // Kept until another page opens, so that the page doesn't jump at every click.
    async get() {
      current.lists ??= {};
      return (current.lists[id] ??= await ask("speechList", id));
    },
    detail: (m) =>
      [
        m.live && tr("Live: writes along while you speak"),
        m.usdPerHour != null && hourly(m),
        m.name !== m.id && m.id,
      ]
        .filter(Boolean)
        .join(" · "),
    mayType: () => true,
    onPick(model) {
      if (!model || model === used) return;
      const live = current.lists[id]?.find((m) => m.id === model)?.live;
      saveSpeech({ connection: id, model, ...(live && { live }) });
    },
  });
  // The search draws this page out of sight, and must not ask a service for that.
  setTimeout(() => list.isConnected && load(used));
  return group(
    name,
    tr(
      "Click a model to use it. From then on {name} gets what you and others near you say while the microphone is on. You pay it directly.",
      { name },
    ),
    h(".cell", null, find),
    list,
  );
}

/** The services that aren’t connected yet. look(id) shows the models of a new one. */
const moreServices = (services, look, hasLocal) =>
  group(
    tr("Add a cloud service"),
    hasLocal
      ? tr("Connecting costs nothing and doesn’t change what is in use.")
      : needsLocal(),
    ...[
      ...services.filter((s) => !s.ready),
      {
        id: "server",
        name: tr("OpenAI-compatible"),
        about: tr("Any other service or your own server."),
      },
    ].map(({ id, name, about = tr("With an API key.") }) =>
      opens(
        name,
        about,
        () =>
          connectDialog({ id, name, onlySpeech: true }, (made) =>
            look(made.id),
          ),
        { id: "speech-" + id, disabled: !hasLocal },
      ),
    ),
  );
