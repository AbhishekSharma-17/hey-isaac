// Connecting an AI service: first the provider, then what this one needs. The
// setup, Settings and the speech services use the same forms.
const providers = () => [
  {
    id: "openrouter",
    name: "OpenRouter",
    about: tr("One API key for the models of many companies."),
  },
  { id: "openai", name: "OpenAI", about: tr("GPT models, with an API key.") },
  {
    id: "chatgpt",
    name: tr("ChatGPT plan"),
    about: tr("Sign in with ChatGPT. No API key needed."),
  },
  {
    id: "anthropic",
    name: "Anthropic",
    about: tr("Claude models, with an API key."),
  },
  {
    id: "google",
    name: "Google",
    about: tr("Gemini models, with an API key."),
  },
  {
    id: "server",
    name: tr("OpenAI-compatible"),
    about: tr(
      "Any other service or your own server: name, base URL, API key and model.",
    ),
  },
];

const unchecked = (line) =>
  tr("Saved, but not checked yet. {why}", { why: line.message });

/** A row for each provider that isn't connected yet. done(line) as below. */
const providerRows = (lines, done) =>
  providers()
    .filter(({ id }) => !lines.some((c) => c.id === id && c.ready))
    .map(({ id, name, about }) =>
      opens(name, about, () => connectDialog({ id, name }, done), {
        id: "add-" + id,
      }),
    );

/**
 * A new provider, or one from before with a new key, name or base URL.
 * line.onlySpeech: the page Voice asks for its model itself.
 * done(line): it works, or it was saved and couldn't be checked yet.
 */
function connectDialog(line, done) {
  if (line.id === "chatgpt") return planDialog(done);
  return line.id === "server" || line.address
    ? serverDialog(line, done)
    : keyDialog(line, done);
}

const planDialog = (done) =>
  dialog(tr("Connect your ChatGPT plan"), (close) => [
    h(
      "p",
      null,
      tr(
        "You sign in at OpenAI, in your browser. Isaac never sees your password. It uses your plan’s limits, not money per request.",
      ),
    ),
    h(
      ".ends",
      null,
      btn("sec", tr("Cancel"), () => close()),
      does(
        "pri",
        tr("Continue with ChatGPT"),
        async () => {
          await ask("signIn");
          close();
          await done({ id: "chatgpt" });
        },
        { working: tr("Finish in your browser…"), id: "chatgpt" },
      ),
    ),
  ]);

/**
 * What stands below the fields: the result, and the buttons. send(anyway) -> the
 * connection as desk.js tells it. after(line): once the dialog is closed.
 */
function sending({ close, label, send, after }) {
  const status = h("p.tip", { role: "status" });
  const say = (text, kind) => {
    status.className = "tip" + (kind ? " " + kind : "");
    status.textContent = text;
  };
  /** Not closable meanwhile: it could be saved although the user cancelled. */
  function check(isUnderWay) {
    cancel.disabled = isUnderWay;
    status.closest("dialog").closedBy = isUnderWay ? "none" : "closerequest";
  }
  async function go(isAnyway) {
    anyway.hidden = true;
    say(tr("Checking. This costs nothing."));
    check(true);
    let line;
    try {
      line = await send(isAnyway);
    } catch (error) {
      return say(error.message, "warn");
    } finally {
      check(false);
    }
    if (line.kept) {
      anyway.hidden = false;
      return say(
        tr("{why} What you had before stays.", { why: line.message }),
        "warn",
      );
    }
    close();
    try {
      await after(line);
    } catch (error) {
      return notice(error.message, "warn");
    }
    if (line.works)
      notice(tr("{name} is connected.", { name: line.name }), "ok");
    else notice(unchecked(line), "warn");
  }
  const cancel = btn("sec", tr("Cancel"), () => close());
  const anyway = btn("sec", tr("Save it anyway"), () => go(true), {
    hidden: true,
  });
  const connect = does("pri", label, () => go(), { working: tr("Checking…") });
  connect.type = "submit"; // Enter presses it
  return [status, h(".ends", null, anyway, h("i"), cancel, connect)];
}
function formOf(...nodes) {
  const form = h("form", null, ...nodes);
  form.onsubmit = (event) => event.preventDefault();
  return form;
}

