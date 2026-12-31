// The page of a card. It shows the view it gets. Its buttons copy, pin, close
// and turn to the next answer. None of them can approve or start anything.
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

function steps({ steps }) {
  const list = $("steps");
  list.hidden = !steps.length;
  steps.forEach((step, i) => {
    const key = JSON.stringify(step);
    if (list.children[i]?.said === key) return;
    const { circle, words } = STATUS[step.status];
    const isOff = ["failed", "skipped"].includes(step.status);
    const node = h(
      `li.${step.status}`,
      step.status === "doing" && { "aria-current": "step" },
      h("span.st" + (circle && "." + circle)),
      h(
        "span",
        { dir: "auto" },
        step.label,
        words && h(isOff ? "small" : "span.sr", null, ` ${words}`),
      ),
    );
    node.said = key;
    if (list.children[i]) list.children[i].replaceWith(node);
    else list.append(node);
  });
  while (list.children.length > steps.length) list.lastChild.remove();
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

function foot({ jobs, queue, more, keeps, cost }) {
  const line = (word, { label, from }) =>
    h(
      "li",
      null,
      h("b", null, word),
      h("span", { dir: "auto", title: label }, label),
      from && h("small", null, tr("from {name}", { name: from })),
    );
  const extra = queue.length - LONG;
  $("queue").replaceChildren(
    ...jobs.map((job) => line(tr("Also"), job)),
    ...queue
      .slice(0, LONG)
      .map((task, i) => line(i ? tr("Then") : tr("Next"), task)),
    ...(extra > 0
      ? [h("li", null, h("b"), tr("and {n} more", { n: extra }))]
      : []),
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
