// Programs without windows, the Mac's own Shortcuts, and programs that ask Isaac.

/** What the test of an agent found: { text, kind }. */
async function testAgent({ id, name }) {
  const { ok, said } = await ask("testAgent", id);
  if (ok)
    return { text: tr("Works. {name} reaches Isaac.", { name }), kind: "ok" };
  const text = said
    ? tr("{name} didn’t reach Isaac. It says: {said}", { name, said })
    : tr("{name} started, but didn’t reach Isaac.", { name });
  return {
    text: `${text} ${tr("Disconnect it, connect it again, and test once more.")}`,
    kind: "warn",
  };
}

/** Shows the exact commands, and runs them only after the click (OUT-2). Then it tests. */
const connectAgent = (agent) =>
  dialog(tr("Connect {name}", { name: agent.name }), (close) => {
    const { id, name, state, points, connect } = agent;
    const status = h("p.tip", { role: "status" });
    const say = (text, kind) => {
      status.className = "tip" + (kind ? " " + kind : "");
      status.textContent = text;
    };
    const body = h("div");
    const act = async () => {
      const { ok, hasGuide, said } = await ask(
        "changeAgent",
        id,
        "connect",
        connect,
      );
      if (!ok)
        return say(
          said
            ? tr("{name} says: {said}", { name, said })
            : tr("{name} didn’t add it.", { name }),
          "warn",
        );
      const done = btn("pri", tr("Done"), () => close(), { disabled: true });
      const noGuide = tr("Its guide for Isaac couldn’t be saved.");
      body.replaceChildren(
        h("p", null, tr("{name} knows Isaac now.", { name })),
        ...(hasGuide ? [] : [h("p.note", null, noGuide)]),
        status,
        h("h3", null, tr("Try it")),
        h("p", null, tr("Open a new session of {name} and write:", { name })),
        h("p.command", null, examples()[0]),
        h(".ends", null, done),
      );
      say(tr("Testing the connection…"));
      try {
        const { text, kind } = await testAgent(agent);
        say(text, kind);
      } catch (error) {
        say(error.message, "warn");
      } finally {
        done.disabled = false;
        done.focus();
      }
    };
    body.append(
      ...[
        h(
          "p",
          null,
          connect.length > 1
            ? tr("Isaac runs these commands once:")
            : tr("Isaac runs this command once:"),
        ),
        ...connect.map((command) => h("p.command", null, command)),
        h(
          "p.note",
          null,
          tr(
            "It adds Isaac to the settings of {name}. Everything else there stays.",
            { name },
          ),
        ),
        id === "claude" &&
          h(
            "p.note",
            null,
            tr(
              "It also saves a short guide for Claude Code in {folder}, if there is none yet.",
              { folder: "~/.claude/skills/isaac" },
            ),
          ),
        state === "other" &&
          h(
            "p.tip.warn",
            null,
            tr(
              "{name} already has something called isaac that isn’t this app: {points}. It will be replaced.",
              { name, points: points || "?" },
            ),
          ),
        status,
        h(
          ".ends",
          null,
          btn("sec", tr("Cancel"), () => close(), { autofocus: true }),
          does("pri", state === "other" ? tr("Replace") : tr("Connect"), act, {
            working: tr("Connecting…"),
          }),
        ),
      ].filter(Boolean),
    );
    return [body];
  });

const disconnectAgent = ({ id, name, disconnect }) =>
  dialog(tr("Disconnect {name}?", { name }), (close) => {
    const status = h("p.tip", { role: "status" });
    const act = async () => {
      const { ok, said } = await ask(
        "changeAgent",
        id,
        "disconnect",
        disconnect,
      );
      if (ok) return close();
      status.className = "tip warn";
      status.textContent = said
        ? tr("{name} says: {said}", { name, said })
        : tr("{name} didn’t remove it.", { name });
    };
    return [
      h("p", null, tr("Isaac runs this command once:")),
      ...disconnect.map((command) => h("p.command", null, command)),
      h(
        "p.note",
        null,
        tr("{name} can’t ask Isaac any more then. You can connect it again.", {
          name,
        }),
      ),
      id === "claude" &&
        h(
          "p.note",
          null,
          tr(
            "It also deletes Isaac’s guide in {folder}, unless you changed it.",
            { folder: "~/.claude/skills/isaac" },
          ),
        ),
      status,
      h(
        ".ends",
        null,
        btn("sec", tr("Cancel"), () => close(), { autofocus: true }),
        does("pri", tr("Disconnect"), act, { working: tr("Disconnecting…") }),
      ),
    ].filter(Boolean);
  });

