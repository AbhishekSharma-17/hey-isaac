// The page of the marks, one per display. It fills the display, lets every click
// through and has nothing to press. Places arrive in points of the screen.
const layer = document.getElementById("marks");
const BADGE = 20; // as in marks.css
const NAMES = {
  point: tr("Marked"),
  box: tr("Boxed"),
  circle: tr("Circled"),
  underline: tr("Underlined"),
  highlight: tr("Highlighted"),
  arrow: tr("Marked"),
  step: tr("Step {n}"),
  write: tr("Note"),
  freehand: tr("Sketched"),
};
const svg = (name, attributes) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  return node;
};

/** The tip of an arrow lies exactly on `end`. */
function head({ start, end }, size) {
  const [dx, dy] = [end.x - start.x, end.y - start.y];
  const long = Math.hypot(dx, dy);
  const [ux, uy] = [dx / long, dy / long];
  const back = { x: end.x - ux * size, y: end.y - uy * size };
  const half = size * 0.62;
  const [a, b] = [-1, 1].map(
    (s) => `${back.x - uy * half * s} ${back.y + ux * half * s}`,
  );
  const notch = `${end.x - ux * size * 0.72} ${end.y - uy * size * 0.72}`;
  return { path: `M${end.x} ${end.y}L${a}L${notch}L${b}Z`, notch: back };
}
function lines(d) {
  if (d.kind === "ring")
    return ["edge", "ink"].map((c) =>
      svg("ellipse", {
        class: c + (d.loose ? " loose" : ""),
        cx: d.x,
        cy: d.y,
        rx: d.rx,
        ry: d.ry,
        pathLength: 100,
      }),
    );
  if (d.kind === "box" || d.kind === "fill")
    return (d.kind === "fill" ? ["fill"] : ["edge", "ink"]).map((c) =>
      svg("rect", {
        class: c,
        x: d.x,
        y: d.y,
        width: Math.max(0, d.w),
        height: Math.max(0, d.h),
        rx: d.kind === "fill" ? 3 : (d.round ?? 7),
        pathLength: 100,
      }),
    );
  if (d.kind === "line")
    return ["edge", "ink"].map((c) =>
      svg("path", {
        class: c,
        d: `M${d.x} ${d.y}H${d.x + d.w}`,
        pathLength: 100,
      }),
    );
  if (d.kind === "sketch")
    return ["edge", "ink"].map((c) =>
      svg("path", { class: c, d: pathOf(d.line), pathLength: 100 }),
    );
  const { path, notch } = head(d, d.kind === "arrow" ? 13 : 12);
  const shaft = `M${d.start.x} ${d.start.y}L${notch.x} ${notch.y}`;
  return [
    ...["edge", "ink"].map((c) =>
      svg("path", { class: c, d: shaft, pathLength: 100 }),
    ),
    svg("path", { class: "tip", d: path }),
  ];
}

const nodes = new Map(); // id -> { node, taken, said }
function add(mark, room) {
  const taken = [...nodes.values()].flatMap((n) => n.taken);
  const node = h(".mark." + mark.tool, { "data-id": mark.id });
  // A loose circle has no corner for its number.
  const number = mark.tool === "step" && mark.loose && mark.n != null;
  const words = h(
    "span.words",
    { dir: "auto" },
    (number ? `${mark.n}. ` : "") + mark.label,
  );
  let covered = [];
  let made;
  if (mark.box) {
    made = shape(mark, room);
    covered = [made.area];
    if (made.draw) node.append(svg("svg", { "aria-hidden": "true" }));
    if (made.draw) node.firstChild.append(...lines(made.draw));
  }
  if (mark.tool === "step" && mark.n != null && made && !mark.loose) {
    const at = badgeAt(made.area, BADGE, room);
    const badge = h("b.badge", null, String(mark.n));
    badge.style.left = at.x + "px";
    badge.style.top = at.y + "px";
    node.append(badge);
    covered = [...covered, at];
  }
  layer.append(node);
  if (mark.label) {
    node.append(words);
    // Its real size, before it is put into place.
    const size = { w: words.offsetWidth, h: words.offsetHeight };
    const at = made
      ? wordsAt(made, size, room, taken)
      : cornerAt(mark.corner, size, room, taken);
    words.style.left = at.x + "px";
    words.style.top = at.y + "px";
    covered = [...covered, at];
  }
  nodes.set(mark.id, { node, taken: covered, said: JSON.stringify(mark) });
  const name = tr(NAMES[mark.tool], { n: mark.n ?? "" });
  document
    .getElementById("live")
    .append(h("p", null, [name, mark.label].filter(Boolean).join(": ")));
}
function remove(id) {
  const { node } = nodes.get(id);
  nodes.delete(id);
  // At once: a mark that is late to go points at something else by now.
  node.remove();
}

