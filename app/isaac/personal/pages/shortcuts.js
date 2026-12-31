// Keys for Isaac. A shortcut is saved only after its keys really arrived,
// because another app may take them without telling anyone.
const actions = () => [
  [
    "open",
    tr("Open Isaac"),
    tr("Or close it. F6 then goes to an open question."),
  ],
  ["talk", tr("Hold to talk"), tr("Listens as long as you hold the key.")],
  ["mic", tr("Microphone on or off"), null],
  ["new_task", tr("New task"), tr("What you say next waits in line.")],
  ["pause", tr("Pause or go on"), tr("Esc also pauses while Isaac works.")],
  ["stop", tr("Stop everything"), null],
];
const symbols = {
  darwin: { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘" },
  other: { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super" },
};
const special = {
  rightOption: tr("right ⌥"),
  "rightOption twice": tr("right ⌥ twice"),
};
/** "ctrl+alt+i" as the user knows it from their keyboard. */
function keyNames(keys) {
  if (special[keys]) return [special[keys]];
  const mouse = /^mouse(\d+)( twice)?$/.exec(keys);
  if (mouse)
    return [
      tr(mouse[2] ? "Mouse button {n} twice" : "Mouse button {n}", {
        n: mouse[1],
      }),
    ];
  const names = symbols[info.platform] ?? symbols.other;
  return keys
    .split("+")
    .map(
      (k) =>
        names[k] ??
        (k.length > 1 ? k[0].toUpperCase() + k.slice(1) : k.toUpperCase()),
    );
}
const keyText = (keys) =>
  keyNames(keys).join(info.platform === "darwin" ? "" : "+");

const modifiers = [
  "Control",
  "Alt",
  "Shift",
  "Meta",
  "AltGraph",
  "Fn",
  "CapsLock",
];
/** A key press as the Mac library writes it, or null while only modifiers are down. */
function keysOf(event) {
  if (modifiers.includes(event.key)) return null;
  // The key itself and not what it types: ⌥I would be “ˆ”.
  const key = /^(?:Key|Digit)(.)$/.exec(event.code)?.[1] ?? event.code;
  return [
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.shiftKey && "shift",
    event.metaKey && "cmd",
    key.toLowerCase().replace(/^arrow/, ""),
  ]
    .filter(Boolean)
    .join("+");
}
const refusals = {
  used: () => tr("You already use these keys for something else in Isaac."),
  reserved: () => tr("Esc always pauses Isaac. Choose other keys."),
  taken: () => tr("Another app or your system uses these keys. Choose others."),
  unsuitable: () => tr("These keys can’t be used for this. Choose others."),
  not_received: () =>
    tr(
      "Isaac didn’t get these keys. Another app probably takes them. Choose others.",
    ),
  no_permission: () =>
    tr(
      "Your Mac allows this key only with the Accessibility permission. You find it under Privacy.",
    ),
  unsaved: () => tr("These keys work, but they couldn’t be saved. Try again."),
};

/** Asks for keys, then for the same ones again to see that they arrive. */
function recordKeys(title, action, playbookId) {
  return dialog(tr("Keys for “{title}”", { title }), (close) => {
    const status = h("p.tip", { role: "status" });
    const shown = h(".caps.rec", {
      tabindex: "0",
      autofocus: true,
      "aria-label": tr("Press the keys"),
    });
    let isTrying = false;
    const wait = (text, kind) => {
      status.className = "tip" + (kind ? " " + kind : "");
      status.textContent = text;
    };
    const show = (keys) =>
      shown.replaceChildren(...keyNames(keys).map((k) => h("b", null, k)));
    async function attempt(keys) {
      isTrying = true;
      show(keys);
      wait(
        tr("Now press {keys} once more, to see that Isaac gets it.", {
          keys: keyText(keys),
        }),
      );
      try {
        const got = await ask("record", action, keys, playbookId);
        if (got.received) return close(keys);
        wait((refusals[got.reason] ?? refusals.not_received)(), "warn");
      } catch (error) {
        wait(error.message, "warn");
      } finally {
        isTrying = false;
      }
    }
    shown.onkeydown = (event) => {
      if (event.key === "Tab" || event.key === "Escape") return;
      event.preventDefault();
      if (isTrying || event.repeat) return;
      const keys = keysOf(event);
      if (!keys) return;
      // A letter alone would no longer type anywhere.
      if (/^(?:shift\+)?(?:[a-z0-9]|space|enter|backspace)$/.test(keys))
        return wait(
          tr(
            "Add ⌃, ⌥ or ⌘ to it, so that you can still type this letter.",
          ).replace(
            /⌃, ⌥ or ⌘/,
            info.platform === "darwin" ? "⌃, ⌥ or ⌘" : "Ctrl or Alt",
          ),
          "warn",
        );
      attempt(keys);
    };
    wait(tr("Press the keys you want."));
    return [
      shown,
      status,
      info.platform === "darwin" &&
        h(
          "div",
          null,
          h(
            "p.lab",
            null,
            tr("Or take a key that is hard to press by accident:"),
          ),
          h(
            ".chips",
            null,
            ...(action === "talk"
              ? ["rightOption", "mouse4"]
              : ["rightOption twice", "mouse4"]
            ).map((keys) =>
              h(
                "button",
                { onclick: () => !isTrying && attempt(keys) },
                keyText(keys),
              ),
            ),
          ),
        ),
      h(
        ".ends",
        null,
        btn("sec", tr("Cancel"), () => close()),
      ),
    ].filter(Boolean);
  });
}

/** The switch that lets the computer start Isaac, with what the system says about it. */
function loginGroup({ available, enabled, waits, error }) {
  if (!available) return;
  if (waits)
    // Back from System Settings: the page shows what changed there.
    addEventListener("focus", () => current.name === "shortcuts" && redraw(), {
      once: true,
    });
  return group(
    tr("Start"),
    null,
    toggles(
      tr("Open Isaac when you log in"),
      tr("Without a window. Your shortcuts work only while Isaac runs."),
      enabled || waits,
      async (on) => {
        await ask("startAtLogin", on);
        await redraw();
      },
      { id: "login" },
    ),
    waits &&
      line(
        tr("Your Mac doesn’t open Isaac yet"),
        tr(
          "Allow Isaac in System Settings, under General, Login Items. It may be switched off there.",
        ),
        btn("sec.sm", tr("Open System Settings"), () => ask("openLoginItems")),
      ),
    error && h("p.tip.warn", null, error),
  );
}

async function shortcutsPage() {
  const [all, { list }, login] = await Promise.all([
    ask("shortcuts"),
    ask("playbooks"),
    ask("login"),
  ]);
  const row = (action, title, detail, playbookId) => {
    const mine = all.filter(
      (s) => s.action === action && s.playbookId === playbookId,
    );
    return line(
      title,
      detail,
      ...mine.map(({ keys }) =>
        h(
          "span.keys",
          null,
          h("kbd", null, keyText(keys)),
          round(
            "",
            tr("Remove {keys} from “{title}”", { keys: keyText(keys), title }),
            "close",
            async () => {
              await ask("removeShortcut", keys);
              await redraw();
            },
          ),
        ),
      ),
      btn(
        "sec.sm",
        tr("Add"),
        async () => {
          const keys = await recordKeys(title, action, playbookId);
          if (!keys) return;
          await redraw();
          notice(tr("{keys} works.", { keys: keyText(keys) }), "ok");
        },
        {
          id: ["add", action, playbookId].filter(Boolean).join("-"),
          disabled: !info.has.ear,
          "aria-label": tr("Add keys for “{title}”", { title }),
        },
      ),
    );
  };
  const books = list.filter((b) => b.id !== "general");
  return {
    title: tr("Shortcuts"),
    lead: tr("Keys that work in every app."),
    nodes: [
      group(tr("Isaac"), null, ...actions().map((a) => row(...a))),
      group(
        tr("Run a playbook"),
        null,
        ...(books.length
          ? books.map((b) => row("playbook", b.name, null, b.id))
          : [h("p.empty", null, tr("You have no playbooks yet."))]),
      ),
      loginGroup(login),
    ],
  };
}