function agentRow(agent) {
  const { id, name, state, points } = agent;
  const stands = {
    missing: tr("Not found on this computer."),
    none: tr("Not connected yet."),
    connected: tr("It can ask Isaac for a step on your screen."),
    moved: tr("Connected to another copy of Isaac: {points}", { points }),
    other: tr("Has something else called isaac: {points}", {
      points: points || "?",
    }),
  };
  const opensDialog = (text, label, open) =>
    btn(
      "sec.sm",
      text,
      async () => {
        await open(agent);
        await redraw();
      },
      { "aria-label": label },
    );
  const node = line(
    name,
    stands[state],
    ...(state === "connected"
      ? [
          badge(tr("Connected"), "ok"),
          does(
            "sec.sm",
            tr("Test"),
            async () => {
              // Read out by a screen reader, and it stays in the row.
              const small = node.querySelector("small");
              small.setAttribute("role", "status");
              const { text, kind } = await testAgent(agent);
              small.className = kind;
              small.textContent = text;
            },
            {
              id: "test-" + id,
              working: tr("Testing…"),
              "aria-label": tr("Test {id}", { id: name }),
            },
          ),
          opensDialog(
            tr("Disconnect…"),
            tr("Disconnect {name}", { name }),
            disconnectAgent,
          ),
        ]
      : state !== "missing"
        ? [
            opensDialog(
              tr("Connect…"),
              tr("Connect {name}", { name }),
              connectAgent,
            ),
          ]
        : []),
  );
  return node;
}

const examples = () => [
  tr("Ask Isaac to open Calculator, work out 12 times 34 and tell me."),
  tr("Use Isaac to click through the app you just built, and say what breaks."),
];
/** The way for every agent that isn't in the list above. */
const anyAgent = (config) =>
  group(
    tr("Any other agent"),
    tr(
      "This works with every AI agent that can use MCP, the usual way to give an agent new abilities.",
    ),
    h(
      ".cell",
      null,
      h(
        "ol.howto",
        null,
        h("li", null, tr("Copy this text.")),
        h(
          "li",
          null,
          tr(
            "Paste it into the MCP settings of your agent. If it already has other entries there, add only the part “isaac”.",
          ),
        ),
        h("li", null, tr("Restart the agent, and ask it for something.")),
      ),
      h("pre.command", { tabindex: "0", "aria-label": tr("MCP text") }, config),
      h(
        ".after",
        null,
        does("sec", tr("Copy"), async () => {
          await ask("copyForAgents");
          notice(tr("Copied."), "ok");
        }),
      ),
    ),
    h(
      ".cell",
      null,
      h("p", null, tr("Then try, for example:")),
      ...examples().map((text) => h("p.note", null, `“${text}”`)),
    ),
  );

function otherPrograms({ state, agents = [], config, example }) {
  const isThere = state !== "none";
  const isOpen = state === "open";
  return [
    group(
      tr("Other programs"),
      isThere ? null : tr("This computer can’t do this yet."),
      toggles(
        tr("Let other programs ask Isaac"),
        tr(
          "Such as Claude Code or Codex, for a step on the screen. Isaac asks you first.",
        ),
        isThere && info.settings.outside,
        async (on) => {
          await ask("set", "outside", on);
          await redraw();
        },
        { id: "use-outside", disabled: !isThere },
      ),
      state === "broken" &&
        h(
          ".ln",
          null,
          words(
            tr("Isaac can’t hear other programs right now"),
            tr("Turn this off and on again."),
            true,
          ),
        ),
      isOpen &&
        line(tr("In Terminal and scripts"), h("span.path", null, example)),
    ),
    isOpen &&
      group(
        tr("Connect other AI agents"),
        tr(
          "Connect adds Isaac to the agent. Test starts the agent and checks that it reaches Isaac. That costs nothing.",
        ),
        ...agents.map(agentRow),
      ),
    isOpen && anyAgent(config),
  ];
}

