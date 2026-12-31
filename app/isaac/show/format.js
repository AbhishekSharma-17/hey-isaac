// What an answer looks like. Text from a model stays text: only bold, lists,
// headings, quotes and code get a look, and nothing becomes a link or a picture.
// Used by the pages and, for the short text and the limits, by the main process.

/** How long the text in the bar may be, and what you may type (SHW-2, ASK-3). */
const BAR_LENGTH = 120;
const MOST_TYPED = 20_000;

/** Characters as people count them, so that an emoji is one. */
const length = (text) => [...text].length;

/**
 * [{ kind: "p" | "head" | "quote" | "code", text } | { kind: "ul" | "ol", start?, items }]
 * Works on half an answer too: an open code block simply ends where the text ends.
 */
function blocks(text) {
  const found = [];
  let code = null;
  const last = () => found.at(-1);
  let isApart = true; // after an empty line a new paragraph begins
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    // With more of them on the same line it's a piece of code inside the text.
    if (/^\s*(?:```[^`]*|~~~[^~]*)$/.test(line)) {
      if (code) code = null;
      else found.push((code = { kind: "code", text: null }));
      isApart = true;
      continue;
    }
    if (code) {
      code.text = code.text == null ? line : `${code.text}\n${line}`;
      continue;
    }
    if (!line.trim()) {
      isApart = true;
      continue;
    }
    // Numbers have room for two digits. A year at the start of a line is text.
    const item = /^(\s*)(?:([-*•])|(\d{1,2})[.)])\s+(.+)/.exec(line);
    if (item) {
      const [, indent, bullet, number, words] = item;
      const kind = bullet ? "ul" : "ol";
      const entry = { text: words.trim(), level: indent.length > 1 ? 1 : 0 };
      // Bullets below a numbered step belong to it.
      if (entry.level && last()?.items) last().items.push({ ...entry, kind });
      else if (last()?.kind === kind) last().items.push(entry);
      else
        found.push({ kind, ...(number && { start: +number }), items: [entry] });
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      // A table keeps its columns in letters of the same width.
      if (last()?.table && !isApart) last().text += `\n${line.trim()}`;
      else found.push({ kind: "code", table: true, text: line.trim() });
    } else {
      const [kind, words] = /^\s*#{1,6}\s/.test(line)
        ? ["head", line.replace(/^\s*#{1,6}\s+/, "")]
        : /^\s*>/.test(line)
          ? ["quote", line.replace(/^\s*>\s?/, "")]
          : ["p", line];
      const isMore = !isApart && last()?.kind === kind && kind !== "head";
      if (isMore) last().text += `\n${words.trim()}`;
      else if (!isApart && kind === "p" && last()?.items && /^\s/.test(line))
        last().items.at(-1).text += ` ${words.trim()}`;
      else found.push({ kind, text: words.trim() });
    }
    isApart = false;
  }
  return found.map((b) => (b.text === null ? { ...b, text: "" } : b));
}

/** [{ kind: "text" | "b" | "code", text }] for one line or paragraph. */
const inline = (text) =>
  text
    .split(/(\*\*[^*\n]+\*\*|```[^`\n]+```|`[^`\n]+`)/)
    .filter(Boolean)
    .map((part) =>
      /^\*\*.+\*\*$/s.test(part)
        ? { kind: "b", text: part.slice(2, -2) }
        : /^`.+`$/s.test(part)
          ? { kind: "code", text: part.replace(/^`+|`+$/g, "") }
          : { kind: "text", text: part },
    );
const bare = (text) =>
  inline(text)
    .map((part) => part.text)
    .join("");

/** The answer without its marks, to copy it and to read it aloud by a screen reader. */
function plain(text) {
  const lines = blocks(text).map((b) => {
    if (b.kind === "code") return b.text;
    if (!b.items) return bare(b.text);
    let n = (b.start ?? 1) - 1;
    return b.items
      .map((item) => {
        const words = bare(item.text);
        if (item.level) return `  - ${words}`;
        return b.kind === "ol" ? `${++n}. ${words}` : `- ${words}`;
      })
      .join("\n");
  });
  return lines.join("\n\n");
}

/** Short enough for the bar, and nothing in it that needs lines of its own. */
function fitsBar(text) {
  const all = blocks(text);
  return (
    all.length <= 2 &&
    all.every((b) => b.kind === "p" && b.text.split("\n").length < 3) &&
    length(plain(text)) <= BAR_LENGTH
  );
}

/** Where the last finished sentence ends. A screen reader hears whole ones only. */
function sentenceEnd(text) {
  let end = 0;
  for (const { index, 0: mark } of text.matchAll(
    /[.!?…:]["”’)]*\s|\n|[।。！？]/g,
  ))
    end = index + mark.length;
  return end;
}

/** Puts an answer on the page. h() makes a node, see ui.js. */
function answerNodes(text, h) {
  const words = (t) =>
    inline(t).map(({ kind, text }) =>
      kind === "text" ? text : h(kind, null, text),
    );
  return blocks(text).map((b) => {
    if (b.kind === "code")
      return h("pre", { tabindex: "0" }, h("code", null, b.text));
    if (b.kind === "head") return h("p.head", null, ...words(b.text));
    if (b.kind === "quote") return h("blockquote", null, ...words(b.text));
    if (b.kind === "p") return h("p", null, ...words(b.text));
    const list = h(b.kind, { start: b.start });
    for (const item of b.items)
      if (item.level && list.lastChild) {
        const parent = list.lastChild;
        if (parent.lastChild?.localName !== item.kind)
          parent.append(h(item.kind));
        parent.lastChild.append(h("li", null, ...words(item.text)));
      } else list.append(h("li", null, ...words(item.text)));
    return list;
  });
}

if (typeof module !== "undefined")
  module.exports = {
    BAR_LENGTH,
    MOST_TYPED,
    answerNodes,
    blocks,
    fitsBar,
    length,
    plain,
    sentenceEnd,
  };
