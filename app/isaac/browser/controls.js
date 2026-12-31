// Which things in a page are controls, and what they are called. The words are
// the same as those of the Mac library, so one judge fits both.
const { boxes, isPassword, isPasswordId } = require("../eyes/private");
const { middle } = require("../eyes/areas");
const { clean, tree } = require("./snapshot");

// Chromium's words for a role, in small letters.
const roles = {
  button: "button",
  link: "link",
  textbox: "text box",
  searchbox: "search box",
  combobox: "combo box",
  spinbutton: "text box",
  date: "text box",
  datetime: "text box",
  inputtime: "text box",
  colorwell: "color",
  checkbox: "checkbox",
  radio: "radio button",
  switch: "switch",
  tab: "tab",
  slider: "slider",
  menuitem: "menu item",
  menuitemcheckbox: "menu item",
  menuitemradio: "menu item",
  option: "item",
  treeitem: "item",
  disclosuretriangle: "disclosure",
};
const onOff = ["checkbox", "radio button", "switch"];
// These take a value and no letters. A click would open a window of the system.
const picked = /^(?:date|datetime-local|month|week|time|color|range)$/i;
const wordless =
  /^(?:button|submit|reset|image|checkbox|radio|hidden|file|range|color)$/i;
const blocks = /^(?:ADDRESS|BLOCKQUOTE|DD|DIV|DL|DT|H[1-6]|LI|OL|P|PRE|TR|UL)$/;

/** Something to press or write in, also where screen readers aren't told of it. */
const isUsable = ({ tag, attrs }) =>
  /^(?:BUTTON|INPUT|SELECT|SUMMARY|TEXTAREA)$/.test(tag) ||
  (["A", "AREA"].includes(tag) && attrs.href != null) ||
  /^(?:|true|plaintext-only)$/i.test(attrs.contenteditable ?? "no") ||
  Object.hasOwn(roles, String(attrs.role ?? "").toLowerCase());

const props = (ax) =>
  Object.fromEntries(
    (ax?.properties ?? []).map((p) => [p.name, p.value?.value]),
  );

/** The nearest words left of or above a control without a name of its own. */
function nearest(control, texts) {
  let best = { far: 260, text: "" };
  for (const t of texts) {
    if (t.text === control.name) continue;
    const left = control.x - (t.x + t.w);
    const up = control.y - (t.y + t.h);
    const at = middle(t);
    const onLine = at.y > control.y - 6 && at.y < control.y + control.h + 6;
    const isOver = t.x < control.x + control.w && t.x + t.w > control.x;
    const far =
      onLine && left > -4
        ? Math.max(0, left)
        : isOver && up > -4
          ? Math.max(0, up) + 8
          : Infinity;
    if (far < best.far) best = { far, text: t.text };
  }
  return clean(best.text, 60);
}

/** The button that Enter presses in the form of this box. */
function mainButton(box, nodes, { above }) {
  const formOf = (node) => {
    const id = node.attrs.form;
    if (id) return nodes.find((n) => n.tag === "FORM" && n.attrs.id === id);
    for (const up of above(node)) if (up.tag === "FORM") return up;
  };
  const form = box.tag === "INPUT" && formOf(box);
  const submits = ({ tag, attrs: { type = "" } }) =>
    tag === "BUTTON"
      ? !/^(?:button|reset)$/i.test(type)
      : tag === "INPUT" && /^(?:submit|image)$/i.test(type);
  return form && nodes.find((n) => submits(n) && formOf(n) === form);
}

/**
 * doc: from decode(). ax: Map(node id -> what Chromium tells screen readers).
 * place(box): where it is in the tab, or null. ref(id): its handle. wasSecret(ref).
 * isElsewhere: the document belongs to another site than the tab.
 * -> { controls, texts, isIn }, isIn(id, ref's id): does one hold the other?
 */
