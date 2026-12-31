// The page of a card. It shows the view it gets. Its buttons copy, pin, close,
// turn to the next answer and take something off the list. None of them can approve
// or start anything.
const $ = (id) => document.getElementById(id);
const card = $("card");
const LONG = 3; // tasks named below the answer. The rest is a number
const STATUS = {
  todo: { circle: "", words: "" },
  doing: { circle: "", words: tr("now") },
  done: { circle: "ok", words: tr("done") },
  failed: { circle: "", words: tr("didn’t work") },
  skipped: { circle: "", words: tr("not done") },
};

$("i").append(glyph());
const button = (name, icon, words) => {
  const node = round("", words, icon, () => app.tell(name));
  $("tools").append(node);
  return node;
};
const copy = button("copy", "copy", tr("Copy"));
const pin = button("pin", "pin", tr("Pin"));
button("close", "close", tr("Close"));
$("more").onclick = () => app.tell("next");
$("keep").onclick = () => app.tell("keep");
$("keep").textContent = tr("Save the steps");

const say = (node, words) => {
  if (node.textContent !== words) node.textContent = words;
};

let size = "";
function fit() {
  const now = [card.offsetWidth, card.offsetHeight];
  if (now.join() === size) return;
  size = now.join();
  app.tell("size", { width: now[0], height: now[1] });
}
new ResizeObserver(fit).observe(card);

/** what: { task } or { task, step }. The window says no more, and Isaac checks it. */
const cross = (label, what) =>
  round("off", tr("Remove: {label}", { label }), "close", (event) => {
    event.stopPropagation(); // it isn't the click that gives the keyboard back
    app.tell("remove", what);
  });
/**
 * One row for each item. A row that didn't change stays the same node, or a click
 * would be lost, and the keyboard goes on to the next × when one is gone.
 */
function fill(list, items, row) {
  const crosses = () => [...list.querySelectorAll(".off")];
  const at = crosses().indexOf(document.activeElement);
  const wanted = items.map((item) => JSON.stringify(item));
  for (const node of [...list.children])
    if (!wanted.includes(node.said)) node.remove();
  items.forEach((item, i) => {
    if (list.children[i]?.said === wanted[i]) return;
    const old = [...list.children].find((node) => node.said === wanted[i]);
    const node = old ?? row(item);
    node.said = wanted[i];
    list.insertBefore(node, list.children[i] ?? null);
  });
  if (at < 0 || list.contains(document.activeElement)) return;
  (crosses()[at] ?? crosses().at(-1) ?? $("body")).focus();
}

function steps({ steps, task }) {
  const list = $("steps");
  list.hidden = !steps.length;
  const items = steps.map((step) => ({ ...step, task }));
  fill(list, items, (step) => {
    const { circle, words } = STATUS[step.status];
    const isOff = ["failed", "skipped"].includes(step.status);
    const isOpen = ["todo", "doing"].includes(step.status);
    return h(
      `li.${step.status}`,
      step.status === "doing" && { "aria-current": "step" },
      h("span.st" + (circle && "." + circle)),
      h(
        "span",
        { dir: "auto" },
        step.label,
        words && h(isOff ? "small" : "span.sr", null, ` ${words}`),
      ),
      task && isOpen && step.id && cross(step.label, { task, step: step.id }),
    );
  });
}

// Paragraphs that didn't change stay the same nodes. So a selection and the
// place you scrolled to survive while the rest is still being written.
let shown = null;
let heard = { id: null, to: 0 };
function answer({ answer: id, text, ended }) {
  const box = $("answer");
  box.hidden = !text;
  box.classList.toggle("writing", !ended);
  if (shown !== text) {
    shown = text;
    const next = answerNodes(text, h);
    next.forEach((node, i) => {
      const old = box.children[i];
      if (!old) box.append(node);
      else if (!old.isEqualNode(node)) old.replaceWith(node);
    });
    while (box.children.length > next.length) box.lastChild.remove();
  }
  // A screen reader hears whole sentences, each one once.
  const words = plain(text);
  if (heard.id !== id) {
    heard = { id, to: 0 };
    $("spoken").replaceChildren();
    $("body").scrollTop = 0;
  }
  const to = ended ? words.length : sentenceEnd(words);
  if (to <= heard.to) return;
  $("spoken").append(h("p", null, words.slice(heard.to, to)));
  heard = { id, to };
}

function foot({ now, jobs, queue, more, keeps, cost }) {
  const extra = queue.length - LONG;
  const items = [
    ...(now ? [{ word: tr("Now"), ...now }] : []),
    ...jobs.map((job) => ({ word: tr("Also"), ...job })),
    ...queue
      .slice(0, LONG)
      .map((task, i) => ({ word: i ? tr("Then") : tr("Next"), ...task })),
    ...(extra > 0 ? [{ label: tr("and {n} more", { n: extra }) }] : []),
  ];
  fill($("queue"), items, ({ id, word, label, from }) =>
    h(
      "li",
      null,
      h("b", null, word),
      h("span", { dir: "auto", title: label }, label),
      from && h("small", null, tr("from {name}", { name: from })),
      id && cross(label, { task: id }),
    ),
  );
  $("more").hidden = !more;
  say(
    $("more"),
    more === 1 ? tr("1 more answer") : tr("{n} more answers", { n: more }),
  );
  say($("cost"), cost);
  $("keep").hidden = !keeps;
  $("sums").hidden = !more && !keeps && !cost;
  $("foot").hidden = $("sums").hidden && !$("queue").children.length;
}

let copied = 0;
let keyboard = 0;
app.onView((view) => {
  card.dataset.look = view.look;
  card.style.setProperty("--room", view.room + "px");
  say($("title"), view.title || tr("Isaac"));
  $("title").title = view.title;
  $("title").classList.toggle("wordmark", !view.title);
  steps(view);
  answer(view);
  say($("why"), view.notes.join(" "));
  $("why").hidden = !view.notes.length;
  foot(view);
  copy.hidden = pin.hidden = !view.text;
  pin.setAttribute("aria-pressed", String(view.pinned));
  pin.title = view.pinned
    ? tr("Unpin")
    : view.canPin
      ? tr("Pin: keep this when the next answer comes")
      : tr("Three answers are pinned already");
  pin.disabled = !view.pinned && !view.canPin;
  if (view.copied > copied) {
    copy.classList.add("did");
    copy.replaceChildren(draw("check"));
    say($("live"), tr("Copied"));
    setTimeout(() => {
      copy.classList.remove("did");
      copy.replaceChildren(draw("copy"));
      say($("live"), "");
    }, 1500);
  }
  if (view.keyboard > keyboard) $("body").focus();
  ({ copied, keyboard } = view);
  fit();
});

document.onclick = (event) => {
  if (event.detail > 0) app.tell("done");
};
document.onkeydown = (event) => {
  if (event.key === "Escape") app.tell("close");
  if (event.key === "F6") app.tell("bar");
};
