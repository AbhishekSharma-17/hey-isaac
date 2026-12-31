// Turns what Chromium's inspector says about a document into plain facts. All of
// it was written by a page, so nothing here is taken for true without a look:
// texts are cut, numbers must be numbers, and what doesn't fit is left out.
const NAME = 96; // letters, as on the screen
const TEXT = 5000;

const styles = ["visibility", "opacity", "cursor"];

/** On one line, without letters that nobody sees. */
function clean(text, most = NAME) {
  const line = String(text ?? "")
    .replace(/[\p{Co}\p{Cf}\ufffc]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > most ? line.slice(0, most - 1) + "…" : line;
}
const isBox = (b) =>
  Array.isArray(b) && b.length === 4 && b.every(Number.isFinite);
/** { index: [node], value: [v] } -> Map(node -> v) */
const rare = (of) =>
  new Map((of?.index ?? []).map((node, i) => [node, of.value?.[i] ?? true]));

/**
 * The documents of DOMSnapshot.captureSnapshot. A node: { i, id, up, tag, attrs,
 * value, isChecked, isClickable, inside (index of a document), box, text,
 * isHidden, isPointer }. Boxes are in points of that document's own view. scale:
 * the pixels in a point, because Chromium counts in those here and nowhere else.
 */
function decode({ documents, strings }, scale) {
  const word = (i) => (i >= 0 ? strings[i] : undefined);
  return documents.map((doc) => {
    const { nodes, layout } = doc;
    const values = rare(nodes.inputValue);
    const texts = rare(nodes.textValue);
    const inside = rare(nodes.contentDocumentIndex);
    const [checked, chosen, clickable] = [
      nodes.inputChecked,
      nodes.optionSelected,
      nodes.isClickable,
    ].map((r) => new Set(r?.index));
    const list = nodes.nodeName.map((name, i) => {
      const pairs = nodes.attributes[i] ?? [];
      const attrs = {};
      for (let a = 0; a + 1 < pairs.length; a += 2)
        attrs[word(pairs[a])] = word(pairs[a + 1]) ?? "";
      return {
        i,
        id: nodes.backendNodeId[i],
        up: nodes.parentIndex[i],
        tag: String(word(name) ?? "").toUpperCase(),
        attrs,
        content: word(nodes.nodeValue[i]),
        value: word(values.get(i) ?? texts.get(i) ?? -1),
        isChecked: checked.has(i),
        isChosen: chosen.has(i),
        isClickable: clickable.has(i),
        inside: inside.get(i),
        box: null,
        text: null,
        opacity: 1,
        isPointer: false,
        isHidden: false,
      };
    });
    const left = (doc.scrollOffsetX ?? 0) / scale;
    const top = (doc.scrollOffsetY ?? 0) / scale;
    layout.nodeIndex.forEach((i, n) => {
      const [visibility, opacity, cursor] = (layout.styles[n] ?? []).map(word);
      if (!list[i] || !isBox(layout.bounds[n])) return;
      const [x, y, w, h] = layout.bounds[n].map((v) => v / scale);
      Object.assign(list[i], {
        box: { x: x - left, y: y - top, w, h },
        text: word(layout.text[n]),
        opacity: Number(opacity ?? 1),
        isHidden: visibility !== undefined && visibility !== "visible",
        isPointer: cursor === "pointer",
      });
    });
    return {
      frameId: word(doc.frameId),
      base: word(doc.baseURL) || word(doc.documentURL),
      address: word(doc.documentURL),
      scroll: { x: left, y: top },
      nodes: list,
    };
  });
}

/** What the page's own scripts can't make up: its nodes, looked at from below. */
function tree(nodes) {
  const kids = new Map();
  for (const node of nodes) {
    if (!kids.has(node.up)) kids.set(node.up, []);
    kids.get(node.up).push(node);
  }
  const above = function* (node) {
    for (let n = nodes[node.up]; n; n = nodes[n.up]) yield n;
  };
  const below = function* (node) {
    for (const kid of kids.get(node.i) ?? []) {
      yield kid;
      yield* below(kid);
    }
  };
  const words = (node) => {
    let all = "";
    for (const kid of below(node))
      if (kid.text && !kid.isHidden) all += " " + kid.text;
      else if (kid.tag === "IMG" && kid.attrs.alt) all += " " + kid.attrs.alt;
    return all;
  };
  return { above, below, words };
}

module.exports = { clean, decode, styles, tree };