function controlsOf(doc, { ax, place, refOf, secrets, isElsewhere }) {
  const { nodes } = doc;
  const family = tree(nodes);
  const { above, words } = family;

  function roleOf(node) {
    const { tag, attrs } = node;
    const type = attrs.type ?? "";
    if (tag === "SELECT") return "combo box";
    const role =
      roles[String(ax.get(node.id)?.role?.value ?? "").toLowerCase()];
    if (role) return role;
    if (/^(?:|true|plaintext-only)$/i.test(attrs.contenteditable ?? "no"))
      return "text box";
    if (tag === "TEXTAREA") return "text box";
    if (tag !== "INPUT" || /^(?:hidden|file)$/i.test(type)) return "";
    // Without a word for screen readers it is still a box, and it can hold a password.
    return /^(?:button|submit|reset|image)$/i.test(type)
      ? "button"
      : "text box";
  }
  /** Once a password box, always one, whatever the page makes of it. */
  function isSecret(node, ref) {
    const { tag, attrs } = node;
    const { type = "", name, id, autocomplete } = attrs;
    const takesWords =
      tag === "INPUT"
        ? !wordless.test(type)
        : tag !== "SELECT" && boxes.has(roleOf(node));
    const is =
      secrets.has(ref) ||
      (tag === "INPUT" && /^password$/i.test(type)) ||
      (takesWords && [name, id, autocomplete].some(isPasswordId));
    if (is) secrets.add(ref);
    return is;
  }

  const found = new Map(); // node index -> control
  for (const node of nodes) {
    if (!node.box || node.isHidden || !Number.isSafeInteger(node.id)) continue;
    const ref = refOf(node.id);
    const isKnown = isSecret(node, ref);
    const role = isKnown ? "password box" : roleOf(node);
    if (!role) continue;
    const at = place(node.box);
    if (!at) continue;
    const { attrs, tag } = node;
    const said = ax.get(node.id);
    const is = props(said);
    const writes = isKnown || boxes.has(role);
    const name =
      clean(said?.name?.value) ||
      clean(attrs["aria-label"] || attrs.placeholder || attrs.title) ||
      (writes ? "" : clean(words(node)));
    const text = writes ? textIn(node) : "";
    const state = {
      ...(is.disabled && { disabled: true }),
      ...(is.focused && { focused: true }),
      ...(is.selected && { selected: true }),
      ...(typeof is.expanded === "boolean" && { open: is.expanded }),
      ...(onOff.includes(role) && {
        value: { true: "on", mixed: "mixed" }[is.checked] ?? "off",
      }),
    };
    found.set(node.i, {
      ref,
      role,
      name,
      ...at,
      ...(writes && { filled: text !== "" }),
      ...(Object.keys(state).length && { state }),
      ...linkOf(node),
      ...(isElsewhere && { elsewhere: true }),
      how: tag === "SELECT" || picked.test(attrs.type ?? "") ? "pick" : "type",
      ...(tag === "SELECT" && { near: choices(node) }),
      node,
    });
  }

  /** Where a click on it leads, also if only something around it is the link. */
  function linkOf(node) {
    const isLink = (n) => ["A", "AREA"].includes(n.tag) && n.attrs.href != null;
    const link = [node, ...above(node)].find(isLink);
    if (!link) return {};
    const { href } = URL.parse(link.attrs.href, doc.base) ?? { href: "" };
    return { link: href.slice(0, 8000) };
  }
  function choices(select) {
    const all = [...family.below(select)].filter((n) => n.tag === "OPTION");
    return clean(all.map((o) => optionText(o, family)).join(", "), 300);
  }
  /** What is written in a box. It stays in this process, see page.js. */
  function textIn(node) {
    if (node.tag === "SELECT") {
      const all = [...family.below(node)].filter((n) => n.isChosen);
      return all.map((o) => optionText(o, family)).join(", ");
    }
    return (
      node.value ??
      (["INPUT", "TEXTAREA"].includes(node.tag) ? "" : linesIn(node).trim())
    );
  }
  /** The words of an editor, with the line breaks that one sees. */
  function linesIn(editor) {
    let all = "";
    let last;
    for (const node of family.below(editor)) {
      if (node.tag === "BR") all += "\n";
      if (!node.text || node.isHidden) continue;
      const block = [...above(node)].find(
        (up) => up === editor || blocks.test(up.tag),
      );
      if (last && block !== last) all += "\n";
      last = block;
      all += node.text;
    }
    return all;
  }

  // Many pages make a button of anything. The hand of the mouse shows it.
  const hasInside = new Set();
  for (const i of found.keys())
    for (const up of above(nodes[i])) hasInside.add(up.i);
  for (const node of nodes) {
    const isTop = node.isPointer && !nodes[node.up]?.isPointer;
    if (!isTop || !node.box || node.isHidden || found.has(node.i)) continue;
    if (hasInside.has(node.i) || node.tag === "LABEL") continue;
    if ([...above(node)].some((up) => found.has(up.i))) continue;
    const at = place(node.box);
    const name = clean(words(node) || node.attrs["aria-label"]);
    if (!at || !name) continue;
    found.set(node.i, {
      ref: refOf(node.id),
      role: "item",
      name,
      ...at,
      ...linkOf(node),
      ...(isElsewhere && { elsewhere: true }),
      node,
    });
  }

  const texts = [];
  for (const node of nodes) {
    if (!node.text || !node.box || node.isHidden) continue;
    const ups = [...above(node)];
    if (ups.some((up) => up.opacity === 0)) continue;
    // What someone typed belongs to the box, and nobody reads that along the way.
    if (ups.some((up) => boxes.has(found.get(up.i)?.role))) continue;
    const at = place(node.box);
    const text = clean(node.text, 5000);
    if (at && text) texts.push({ text, ...at });
  }

  const controls = [...found.values()];
  const counts = new Map();
  const same = (c) => `${c.role}|${c.name}`;
  for (const c of controls) counts.set(same(c), (counts.get(same(c)) ?? 0) + 1);
  const focused = controls.find((c) => c.state?.focused);
  const main = focused && mainButton(focused.node, nodes, family);
  return {
    controls: controls.map((c) => {
      const near =
        c.near ?? (!c.name || counts.get(same(c)) > 1 ? nearest(c, texts) : "");
      const seen = { ...c, ...(near && { near }) };
      // The rule of Eyes, so that picture, text and typing all follow the same.
      const isShown = isPassword(seen);
      if (isShown) secrets.add(c.ref);
      return {
        ...seen,
        ...(isShown && { role: "password box" }),
        ...(main && c.node === main && c.name && { default: true }),
      };
    }),
    texts,
    textIn,
  };
}
const optionText = (option, { words, below }) =>
  clean(
    option.attrs.label ||
      words(option) ||
      [...below(option)].map((n) => n.content ?? "").join(" "),
  );

module.exports = { controlsOf, isUsable };