// ---- Isaac's own cursor. Its tip is at (3, 2) of the drawing.
const GLIDE = 200;
let pointer = null;
let pointed = 0;
const at = ({ x, y }) => `translate(${x}px, ${y}px)`;
function arrow() {
  const shape = svg("svg", { viewBox: "0 0 28 30", "aria-hidden": "true" });
  shape.append(
    svg("path", {
      d: "M3.200 2.600 24.600 13.200c1.100.550 1 2.100-.150 2.500l-8.700 2.900-3.900 8.300c-.500 1.100-2.100 1-2.500-.150L1.300 4.300c-.400-1.200.750-2.250 1.900-1.700z",
    }),
  );
  return h(".cursor", { "aria-hidden": "true" }, shape);
}
function pointTo(cursor) {
  if (!cursor) {
    pointer?.remove();
    pointer = null;
    return;
  }
  if (cursor.n !== pointed) move(cursor);
  // What it is doing, on the side with room. While it thinks, it only breathes.
  const { x, y } = cursor.line.at(-1);
  const label = pointer.querySelector(".says") ?? h("span.says");
  label.textContent = cursor.says;
  label.classList.toggle("left", x > innerWidth - 300);
  label.classList.toggle("above", y > innerHeight - 70);
  pointer.classList.toggle("thinks", !cursor.says);
  if (cursor.says) pointer.append(label);
  else label.remove();
}
function move(cursor) {
  pointed = cursor.n;
  const { line, kind, ms, down, right } = cursor;
  const [first, last] = [line[0], line.at(-1)];
  const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const glide = isCalm ? 0 : GLIDE;
  let from = at({ x: first.x + 40, y: first.y + 60 });
  if (pointer) from = getComputedStyle(pointer).transform;
  else document.body.append((pointer = arrow()));
  for (const old of pointer.getAnimations()) old.cancel();
  pointer.querySelectorAll("i").forEach((old) => old.remove());
  pointer.dataset.colour = cursor.colour ?? "orange";
  pointer.dataset.kind = "";
  void pointer.offsetWidth; // so the same kind twice moves twice
  pointer.dataset.kind = kind;
  pointer.style.transform = at(last);
  pointer.animate([{ transform: from }, { transform: at(first) }], {
    duration: glide,
    easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  });
  if (line.length > 1 && !isCalm)
    pointer.animate(
      line.map((p) => ({ transform: at(p) })),
      { delay: glide, duration: ms },
    );
  if (kind === "scroll") {
    const way =
      Math.abs(down) >= Math.abs(right)
        ? down < 0
          ? "up"
          : "down"
        : right < 0
          ? "left"
          : "right";
    pointer.append(h("i.way." + way), h("i.way.second." + way));
  } else if (kind !== "move") pointer.append(h("i.ring"));
  if (kind === "double_click") pointer.append(h("i.ring.second"));
}

app.onView(({ marks, cursor }) => {
  pointTo(cursor);
  const room = { w: innerWidth, h: innerHeight };
  // A mark whose place is another one now is drawn anew.
  const wanted = new Set(marks.map((m) => JSON.stringify(m)));
  for (const [id, { said }] of [...nodes]) if (!wanted.has(said)) remove(id);
  if (!marks.length) document.getElementById("live").replaceChildren();
  for (const mark of marks) if (!nodes.has(mark.id)) add(mark, room);
});
