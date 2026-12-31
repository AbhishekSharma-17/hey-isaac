// Shared by the settings and setup pages. ../../show/ui.js builds the nodes and
// ../../show/i18n.js translates. Text always goes in as text, never as HTML.
setUiLanguage(navigator.language);
const $ = (id) => document.getElementById(id);

async function ask(name, ...args) {
  const { value, error } = await window.isaac.ask(name, ...args);
  if (error !== undefined) throw Error(error);
  return value;
}

let noticeTimer;
/** One line at the bottom. Screen readers read it out. */
function notice(text, kind) {
  clearTimeout(noticeTimer);
  $("notice").className = kind ?? "";
  $("notice").textContent = text;
  if (text && kind !== "warn") noticeTimer = setTimeout(() => notice(""), 5000);
}
addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  notice(event.reason?.message ?? String(event.reason), "warn");
});

/** A button that is off while it works. working: what it says meanwhile. */
function does(kind, text, act, { working, ...props } = {}) {
  const node = btn(kind, text, null, props);
  node.onclick = async () => {
    node.setAttribute("aria-busy", "true");
    node.disabled = true;
    if (working) node.textContent = working;
    try {
      await act(node);
    } finally {
      node.disabled = false;
      node.removeAttribute("aria-busy");
      node.textContent = text;
    }
  };
  return node;
}

/** On the Mac the page reaches up to the three window buttons. */
const setFrame = (platform) =>
  document.documentElement.classList.toggle("mac", platform === "darwin");

/**
 * A heading and what explains it, a box with one row per child, and below the
 * box its buttons (.after) and notes. Without a title it is only the box.
 */
let groups = 0;
function group(title, note, ...children) {
  const id = "group-" + ++groups;
  const nodes = children.filter(Boolean);
  const isBelow = (node) => node.matches(".after, .note");
  const rows = nodes.filter((node) => !isBelow(node));
  return h(
    "section.group",
    title && { "aria-labelledby": id },
    title && h("h2", { id }, title),
    note && h("p.note", null, note),
    rows.length > 0 && h(".body.box", null, ...rows),
    ...nodes.filter(isBelow),
  );
}
/** A pop-up button: the arrows lie above the select and let clicks through. */
const popup = (select) => h("span.popup", null, select, draw("updown"));
const line = (title, detail, ...right) =>
  h(".ln", null, words(title, detail), h("span.r", null, ...right));
const badge = (text, kind) =>
  h("span.badge" + (kind ? "." + kind : ""), null, text);
/** A field with its name above it and what helps below it. node: the input, or a form around it. */
function field(label, node, help) {
  const target = node.querySelector("input") ?? node;
  target.id ||= "field-" + ++groups;
  if (help) target.setAttribute("aria-describedby", target.id + "-help");
  return h(
    ".fieldset",
    null,
    h("label", { for: target.id }, label),
    node,
    help && h("p.note", { id: target.id + "-help" }, help),
  );
}
const input = (props) => {
  const node = h("input.field.plain", {
    autocomplete: "off",
    spellcheck: "false",
    ...props,
  });
  if (props?.value) node.value = props.value;
  return node;
};

/** Opens a dialog and answers with what close(value) gets, or undefined after Escape. */
function dialog(title, build) {
  return new Promise((resolve) => {
    const id = "dialog-" + ++groups;
    const node = h("dialog", { "aria-labelledby": id });
    let answer;
    const close = (value) => {
      answer = value;
      node.close();
    };
    node.append(h("h2", { id }, title), ...build(close));
    node.onclose = () => {
      node.remove();
      resolve(answer);
    };
    document.body.append(node);
    node.showModal();
  });
}

/** Shows what will be gone, and deletes only that (MEM-7). act(lossId) asks or deletes. */
async function lose(act, verb = tr("Delete")) {
  let { loss } = await act();
  while (loss) {
    const { title, lines, keeps, notes, lossId } = loss;
    const sure = await dialog(title, (close) =>
      [
        h("h3", null, tr("This will be gone:")),
        lines.length
          ? h("ul.gone", null, ...lines.map((l) => h("li", { dir: "auto" }, l)))
          : h("p", null, tr("Nothing is saved here.")),
        keeps.length > 0 && h("h3", null, tr("This stays:")),
        keeps.length > 0 &&
          h("ul", null, ...keeps.map((l) => h("li", null, l))),
        h("p.note", null, notes.join(" ")),
        h(
          ".ends",
          null,
          btn("sec", tr("Cancel"), () => close(false), { autofocus: true }),
          btn("danger", verb, () => close(true)),
        ),
      ].filter(Boolean),
    );
    if (!sure) return false;
    // It changed while the user was reading: the new list is shown.
    ({ loss } = await act(lossId));
  }
  return true;
}

// ---- How things are said

const money = (usd) =>
  usd > 0 && usd < 0.01 ? tr("under $0.01") : "$" + usd.toFixed(2);
/** Never $0 for something whose price nobody knows (CST-2). */
function costText({ usd, unknown, planCalls }) {
  const parts = [
    ...(usd > 0 || (!unknown && !planCalls) ? [money(usd)] : []),
    ...(unknown ? [tr("price unknown")] : []),
    ...(planCalls ? [tr("ChatGPT plan")] : []),
  ];
  return parts.join(" + ");
}
const plural = (n, one, many) => tr(n === 1 ? one : many, { n });
const dateText = (at) =>
  new Date(at).toLocaleString(uiLanguage, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
function lengthText(seconds) {
  if (seconds < 60) return tr("{n} s", { n: seconds });
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? tr("{n} min", { n: minutes })
    : tr("{h} h {n} min", { h: Math.floor(minutes / 60), n: minutes % 60 });
}
const sizeText = (mb) =>
  mb < 1000
    ? tr("{n} MB", { n: mb })
    : tr("{n} GB", { n: (mb / 1000).toFixed(1) });
const ends = {
  done: () => tr("Done"),
  failed: () => tr("Didn’t work"),
  stopped: () => tr("Stopped"),
};
const languageName = (code) =>
  new Intl.DisplayNames([uiLanguage], { type: "language" }).of(code);
