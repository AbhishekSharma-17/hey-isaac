// A speech service of a provider instead of the model on this computer (MIC-4).
// Nothing is sent before the user presses Test or “Use this service”.
const hourly = (model) =>
  model?.usdPerHour === 0
    ? tr("free")
    : model?.usdPerHour
      ? tr("{price} an hour", { price: money(model.usdPerHour) })
      : tr("price unknown");

async function saveSpeech(next) {
  // Another page may have changed the other roles since this one was drawn.
  const { settings } = await ask("start");
  await ask("set", "models", withRole(settings.models, "speech", next));
  await redraw();
}

/** chosen: { connection, model } or nothing. all: the services, see desk.js. */
async function changeService(chosen, all) {
  const next = await pickService(chosen, all);
  if (next) await saveSpeech(next);
}

/** Where speech becomes text: on this computer, or at a provider. */
const speechPlace = (chosen, all, hasLocal) =>
  group(
    tr("Speech to text"),
    null,
    choices(
      tr("Speech to text"),
      [
        {
          value: "local",
          title: tr("Local model"),
          detail: tr(
            "Works on this computer, also without internet. Free, and your voice stays here.",
          ),
        },
        {
          value: "cloud",
          title: tr("Cloud provider"),
          detail: tr(
            "ElevenLabs, OpenAI, OpenRouter or any OpenAI-compatible service. Your voice is sent there, and most of them cost money.",
          ),
          // It needs the local model, which hears “Stop” without a network.
          disabled: !hasLocal && !chosen,
        },
      ],
      chosen ? "cloud" : "local",
      async (place) => {
        if (place === "local") return saveSpeech(null);
        await changeService(chosen, all);
        await redraw(); // after Cancel it is still the local one
      },
    ),
  );

function serviceGroup(chosen, all) {
  const service = all.find((s) => s.id === chosen.connection);
  const model = service?.models.find((m) => m.id === chosen.model);
  const note = [
    tr(
      "While the microphone is on, {name} gets what you and others near you say.",
      {
        name: service?.name ?? "",
      },
    ),
    tr("“Stop” and “Pause” are understood on this computer."),
  ];
  return group(
    tr("Cloud provider"),
    note.join(" "),
    line(
      service?.name ?? chosen.connection,
      `${model?.name ?? chosen.model} · ${hourly(model)}`,
      btn("sec.sm", tr("Change…"), () => changeService(chosen, all), {
        id: "speech-change",
      }),
    ),
  );
}

/** -> { connection, model }, or undefined after Cancel. */
function pickService(chosen, all) {
  return dialog(tr("Cloud provider for speech"), (close) => {
    let picked;
    const option = ({ id, name }) => h("option", { value: id }, name);
    const service = h(
      "select.pick",
      { id: "speech-service" },
      ...all.map(option),
      option({ id: "server", name: tr("OpenAI-compatible…") }),
    );
    service.value = chosen?.connection ?? "elevenlabs";
    const now = () => all.find((s) => s.id === service.value);
    const body = h("div");
    const status = h("p.tip", { role: "status" });
    const say = (text = "", kind) => {
      status.className = "tip" + (kind ? " " + kind : "");
      status.textContent = text;
    };
    const use = btn("pri", tr("Use this model"), () => close(picked));
    const test = does(
      "sec",
      tr("Test"),
      async () => {
        const mine = picked;
        say(tr("Sending one second of sound…"));
        try {
          const { seconds } = await ask("testService", mine);
          if (mine === picked)
            say(tr("Works. It answered in {n} seconds.", { n: seconds }), "ok");
        } catch (error) {
          if (mine === picked) say(error.message, "warn");
        }
        pick(picked?.model);
      },
      { working: tr("Testing…") },
    );
    function pick(model) {
      if (model !== picked?.model) {
        picked = model ? { connection: service.value, model } : undefined;
        say();
      }
      use.disabled = test.disabled = !picked;
    }

    /** The fields of a provider that isn't connected yet. connect() -> its line. */
    function connectBox(nodes, label, connect) {
      const mine = service.value;
      const send = does(
        "sec",
        label,
        async () => {
          say(tr("Checking. This costs nothing."));
          try {
            const made = await connect();
            if (service.value !== mine && made.id !== service.value) return;
            draw();
            if (made.works === false) say(unchecked(made), "warn");
          } catch (error) {
            say(error.message, "warn");
          }
        },
        { working: tr("Checking…") },
      );
      send.type = "submit";
      return formOf(...nodes, h(".after", null, send));
    }
    function keyBox(one) {
      const key = keyField(one);
      return connectBox(
        [h(".form", null, key.node), key.help],
        tr("Connect"),
        async () => {
          const made = await ask("connectKey", key.read(), one.id);
          all = all.map((s) => (s.id === one.id ? { ...s, ready: true } : s));
          return made;
        },
      );
    }
    /** Any service in OpenAI's format, with its model, in one go. */
    function serverBox() {
      const fields = serverFields();
      return connectBox(
        [h(".form", null, ...fields.nodes)],
        tr("Connect"),
        async () => {
          const made = await ask("connectServer", fields.read());
          const { id, name } = made;
          all = [...all, { id, name, ready: true, models: [] }];
          service.lastChild.before(option(made));
          service.value = id;
          return made;
        },
      );
    }
    function modelBox({ id, models }) {
      const mine = chosen?.connection === id ? chosen.model : models[0]?.id;
      const { find, list, load } = modelFinder({
        get: () => ask("speechList", id),
        detail: (m) =>
          [m.name !== m.id && m.id, m.usdPerHour != null && hourly(m)]
            .filter(Boolean)
            .join(" · "),
        mayType: () => true,
        onPick: (model) => service.value === id && pick(model),
      });
      load(mine);
      return h("div", null, h(".pickers", null, find), list);
    }
    function draw() {
      pick();
      say();
      const one = now();
      const box = !one ? serverBox : one.ready ? modelBox : keyBox;
      body.replaceChildren(box(one));
    }
    service.onchange = draw;
    draw();
    return [
      h(
        "p",
        null,
        tr(
          "While the microphone is on, this provider gets what you and others near you say, as sound. You pay it directly.",
        ),
      ),
      h(
        ".form",
        null,
        h(
          ".fieldset",
          null,
          h("label", { for: "speech-service" }, tr("Provider")),
          popup(service),
        ),
      ),
      body,
      status,
      h(
        ".ends",
        null,
        test,
        h("i"),
        btn("sec", tr("Cancel"), () => close()),
        use,
      ),
    ];
  });
}
