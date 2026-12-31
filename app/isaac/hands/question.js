// Words for an approval. They come from what this computer can see: the action,
// the control's own name, the app in front and the exact text. The AI's own
// account of its plan never appears here.

// Nothing in the text of a question may be invisible or look like something else.
const emoji = /[\p{Extended_Pictographic}\p{Emoji_Modifier}]\ufe0f?$/u;
const hidden =
  /[\p{Cc}\p{Cf}\p{Z}\p{Cn}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800\ufffc]/gu;
// “𝐥𝐨𝐨𝐤”, “ｌｏｏｋ”
const styled = /[\u{1d400}-\u{1d7ff}\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/gu;
// Cyrillic and Greek letters that look like Latin ones.
const alike = /[аеорсухіјѕһԁԛԝкАВЕКМНОРСТУХІЈЅοναικρτυχΑΒΕΖΗΙΚΜΝΟΡΤΥΧ]/gu;
const named = (c) =>
  `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}]`;

function visible(text) {
  const given = String(text);
  const isMixed = /(?<!\r)\n/.test(given); // then “\r\n” is no plain line end
  return (isMixed ? given : given.replaceAll("\r\n", "\n"))
    .replace(/ {2,}|^ | $/gm, (spaces) => "␣".repeat(spaces.length))
    .replace(hidden, (c, i, all) => {
      if (c === " ") return c;
      if (c === "\n") return "↵\n";
      if (c === "\t") return "⇥";
      // Emoji are often several characters joined by an invisible one.
      const [before, after] = [all.slice(0, i), all.slice(i + c.length)];
      const joins =
        c === "\u200d" &&
        emoji.test(before) &&
        /^\p{Extended_Pictographic}/u.test(after);
      const colours =
        c === "\ufe0f" &&
        (/\p{Extended_Pictographic}$/u.test(before) || after[0] === "\u20e3");
      return joins || colours ? c : named(c);
    })
    .replace(styled, named)
    .replace(/\p{L}+/gu, (word) =>
      /\p{Script=Latin}/u.test(word) ? word.replace(alike, named) : word,
    );
}
const macKeys = {
  primary: "⌘",
  meta: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  enter: "Return",
  backspace: "Delete",
  delete: "Forward Delete",
  pageup: "Page Up",
  pagedown: "Page Down",
};
const otherKeys = {
  primary: "Ctrl",
  meta: "Win",
  enter: "Enter",
  pageup: "Page Up",
  pagedown: "Page Down",
};
function keyNames(chord, platform = process.platform) {
  const mac = platform === "darwin";
  const names = mac
    ? macKeys
    : platform === "linux"
      ? { ...otherKeys, meta: "Super" }
      : otherKeys;
  return chord
    .split("+")
    .map((key) => names[key] || key[0].toUpperCase() + key.slice(1))
    .join(mac ? " " : " + ");
}

const verbs = {
  click: "Click “{name}”?",
  double_click: "Double-click “{name}”?",
  right_click: "Right-click “{name}”?",
};
function question(
  { step, item, kind, app, words = "", hand, browser },
  tr,
  { voice = false, keys = "", platform = process.platform } = {},
) {
  const { action } = step;
  const click = action.includes("click");
  const name =
    item &&
    (item.number ? item.number + " · " : "") +
      (browser ? visible(item.name) : item.name);
  const where = app?.name || "";
  let title;
  let details = "";
  let no = "Cancel";
  const pressing = () =>
    tr(
      where ? "Isaac will press {keys} in {app}." : "Isaac will press {keys}.",
      {
        keys: keyNames(step.text, platform),
        app: where,
      },
    );
  const clicking = () =>
    tr(
      where
        ? "Isaac will click “{name}” in {app}."
        : "Isaac will click “{name}”.",
      { name, app: where },
    );
  // What the click, key or text does, in the plainest terms we have.
  const effect = () => {
    if (action === "type") return "“" + visible(step.text) + "”";
    if (action === "press") return pressing();
    if (name) return clicking();
    return tr(
      "Isaac can’t read what this button does. Check the picture first.",
    );
  };
  if (browser && (action === "type" || action === "select")) {
    title =
      action === "select"
        ? tr("Choose an option for “{name}”?", { name })
        : tr("Replace text in “{name}”?", { name });
    details = tr("In {app}.", { app: where });
  } else if (kind === "pay") {
    title = tr("Pay for this?");
    details = effect();
    no = "Don’t pay";
  } else if (kind === "delete") {
    title = tr("Delete this?");
    details = effect();
    no = "Keep it";
  } else if (kind === "send") {
    title = tr("Send this?");
    details =
      words && action !== "type" ? "“" + visible(words) + "”" : effect();
    if (words && action !== "type") details += "\n" + effect();
    no = "Don’t send";
  } else if (kind === "run") {
    title = tr("Run this command?");
    details = action === "type" ? effect() : words ? visible(words) : effect();
    no = "Don’t run";
  } else if (kind === "move") {
    title = tr("Move or rename this?");
    details = effect();
  } else if (action === "record") {
    title = tr("Record your screen for {seconds} seconds?", {
      seconds: step.seconds,
    });
    details = tr(
      platform === "darwin"
        ? "Video only, no sound. It saves to your Movies folder."
        : "Video only, no sound. It saves to your Videos folder.",
    );
  } else if (action === "copy_region") {
    title = tr("Copy a picture of your screen?");
    details = tr("It replaces what’s on your clipboard.");
  } else if (action === "type") {
    title = tr("Type this?");
    details = effect();
  } else if (action === "press") {
    title = tr("Press {keys}?", { keys: keyNames(step.text, platform) });
    details = where ? tr("In {app}.", { app: where }) : "";
  } else if (name) {
    title = tr(verbs[action], { name });
    details =
      kind === "agree"
        ? tr("This can give access or accept terms.")
        : where && tr("In {app}.", { app: where });
  } else {
    title = tr("Click here?");
    details = effect();
  }
  if (browser && kind === "agree")
    details += "\n" + tr("In {app}.", { app: where });
  if (browser && item?.scope)
    details += "\n" + tr("Inside “{scope}”.", { scope: visible(item.scope) });
  if (browser && (action === "type" || action === "select"))
    details += "\n“" + visible(step.text) + "”";
  no = tr(no);
  const spoken = voice && !hand;
  const how = hand
    ? keys
      ? tr("Click Allow or press {keys}. Voice can’t approve this.", { keys })
      : tr("Click Allow to continue. Voice can’t approve this.")
    : spoken
      ? tr("Say “Allow” or “{no}”", { no })
      : keys && tr("{keys} allows. Esc cancels.", { keys });
  return { title, details, no, yes: tr("Allow"), how, spoken, click };
}
module.exports = { question, visible, keyNames };
