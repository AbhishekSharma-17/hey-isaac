// What keys would do. Enter means whatever the place says where the cursor is.
const { isAddressBar, isSearch } = require("./facts");
const { fault, unlessHeld } = require("./faults");
const { chordMeans, parseChord, takesOut } = require("./keys");
const { isBox, pressRisks, risks } = require("./risk");
const { strictest } = require("./table");

/** The kind that is really known, so without “I can't tell”. */
const known = (kinds) => strictest(kinds.filter((k) => k !== "unclear"));

// Swift and JavaScript don't agree on what ends a line, so all of them count.
const lineBreak = /[\r\n\v\f\u0085\u2028\u2029]/;
const none = { kinds: [] };
const wordsOn = (facts) => facts.texts.map((t) => t.text);

// In a dialog these do nothing that the dialog's own words don't say.
const everyButton =
  /^(?:|ok|cancel|close|save|open|choose|select|done|new folder|options|show .*|print|export|connect|create|go|add|drucken|exportieren|verbinden|imprimer|exporter|créer|imprimir|exportar|crear|abbrechen|schließen|sichern|speichern|öffnen|auswählen|fertig|annuler|fermer|enregistrer|ouvrir|choisir|cancelar|cerrar|guardar|abrir|elegir|minimi[sz]e|zoom)…?$/i;
// Here Enter sends nothing by itself. In an app that nobody knows it may well.
const isKnown = ({ kind, id }) =>
  ["editor", "files"].includes(kind) ||
  (kind === "other" && /^com\.apple\./.test(id));

