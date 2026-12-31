// Whether Isaac fills in logins, and the way to the computer's own windows for
// them. This page never knows which logins there are, and shows no safety setting:
// those stand in the locked store and change only there (PWD-2, PWD-13).

/** Opens one of the computer's own windows, and shows what changed once it is closed. */
const opensWindow = (which, text, props) =>
  does(
    "sec.sm",
    text,
    async () => {
      await ask("openLogins", which);
      await redraw();
    },
    props,
  );

/** What is wrong, and the one button that helps. */
function trouble({ broken, ways }) {
  const setUp = () => opensWindow("setup", tr("Set up again…"));
  const hasPassword = ways.includes("password");
  const all = {
    keychain_locked: () => [
      tr("Your Mac’s keychain is locked"),
      tr(
        "Unlock it in the app Keychain Access, then try again. Isaac doesn’t ask it by itself.",
      ),
      does("sec.sm", tr("Try again"), async () => {
        await ask("logins", true);
        await redraw();
      }),
    ],
    entry_changed: () => [
      tr("Someone changed Isaac’s entry in the keychain"),
      hasPassword
        ? tr(
            "Touch ID doesn’t open your logins now. Your master password does.",
          )
        : tr("Your logins stay closed. You can start with a new store."),
      setUp(),
    ],
    chip_gone: () => [
      tr("The key in your Mac’s security chip is gone"),
      hasPassword
        ? tr(
            "Touch ID doesn’t open your logins now. Your master password does.",
          )
        : tr(
            "Without a master password nobody can open these logins. You can start with a new store.",
          ),
      setUp(),
    ],
    file_refused: () => [
      tr("Isaac didn’t write this file"),
      tr(
        "Something changed the file with your logins, so it stays closed. You can start with a new store.",
      ),
      setUp(),
    ],
  };
  return line(...all[broken]());
}

/** Whether they are open, with “Lock now”. */
const lockLine = ({ locked, ways }) =>
  locked
    ? line(
        tr("Locked"),
        ways.includes("chip")
          ? tr("Touch ID opens them when Isaac needs a login.")
          : tr("Your master password opens them when Isaac needs a login."),
      )
    : line(
        tr("Unlocked"),
        tr("They lock by themselves, and when your screen locks."),
        does("sec.sm", tr("Lock now"), async () => {
          await ask("lockLogins");
          await redraw();
        }),
      );

/** On the Mac both places are shown, also while macOS doesn't let Isaac use the Keychain. */
function placeGroup({ place, keychain, endsAt }) {
  const inKeychain = place === "keychain";
  if (!inKeychain && keychain !== "works")
    return (
      info.platform === "darwin" &&
      group(
        tr("Where they are kept"),
        null,
        choices(
          tr("Where they are kept"),
          [
            {
              value: "own",
              title: tr("Isaac’s own store"),
              detail: tr(
                "An encrypted file, only on this Mac. Touch ID or your master password opens it.",
              ),
            },
            {
              value: "keychain",
              title: tr("Your Mac’s Keychain"),
              detail: tr(
                "Not available yet. It needs a copy of Isaac that is signed with Apple’s paid developer pass.",
              ),
              disabled: true,
            },
          ],
          "own",
          async () => {},
        ),
      )
    );
  const day = () =>
    new Date(endsAt).toLocaleDateString(uiLanguage, { weekday: "long" });
  const ends = {
    ends_soon: () => [
      endsAt
        ? tr("Your Keychain logins stop working on {day}", { day: day() })
        : tr("Your Keychain logins stop working soon"),
      tr("Move them to Isaac’s own store to keep using them."),
    ],
    ended: () => [
      tr("Your Keychain logins have stopped working"),
      tr(
        "They wait there and come back when Apple’s pass for Isaac is renewed. You can keep new ones in Isaac’s own store.",
      ),
      opensWindow("setup", tr("Use Isaac’s own store…")),
    ],
  }[keychain];
  return group(
    tr("Where they are kept"),
    null,
    line(
      inKeychain ? tr("In your Mac’s Keychain") : tr("In Isaac’s own store"),
      tr("Only on this computer."),
      // To move them, both places must open.
      keychain !== "ended" && opensWindow("move", tr("Move…")),
    ),
    ends && line(...ends()),
  );
}

async function passwordsPage() {
  const isThere = info.has.passwords;
  const isOn = isThere && info.settings.passwords;
  const state = isOn ? await ask("logins") : null;
  const isReady = !!state?.place;
  return {
    title: tr("Passwords"),
    lead: tr(
      "Isaac can fill in logins that you save for it. No AI ever gets your passwords. After you sign in, a website may show your username, and the AI can see it there.",
    ),
    nodes: [
      group(
        null,
        isThere ? null : tr("This computer can’t do this yet."),
        toggles(
          tr("Let Isaac fill in logins"),
          tr(
            "It asks you every time. When this is off, Isaac waits until you have signed in yourself.",
          ),
          isOn,
          async (on) => {
            await ask("set", "passwords", on);
            await redraw();
          },
          { id: "use-passwords", disabled: !isThere },
        ),
      ),
      isOn &&
        group(
          tr("Your logins"),
          null,
          !isReady &&
            line(
              tr("Nothing is set up yet"),
              tr("Your computer’s own window asks where to keep your logins."),
              opensWindow("setup", tr("Set up…")),
            ),
          isReady && state.broken && trouble(state),
          isReady && !state.broken && lockLine(state),
          isReady &&
            line(
              tr("Add a login"),
              tr("The website, your username and your password."),
              opensWindow("add", tr("Add…"), {
                "aria-label": tr("Add a login"),
              }),
            ),
          isReady &&
            line(
              tr("All your logins"),
              tr(
                "See, change or delete them, and choose how often Touch ID is asked for.",
              ),
              opensWindow("list", tr("Show…"), {
                "aria-label": tr("Show all your logins"),
              }),
            ),
          isReady &&
            h(
              "p.note",
              null,
              tr(
                "Both open a window of your computer. This page never sees your logins.",
              ),
            ),
        ),
      isOn && placeGroup(state),
    ],
  };
}
