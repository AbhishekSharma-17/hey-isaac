// Reads one tab: its controls, its words and where they are, with everything
// inside it, also pages of other sites and closed shadow roots. No script runs in
// the page for this. What can't be read is named in `blind`, and stays black.
const areas = require("../eyes/areas");
const { controlsOf, isUsable } = require("./controls");
const { decode, styles, tree } = require("./snapshot");

const MOST_FRAMES = 20; // pages inside the page that are read
const holders = ["IFRAME", "FRAME", "OBJECT", "EMBED", "FENCEDFRAME"];

const siteOf = (address) => URL.parse(address)?.host ?? "";
const gone = () =>
  Object.assign(Error("This is no longer there."), { code: "stale" });

/** The overlap of two boxes, or null. */
function overlap(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** The pixels in a point: 2 on a Retina screen. */
async function scaleOf(tab) {
  const said = await tab.send("Page.getLayoutMetrics");
  const [pixels, points] = [said.layoutViewport, said.cssLayoutViewport].map(
    (view) => view.clientWidth,
  );
  const scale = Math.round((pixels / points) * 100) / 100;
  const { scale: pinched, zoom } = said.cssVisualViewport;
  // Nobody can enlarge a page here. If one is, no place in it would be right.
  if (!(scale >= 0.5 && scale <= 8) || pinched !== 1 || zoom !== 1)
    throw Error("a page of an unclear size");
  return scale;
}

/**
 * size: { w, h } of the tab. Answers with { url, documents, area, controls,
 * texts, secret, blind }. secret and blind: boxes that no picture may show.
 */
async function readPage(tab, size) {
  const documents = tab.documents();
  const url = tab.url();
  const area = { x: 0, y: 0, ...size };
  const all = {
    controls: [],
    texts: [],
    blind: [],
    addresses: [], // of the page and of every page inside it
    where: new Map(), // ref -> what an action needs
    scrolls: new Map(), // line -> how far its page is scrolled
    frames: [], // { frame, frameId } of every document that was read
  };
  let left = MOST_FRAMES;

  /** One line of the inspector: a page with all documents of its own site. */
  async function line(frame, at, clip) {
    const docs = decode(
      await tab.send(
        "DOMSnapshot.captureSnapshot",
        { computedStyles: styles },
        frame,
      ),
      scale,
    );
    all.scrolls.set(frame, docs[0]?.scroll);
    await document(docs, 0, frame, at, clip);
  }

  /** at: where the document begins. clip: what of it can be seen, null for all. */
  async function document(docs, index, frame, at, clip) {
    const doc = docs[index];
    if (!doc) return;
    const { frameId } = doc;
    all.addresses.push(doc.address);
    all.frames.push({ frame, frameId });
    const said = await tab.send(
      "Accessibility.getFullAXTree",
      frameId ? { frameId } : {},
      frame,
    );
    const ax = new Map(
      said.nodes.filter((n) => !n.ignored).map((n) => [n.backendDOMNodeId, n]),
    );
    const place = ({ x, y, w, h }) => {
      const box = { x: x + at.x, y: y + at.y, w, h };
      return clip ? overlap(box, clip) : w > 0 && h > 0 ? box : null;
    };
    const refOf = (id) => [tab.id, documents, frame || "page", id].join(".");
    const { controls, texts, textIn } = controlsOf(doc, {
      ax,
      place,
      refOf,
      secrets: tab.secrets,
      isElsewhere: siteOf(doc.address) !== siteOf(url) && index + !!frame > 0,
    });
    for (const { node, how, ...control } of controls) {
      all.controls.push(control);
      all.where.set(control.ref, { frame, frameId, node, how, doc, textIn });
    }
    all.texts.push(...texts);
    for (const node of doc.nodes)
      if (holders.includes(node.tag) && node.box) {
        const seen = place(node.box);
        if (!seen || !areas.proper(node.box)) continue;
        const inner = await inside(docs, node, frame, at).catch(() => null);
        const view = inner && overlap(inner.at, clip ?? inner.at);
        if (view && left-- > 0)
          await inner.read(inner.at, view).catch(() => all.blind.push(seen));
        else all.blind.push(seen);
      }
  }

  /** The page in a frame, and the place where it begins. */
  async function inside(docs, node, frame, at) {
    const { model } = await tab.send(
      "DOM.getBoxModel",
      { backendNodeId: node.id },
      frame,
    );
    // A frame that is turned or scaled shows its page somewhere else.
    const [x, y, x2, y2, x3, y3, x4, y4] = model.content;
    const [bx, , bx2] = model.border;
    const isStraight = y === y2 && x2 === x3 && y3 === y4 && x4 === x;
    if (!isStraight || Math.abs(bx2 - bx - model.width) > 1) return null;
    const origin = { x: x + at.x, y: y + at.y, w: x2 - x, h: y3 - y };
    if (node.inside !== undefined)
      return {
        at: origin,
        read: (a, clip) => document(docs, node.inside, frame, a, clip),
      };
    for (const [child, { frameId, parent }] of tab.frames) {
      if (parent !== (frame || "")) continue;
      const owner = await tab.send("DOM.getFrameOwner", { frameId }, frame);
      if (owner.backendNodeId === node.id)
        return { at: origin, read: (a, clip) => line(child, a, clip) };
    }
    return null;
  }

  const scale = await scaleOf(tab);
  await line("", { x: 0, y: 0 }, null);
  // Another page came in between, so none of this belongs together.
  if (tab.documents() !== documents) throw gone();
  return {
    url,
    documents,
    area,
    ...all,
    secret: all.controls.filter((c) => c.role === "password box"),
  };
}

const labelable = /^(?:BUTTON|INPUT|METER|OUTPUT|PROGRESS|SELECT|TEXTAREA)$/;
/** What a click on this label goes to. The label itself if nobody can tell. */
function targetOf(label, nodes, below) {
  const { for: id } = label.attrs;
  if (id == null)
    return [...below(label)].find(
      ({ tag, attrs }) =>
        labelable.test(tag) && !/^hidden$/i.test(attrs.type ?? ""),
    );
  const all = nodes.filter((n) => n.attrs.id === id);
  return all.length > 1 ? label : all[0];
}
// Pages draw these themselves, over the real one that the label switches.
const switches = ["checkbox", "radio button", "switch", "item"];
/** A label around these gets nothing of a click on them. */
const keepsClick = ({ tag, attrs }) =>
  /^(?:BUTTON|INPUT|SELECT|TEXTAREA)$/.test(tag) ||
  (["A", "AREA"].includes(tag) && attrs.href != null);

/** Is it this control that a click would reach? In its middle, or at `place`. */
async function isOnTop(tab, page, ref, place) {
  const { frame, node, doc } = page.where.get(ref) ?? {};
  const control = page.controls.find((c) => c.ref === ref);
  const seen = control && overlap(control, page.area);
  if (!seen) return false;
  const at = place ?? areas.middle(seen);
  const { above, below } = tree(doc.nodes);
  const others = new Set(
    [...page.where.values()].map((w) => w.node).filter((n) => n !== node),
  );
  const isApart = (n) =>
    n !== node &&
    (others.has(n) ||
      // One that names nothing leaves the click to what it stands in.
      (n.tag === "LABEL" && (targetOf(n, doc.nodes, below) ?? node) !== node) ||
      holders.includes(n.tag) ||
      isUsable(n));
  /** Without anything inside it that a click would use on its own. */
  const alone = (top) =>
    [...below(top)].filter((n) => {
      if (isApart(n)) return false;
      const ups = [...above(n)];
      return !ups.slice(0, ups.indexOf(top)).some(isApart);
    });
  const own = new Set([node, ...alone(node)].map((n) => n.id));
  // A label passes its click on. Around this control it may be for another one.
  for (const label of doc.nodes.filter((n) => n.tag === "LABEL")) {
    const target = targetOf(label, doc.nodes, below);
    const isAround = [...above(node)].includes(label);
    const isSwitch =
      isAround &&
      switches.includes(control.role) &&
      /^(?:checkbox|radio)$/i.test(target?.attrs.type ?? "");
    if (target === node || isSwitch)
      for (const n of [label, ...alone(label)]) own.add(n.id);
    else if (isAround && target && !keepsClick(node)) return false;
  }
  // It wants the place in the whole page, also in the part above that isn't seen.
  const hit = async (point, line) => {
    const { x, y } = page.scrolls.get(line);
    const place = { x: Math.round(point.x + x), y: Math.round(point.y + y) };
    return (await tab.send("DOM.getNodeForLocation", place, line))
      .backendNodeId;
  };
  // From the outside in: nothing may lie on the frame either.
  const lines = [];
  for (let line = frame; line; line = tab.frames.get(line)?.parent)
    lines.unshift(line);
  let origin = { x: 0, y: 0 };
  let line = "";
  for (const next of lines) {
    const { frameId } = tab.frames.get(next);
    const owner = await tab.send("DOM.getFrameOwner", { frameId }, line);
    const point = { x: at.x - origin.x, y: at.y - origin.y };
    if ((await hit(point, line)) !== owner.backendNodeId) return false;
    const { model } = await tab.send(
      "DOM.getBoxModel",
      { backendNodeId: owner.backendNodeId },
      line,
    );
    origin = { x: origin.x + model.content[0], y: origin.y + model.content[1] };
    line = next;
  }
  return own.has(await hit({ x: at.x - origin.x, y: at.y - origin.y }, line));
}

/** What a box or another control says. Never a password box. */
function textOf(page, ref) {
  const control = page.controls.find((c) => c.ref === ref);
  if (!control) throw gone();
  if (control.role === "password box")
    throw Object.assign(Error("I never read password boxes."), {
      code: "password",
    });
  const { node, textIn, doc } = page.where.get(ref);
  return control.filled === undefined
    ? tree(doc.nodes).words(node).trim() || control.name
    : textIn(node);
}

module.exports = { gone, isOnTop, overlap, readPage, textOf };