function createKeyJudge({
  computer,
  isWatching,
  letOut,
  press,
  notSecret,
  finderAsks,
  isCopy,
  keepInside,
  nameOf,
  quote,
  sent,
  submit,
  textOf,
  typedAddress,
}) {
  /** What stands in the box with the cursor, or "" if nobody can read it. */
  const written = ({ focused, app }) =>
    focused?.ref ? textOf(focused.ref, app.pid).catch(unlessHeld("")) : "";
  async function lastLines(facts) {
    const all = await written(facts);
    return all.split(lineBreak).filter((l) => l.trim());
  }
  /**
   * The end of a terminal, where the command is that Enter would run. Several
   * lines, because a status line can stand below it.
   */
  async function run(facts) {
    const lines = await lastLines(facts);
    return {
      kinds: ["run"],
      target: facts.app.name,
      content:
        lines.slice(-6).join("\n") ||
        "I can’t read the command. Look at it first.",
    };
  }
  /** “Delete all? [y/N]” takes a single key as the answer. */
  const prompts = async (facts) =>
    /\by(?:es)?\s?[/|]\s?no?\b|\?\s*$/i.test(
      (await lastLines(facts)).at(-1) ?? "",
    );

  // What a press on the control with the cursor would do.
  const focusedPress = (facts, control = facts.focused) =>
    pressRisks({ ...facts, control, inside: [] });

  async function browserEnter(facts, me) {
    const { focused, window } = facts;
    if (isAddressBar(focused, facts))
      return typedAddress(await textOf(focused.ref, facts.app.pid), me);
    const form = await submit(
      facts,
      me,
      isSearch(focused) && !window.modal ? [focused] : [],
    );
    const more = focused && !isBox(focused) ? focusedPress(facts) : [];
    return { ...form, kinds: [...form.kinds, ...more] };
  }

  async function renaming(facts) {
    const { app } = facts;
    const to = await written(facts);
    return {
      kinds: ["move"],
      target: app.name,
      undo: true,
      content: to ? `Rename to ${quote(to)}.` : "Rename the selected file.",
    };
  }

  const mainButton = ({ controls }) => controls.find((c) => c.default === true);
  /**
   * In a dialog Enter presses the main button, wherever the cursor is. If the
   * computer doesn't say which one that is, each of them counts.
   */
  async function dialogEnter(facts, me) {
    const { app, controls, focused, window } = facts;
    const main = mainButton(facts);
    const buttons = main ? [main] : controls.filter((c) => c.role === "button");
    const kinds = [
      ...focusedPress(facts, main ?? { role: "button", name: "OK" }),
      ...[...buttons, ...(focused ? [focused] : [])].flatMap((c) =>
        c.name ? risks(c.name) : [],
      ),
      ...(buttons.every((c) => everyButton.test(c.name)) ? [] : ["unclear"]),
    ];
    const asks = {
      target: window.title || app.name,
      content: wordsOn(facts).join("\n") || "I can’t read what it asks.",
      own: false,
      kinds,
    };
    return known(kinds) === "send" ? sendsToo(asks, facts, me) : asks;
  }
  const sendsToo = async (asks, facts, me) =>
    both(asks, { kinds: ["send"], ...(await sent(facts, me)) });
  /** Enter may do both. So both are shown, and voice is never enough. */
  const both = (asks, more) => ({
    ...asks,
    ...more,
    kinds: [...asks.kinds, ...more.kinds],
    content: [asks.content, more.content].filter(Boolean).join("\n\n"),
    own: false,
  });

  async function enter(facts, me, held, effect) {
    const { app, focused, window, web } = facts;
    if (app.kind === "terminal") return run(facts);
    const isPage = app.kind === "browser" || (web && app.kind !== "messenger");
    if (!window.modal) {
      const there = await enterThere(facts, me, held, effect, isPage);
      const main = mainButton(facts);
      // A window that is no dialog can have a main button too.
      const kinds = main ? focusedPress(facts, main) : [];
      if (kinds.every((k) => there.kinds.includes(k))) return there;
      const target = quote(nameOf(main));
      return both({ target, content: `Press ${target}.`, kinds }, there);
    }
    const asks = await dialogEnter(facts, me);
    const kind = known(asks.kinds);
    if (kind === "send" || isKnown(app)) return asks;
    if (isPage) {
      const there = await browserEnter(facts, me);
      return kind ? both(asks, there) : there;
    }
    // What stands in the box may go out, whatever else the dialog does.
    const writes =
      isBox(focused) && focused.filled !== false && !isSearch(focused);
    const sends = writes || (!kind && app.kind !== "other");
    return sends ? sendsToo(asks, facts, me) : asks;
  }

  /** Enter where the cursor is, if no dialog is in the way. */
  async function enterThere(facts, me, held, effect, isPage) {
    const { app, focused } = facts;
    if (isPage) return browserEnter(facts, me);
    const sending = async () => ({
      kinds: ["send"],
      target: app.name,
      ...(await sent(facts, me)),
    });
    if (held.includes("cmd") || held.includes("ctrl")) return sending();
    if (isSearch(focused)) return none;
    // In Finder Enter renames. Everywhere else it opens what is selected, a
    // program too, unless a new name is being written.
    if (app.kind === "files")
      return isBox(focused) || app.id === "com.apple.finder"
        ? renaming(facts)
        : {
            kinds: ["run"],
            target: app.name,
            content: "Open what is selected.",
          };
    if (focused && !isBox(focused)) {
      const target = quote(nameOf(focused));
      const kinds = focusedPress(facts, { ...focused, role: "button" });
      return { target, content: `Press ${target}.`, kinds };
    }
    if (app.kind === "messenger")
      return held.includes("shift") ? none : sending();
    if (!focused)
      return { ...(await dialogEnter(facts, me)), kinds: ["unclear"] };
    return effect === "send" ||
      (!isKnown(app) && focused.filled !== false) ||
      /message|reply|comment|chat|post|write|nachricht|kommentar/i.test(
        focused.name,
      )
      ? sending()
      : none;
  }

  async function paste(facts, me, goes = false) {
    const { app, focused, controls } = facts;
    // While a menu is open, the box behind it may not say that it has the cursor.
    if (
      focused?.role === "password box" ||
      (!isBox(focused) && controls.some((c) => c.role === "password box"))
    )
      throw fault("password", "");
    await notSecret();
    const top =
      isAddressBar(focused, facts) || (goes && app.kind === "browser");
    const isShown = app.kind === "terminal" || top;
    // Somebody may have copied a password that was just filled in. In another app it
    // would be a text like any other.
    if (!isShown && !isWatching()) return { ...none, foreign: true };
    const from = Date.now();
    const { text } = await computer.clipboard.read();
    await letOut(null, from, [text]);
    if (!isShown) return { ...none, foreign: true };
    if (top) return typedAddress(text ?? "", me);
    return {
      kinds: ["run"],
      target: app.name,
      content: text || "I can’t read the clipboard.",
    };
  }

  async function keys({ step, facts, me }) {
    const chord = parseChord(step.text);
    if (!chord) throw fault("failed", "I don’t know this key.");
    const { focused, app } = facts;
    if (focused?.role === "password box") throw fault("password", "");
    // Enter and Space press what has the cursor.
    if (takesOut(chord) || isCopy(focused?.name ?? "")) keepInside(facts);
    const means = chordMeans(chord, app.kind);
    const base = { target: app.name, content: `Press ${chord.chord}.` };
    const writing = isBox(focused) || app.kind === "terminal";
    switch (means) {
      case "nothing":
        // Models call it deleting when a tab closes.
        return chord.key === "w" && app.kind === "browser"
          ? { ...none, sure: true }
          : none;
      case "enter":
        return enter(facts, me, chord.mods, step.effect);
      case "paste":
        return paste(facts, me);
      case "typing":
        if (app.kind === "terminal" && (await prompts(facts)))
          return run(facts);
        return writing
          ? { ...none, foreign: true }
          : { ...base, kinds: ["unclear"] };
      case "erase":
        // Primary, Shift and Backspace empty the Bin. With Alt too, nobody asks.
        if (
          !writing &&
          app.kind === "files" &&
          !facts.window.modal &&
          [...chord.mods].sort().join() === "cmd,shift" &&
          (await finderAsks())
        )
          return { ...none, sure: true };
        return writing ? none : { ...base, kinds: ["delete"] };
      case "space":
        // Space presses what has the cursor. Without that it only scrolls.
        if (writing) return none;
        if (focused)
          return press({
            facts: { ...facts, control: focused, inside: [], link: null },
            me,
            step: { ...step, action: "press" },
          });
        return { ...base, kinds: facts.complete ? [] : ["unclear"] };
      case "send":
        return { ...base, ...(await sent(facts, me)), kinds: ["send"] };
      case "move": {
        const to = quote(facts.window.title || app.name);
        return {
          kinds: ["move"],
          target: to,
          content: `Move the copied files to ${to}.`,
          undo: true,
        };
      }
      default:
        return { ...base, kinds: [means] };
    }
  }

  return { keys, paste, prompts };
}

module.exports = { createKeyJudge, lineBreak };
