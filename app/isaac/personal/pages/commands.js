// Programs without windows, the Mac's own Shortcuts, and programs that ask Isaac.

/** Shows the exact commands, and runs them only after the click (OUT-2). */
const addToClaude = ({ commands, replaces }) =>
  dialog(tr("Add Isaac to Claude Code"), (close) => {
    const status = h("p.tip", { role: "status" });
    const add = async () => {
      const { ok, hasGuide, said } = await ask("addToClaudeCode", commands);
      if (!ok) {
        status.className = "tip warn";
        status.textContent = said
          ? tr("Claude Code says: {said}", { said })
          : tr("Claude Code didn’t add it.");
        return;
      }
      close();
      notice(
        hasGuide
          ? tr("New sessions of Claude Code can ask Isaac now.")
          : tr(
              "Claude Code can ask Isaac now, but its guide couldn’t be saved.",
            ),
      );
    };
    return [
      h(
        "p",
        null,
        replaces
          ? tr("Isaac runs these commands once:")
          : tr("Isaac runs this command once:"),
      ),
      ...commands.map((command) => h("p.command", null, command)),
      h(
        "p.note",
        null,
        tr(
          "It also saves a short guide for Claude Code in {folder}, if there is none yet.",
          { folder: "~/.claude/skills/isaac" },
        ),
      ),
      replaces &&
        !replaces.isIsaac &&
        h(
          "p.tip.warn",
          null,
          tr(
            "Claude Code already has something called isaac that isn’t this app: {points}. It will be replaced.",
            { points: replaces.points || "?" },
          ),
        ),
      status,
      h(
        ".ends",
        null,
        btn("sec", tr("Cancel"), () => close(), { autofocus: true }),
        does("pri", replaces ? tr("Replace") : tr("Add"), add, {
          working: tr("Adding…"),
        }),
      ),
    ].filter(Boolean);
  });

function otherPrograms({ state, commands, replaces, example }) {
  const isThere = state !== "none";
  return group(
    tr("Other programs"),
    isThere ? null : tr("This computer can’t do this yet."),
    toggles(
      tr("Let other programs ask Isaac"),
      tr(
        "Such as Claude Code, for a step on the screen. Isaac asks you first.",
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
    state === "open" &&
      line(
        "Claude Code",
        commands ? null : tr("Not found on this computer."),
        commands &&
          btn(
            "sec.sm",
            replaces ? tr("Add again…") : tr("Add…"),
            async () => {
              await addToClaude({ commands, replaces });
              await redraw();
            },
            {
              "aria-label": replaces
                ? tr("Add Isaac to Claude Code again")
                : tr("Add Isaac to Claude Code"),
            },
          ),
      ),
    state === "open" &&
      line(tr("In Terminal and scripts"), h("span.path", null, example)),
  );
}

async function commandsPage() {
  const { asks, browser, commands: isOn, macShortcuts } = info.settings;
  const [{ tools, allowed, shortcuts }, outside] = await Promise.all([
    ask("commands"),
    ask("outside"),
  ]);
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
          tr("Always allowed"),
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
      otherPrograms(outside),
    ],
  };
}
