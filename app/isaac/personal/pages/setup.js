// The first start, in as few questions as possible: an AI, how to listen, the
// Mac's permissions or what is missing on Linux. Everything else is chosen well by itself or in Settings.
let info;
let at = 0;
let isTyping = false; // “I'd rather type”: then the microphone isn't asked for
let size; // chosen on the second page, saved when it is left
const smallGb = 8;

const steps = {
  connect: connectStep,
  hear: hearStep,
  access: accessStep,
  lacks: lacksStep,
  ready: readyStep,
};
const wanted = () =>
  Object.keys(steps).filter(
    (s) =>
      (s !== "access" || info.platform === "darwin") &&
      (s !== "lacks" || info.platform === "linux"),
  );

async function show({ focus = true } = {}) {
  info = await ask("start");
  setFrame(info.platform);
  const all = wanted();
  const { title, lead, nodes, next, skip } = await steps[all[at]]();
  const forward = async () => {
    await next?.act?.();
    if (at === all.length - 1) return ask("finish");
    at += 1;
    await show();
  };
  $("step").textContent = tr("Step {n} of {all}", {
    n: at + 1,
    all: all.length,
  });
  $("title").textContent = title;
  $("lead").textContent = lead;
  $("content").replaceChildren(...nodes.filter(Boolean));
  $("foot").replaceChildren(
    ...[
      at > 0 &&
        btn("sec", tr("Back"), () => {
          at -= 1;
          show();
        }),
      h("i"),
      skip && btn("sec", skip, forward),
      does("pri", next?.text ?? tr("Continue"), forward, {
        id: "next",
        disabled: next?.disabled,
      }),
    ].filter(Boolean),
  );
  notice("");
  $("main").scrollTop = 0;
  if (focus) $("title").focus();
}

async function connectStep() {
  const lines = await ask("connections");
  const ready = lines.filter((c) => c.ready && !c.speechOnly);
  const again = async () => {
    await show();
    $("next").focus();
  };
  return {
    title: tr("Connect an AI"),
    lead: tr(
      "Choose who runs the AI that Isaac thinks with. One is enough. You can connect several and give each its own job.",
    ),
    nodes: [
      ready.length > 0 &&
        group(
          null,
          null,
          ...ready.map((c) => row(c.name, null, badge(tr("Connected"), "ok"))),
        ),
      ready.length > 0 &&
        (await roleGroup(lines, () => show({ focus: false }))),
      group(
        ready.length > 0 && tr("Add another"),
        null,
        ...providerRows(lines, again),
      ),
    ],
    next: { disabled: !ready.length },
    skip: !ready.length && tr("Later"),
  };
}

async function hearStep() {
  const models = await ask("speech");
  const best = info.memoryGb <= smallGb ? "light" : "standard";
  size ??= info.settings.isSetUp ? info.settings.size : best;
  const list = sizes().map((s) => ({
    ...s,
    badge: s.value === best && tr("Suggested"),
  }));
  return {
    title: tr("How Isaac hears you"),
    lead: tr("Both can be changed later in Settings."),
    nodes: [
      group(
        null,
        null,
        choices(tr("How much Isaac uses"), list, size, async (v) => {
          size = v;
        }),
      ),
      group(
        tr("Speech model"),
        null,
        models.length
          ? speechTable(models, (id) => ask("set", "speechModel", id))
          : h("p.empty", null, tr("No speech model here. You can still type.")),
      ),
      group(
        null,
        null,
        toggles(
          tr("I’d rather type"),
          tr("Isaac doesn’t ask for the microphone then."),
          isTyping,
          (on) => {
            isTyping = on;
          },
        ),
      ),
    ],
    next: {
      async act() {
        await ask("set", "size", size);
        await ask("set", "whenOpened", isTyping ? "type" : "listen");
      },
    },
  };
}

async function accessStep() {
  const list = (await ask("access")).filter((a) => a.id !== "mic" || !isTyping);
  const missing = list.filter((a) => !a.on);
  return {
    title: tr("What your Mac asks"),
    lead: tr(
      "Your Mac protects your screen and your keys. Read why Isaac needs each one, then allow it.",
    ),
    nodes: [
      group(null, null, ...accessRows(list, () => show({ focus: false }))),
      missing.length > 0 &&
        tip(
          tr(
            "In System Settings, switch on Isaac in the list that opens. Without it Isaac asks again when it is needed.",
          ),
        ),
    ],
    skip: missing.length > 0 && tr("Later"),
    next: { disabled: missing.length > 0 },
  };
}

async function lacksStep() {
  const list = await ask("lacks");
  return {
    title: tr("What is different on Linux"),
    lead: tr("Isaac works as on a Mac, except for this."),
    nodes: [group(null, null, ...list.map((l) => line(l.title, l.text)))],
  };
}

async function readyStep() {
  const [companies, keys] = await Promise.all([
    ask("companies"),
    ask("shortcuts"),
  ]);
  const open = keys.find((s) => s.action === "open");
  const { commands, passwords } = info.settings;
  const set = (key) => (value) => ask("set", key, value);
  return {
    title: tr("Isaac is ready"),
    lead: isTyping
      ? tr("Press these keys in any app and type what you want.")
      : tr("Press these keys in any app and say what you want."),
    nodes: [
      open && caps(keyNames(open.keys)),
      h(
        "p.try",
        null,
        tr("Try “Find the invoice I downloaded yesterday”. Esc always pauses."),
      ),
      group(
        tr("Extras, off until you want them"),
        null,
        toggles(
          tr("Let Isaac use commands"),
          tr(
            "For jobs that are quicker without the mouse. It asks before it changes anything.",
          ),
          commands,
          set("commands"),
          { disabled: !info.has.commands },
        ),
        info.has.passwords &&
          toggles(
            tr("Let Isaac fill in logins"),
            tr(
              "It asks you every time. You save your logins in Settings, under Passwords.",
            ),
            passwords,
            set("passwords"),
          ),
      ),
      companies.length > 0 &&
        safe(
          tr(
            "What you ask and pictures of your screen go to {names}, and to nobody else.",
            {
              names: companies.map((c) => c.company).join(", "),
            },
          ),
        ),
    ],
    next: { text: tr("Start"), act: () => ask("set", "isSetUp", true) },
  };
}

// Back from System Settings or the browser: the page shows what changed there.
addEventListener("focus", () => {
  if (
    info &&
    wanted()[at] === "access" &&
    !document.querySelector("[aria-busy]")
  )
    show({ focus: false });
});
show({ focus: false }).then(() => document.body.classList.add("ready"));