/** A field for the key of one of the known services, and where to get one. */
const keyField = ({ id, name, ready }) => {
  const key = input({ id: "key", type: "password" });
  return {
    node: field(
      ready ? tr("New API key") : tr("API key"),
      key,
      tr("It is encrypted and stays on this computer."),
    ),
    help: h(
      "p.note.links",
      null,
      tr("No key yet?"),
      " ",
      h(
        "button.link",
        { type: "button", onclick: () => ask("openKeyPage", id) },
        tr("Get one from {name}", { name }),
      ),
    ),
    read() {
      if (key.value.trim()) return key.value.trim();
      key.focus();
      throw Error(tr("Paste a key first."));
    },
  };
};

const keyDialog = (line, done) =>
  dialog(
    tr(line.ready ? "Edit {name}" : "Connect {name}", { name: line.name }),
    (close) => {
      const key = keyField(line);
      return [
        formOf(
          h(".form", null, key.node),
          key.help,
          ...sending({
            close,
            label: line.ready ? tr("Save") : tr("Connect"),
            send: async (isAnyway) =>
              ask("connectKey", key.read(), line.id, isAnyway),
            after: done,
          }),
        ),
      ];
    },
  );

/** Name, base URL and key of any service that speaks OpenAI's format. */
function serverFields(old = {}) {
  const name = input({
    id: "server-name",
    value: old.name,
    placeholder: tr("My server"),
  });
  const address = input({
    id: "server-address",
    value: old.address,
    placeholder: "https://api.example.com/v1",
    inputmode: "url",
  });
  const key = input({ id: "server-key", type: "password" });
  return {
    nodes: [
      field(tr("Name"), name),
      field(
        tr("Base URL"),
        address,
        tr(
          "It often ends with /v1. LM Studio, for example, uses http://127.0.0.1:1234/v1.",
        ),
      ),
      field(
        tr("API key"),
        key,
        old.address
          ? tr(
              "Leave it empty to keep the one you have. A new URL needs it again.",
            )
          : tr("Leave it empty if the service needs none."),
      ),
    ],
    read: () => ({
      ...(old.address && { id: old.id }),
      name: name.value.trim() || tr("My server"),
      address: address.value.trim(),
      key: key.value.trim(),
    }),
  };
}

const serverDialog = (line, done) =>
  dialog(
    line.address
      ? tr("Edit {name}", { name: line.name })
      : tr("Connect an OpenAI-compatible service"),
    (close) => {
      const fields = serverFields(line.address ? line : {});
      return [
        formOf(
          h(".form", null, ...fields.nodes),
          ...sending({
            close,
            label: line.address ? tr("Save") : tr("Connect"),
            send: async (isAnyway) =>
              ask("connectServer", { ...fields.read(), anyway: isAnyway }),
            async after(made) {
              try {
                if (!line.address && !line.onlySpeech) await serverModel(made);
              } finally {
                await done(made);
              }
            },
          }),
        ),
      ];
    },
  );

/** Automatic knows no models of a server, so without this it would do nothing. */
async function serverModel(line) {
  const found = line.works ? await ask("models", line.id) : [];
  const model = await dialog(
    tr("Which model of {name}?", { name: line.name }),
    (close) => {
      let picked = found[0]?.id;
      const use = btn("pri", tr("Use this model"), () => close(picked), {
        disabled: !picked,
      });
      const typed = input({ id: "server-model" });
      typed.oninput = () => {
        picked = typed.value.trim();
        use.disabled = !picked;
      };
      return [
        h(
          "p",
          null,
          tr(
            "Isaac then thinks with it. Under “Which AI does what” you can change that for each job.",
          ),
        ),
        found.length
          ? h(
              ".models.box",
              null,
              choices(
                tr("Models"),
                found.map((m) => ({ value: m.id, title: m.name })),
                picked,
                (id) => {
                  picked = id;
                },
              ),
            )
          : h(
              ".form",
              null,
              field(
                tr("Model"),
                typed,
                tr("Its name exactly as the service writes it."),
              ),
            ),
        h(
          ".ends",
          null,
          btn("sec", tr("Choose later"), () => close()),
          use,
        ),
      ];
    },
  );
  if (!model) return;
  const { settings } = await ask("start");
  const choice = { connection: line.id, model, thinking: "normal" };
  await ask(
    "set",
    "models",
    withRole(withRole(settings.models, "fast", choice), "deep", choice),
  );
}