async function commandsPage() {
  const { asks, browser, commands: isOn, macShortcuts } = info.settings;
  const [{ tools, allowed, shortcuts, always: steps }, outside] =
    await Promise.all([ask("commands"), ask("outside")]);
  const folders = allowed.filter((a) => a.kind === "folder");
  const always = allowed.filter((a) => a.kind !== "folder");
  const removable = ({ id, folder, kind }) =>
    line(
      h("span.path", null, folder),
      kind === "folder" ? null : tr("Always allowed: {kind}", { kind }),
      btn(
        "sec.sm",
        tr("Remove"),
        async () => {
          await ask("removeAllowed", id);
          await redraw();
        },
        { "aria-label": tr("Remove {folder}", { folder }) },
      ),
    );
  const kinds = {
    delete: tr("Deleting"),
    accept: tr("Agreeing to terms"),
    run: tr("Opening programs"),
    record: tr("Recording"),
    share: tr("Sharing"),
    download: tr("Downloading"),
    address: tr("Opening addresses"),
    send: tr("Sending"),
    move: tr("Moving and renaming"),
    unclear: tr("Steps Isaac can’t judge"),
  };
  const step = (one) => {
    const where = one.site ?? one.name;
    const what = kinds[one.kind];
    return line(
      h("span.path", null, where),
      what,
      btn(
        "sec.sm",
        tr("Remove"),
        async () => {
          await ask("askAgain", one);
          await redraw();
        },
        { "aria-label": tr("Remove {what} in {where}", { what, where }) },
      ),
    );
  };
  const signedIn = (t) =>
    t.signedIn === true
      ? badge(tr("Signed in"), "ok")
      : t.signedIn === false
        ? badge(tr("Not signed in"))
        : null;
  const tick = (name) =>
    toggles(name, null, macShortcuts.includes(name), async (on) => {
      const { settings } = await ask("start");
      const others = settings.macShortcuts.filter((n) => n !== name);
      await ask("set", "macShortcuts", on ? [...others, name] : others);
    });
  return {
    title: tr("Permissions"),
    lead: tr(
      "How much Isaac asks you, where it opens websites, and which commands it can use.",
    ),
    nodes: [
      group(
        tr("Ask me before"),
        tr("You can say or press Stop at any time."),
        choices(
          tr("Ask me before"),
          [
            {
              value: "never",
              title: tr("Almost nothing: hands-free"),
              detail: tr(
                "Isaac sends, moves, downloads and runs what you asked for by itself. It asks only before it pays, deletes, agrees to terms or needs a password, and your spoken yes is enough for deleting and terms.",
              ),
            },
            {
              value: "matters",
              title: tr("Only what matters"),
              detail: tr(
                "Before it sends, shares, records, pays, deletes, agrees to something or runs a command that changes something.",
              ),
            },
            {
              value: "all",
              title: tr("Whenever it isn’t sure"),
              detail: tr(
                "Also before unknown websites, downloads, moving files and buttons that don’t say what they do.",
              ),
            },
          ],
          asks,
          (value) => ask("set", "asks", value),
        ),
      ),
      steps.length > 0 &&
        group(
          tr("Always allowed"),
          tr(
            "Isaac doesn’t ask about these any more. Remove one, and it does.",
          ),
          ...steps.map(step),
        ),
      group(
        tr("Websites"),
        tr("Your words always go first, such as “look it up in Safari”."),
        choices(
          tr("Websites"),
          [
            {
              value: "ask",
              title: tr("Ask me"),
              detail: tr("Once in a conversation, the first time it matters."),
            },
            {
              value: "own",
              title: tr("My browser"),
              detail: tr(
                "On your screen, with the sites you are signed in to.",
              ),
            },
            {
              value: "isaac",
              title: tr("Isaac’s own browser"),
              detail: tr("In a window beside yours, so you can go on working."),
            },
            {
              value: "hidden",
              title: tr("Isaac’s own browser, hidden"),
              detail: tr("You only get the answer."),
            },
          ],
          browser,
          (value) => ask("set", "browser", value),
        ),
      ),
      group(
        null,
        null,
        toggles(
          tr("Let Isaac use commands"),
          tr(
            "Unless you chose hands-free, Isaac shows you every command that changes something, and runs it only after your yes.",
          ),
          isOn,
          async (on) => {
            await ask("set", "commands", on);
            await redraw();
          },
          { id: "use-commands", disabled: !info.has.commands },
        ),
        info.platform === "linux" &&
          h(
            "p.note",
            null,
            tr(
              "On Linux, a program that Isaac starts can see your screen like any other program.",
            ),
          ),
      ),
      isOn &&
        group(
          tr("Programs that Isaac can use"),
          tr(
            "Isaac found these on your computer. Where it says “Not signed in”, sign in once yourself in Terminal.",
          ),
          ...(tools.length
            ? tools.map((t) => row(t.name, t.version, signedIn(t)))
            : [
                h(
                  "p.empty",
                  null,
                  tr(
                    "None of the programs that Isaac knows, such as Git or GitHub.",
                  ),
                ),
              ]),
        ),
      isOn &&
        group(
          tr("Folders"),
          tr("Here Isaac may look without asking, whatever you chose above."),
          ...(folders.length
            ? folders.map(removable)
            : [h("p.empty", null, tr("No folder yet."))]),
          h(
            ".after",
            null,
            btn("sec", tr("Add a folder…"), async () => {
              await ask("allowFolder");
              await redraw();
            }),
          ),
        ),
      isOn &&
        always.length > 0 &&
        group(
          tr("Commands you always allow"),
          tr("What you allowed for good in a question."),
          ...always.map(removable),
        ),
      info.has.macShortcuts &&
        group(
          tr("Apple Shortcuts"),
          tr(
            "Switch on the ones that Isaac may run for you. Then say, for example, “run my shortcut Start focus”. It asks before each run.",
          ),
          ...(shortcuts.length
            ? shortcuts.map(tick)
            : [
                h(
                  "p.empty",
                  null,
                  tr(
                    "You have none yet. Make one in the Shortcuts app of your Mac, and it appears here.",
                  ),
                ),
              ]),
        ),
      ...otherPrograms(outside),
    ],
  };
}
