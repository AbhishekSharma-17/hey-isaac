// The page of the bar. It shows the view it gets and tells what the user did.
// Only the text box and whether it is open belong to the page itself.
const $ = (id) => document.getElementById(id);
const pill = $("pill");
const text = $("text");
const WORDS = {
  ready: "",
  listening: tr("Listening"),
  thinking: tr("Thinking"),
  working: tr("Working…"),
  paused: tr("Paused"),
  asking: tr("Waiting for you"),
  error: tr("That didn’t work"),
};
const MIC = {
  user: tr("The microphone is off"),
  locked: tr("The microphone is off since the screen was locked"),
  other_app: tr("Another app is using the microphone"),
  no_permission: tr("Isaac may not use the microphone yet"),
  no_speech: tr("The speech program isn’t running"),
  error: tr("The microphone doesn’t work right now"),
};
const DOUBT = { ignore: tr("Ignore"), save: tr("Save") };
const DOUBLE = 600; // ms

let view = { look: "ready", mic: { on: false }, answers: [] };
let isOpen = false; // the text box, while Isaac is busy
let typedSince = null;
let pasted = false; // something in the box isn't the user's own typing
let last = { keyboard: 0, refused: 0 };
let kept = null; // the draft, while nobody but you may see it (SET-7)

$("i").append(glyph());
$("send").append(draw("send"));

// ---- Its size. The window is exactly as big as what is drawn, because a
// see-through edge would still catch clicks that belong to the app below.
let size = "";
function fit() {
  const isWide =
    view.look !== "ready" ||
    text.value ||
    document.activeElement === text ||
    view.answers.length ||
    view.doubt;
  pill.style.setProperty("--width", isWide ? "420px" : "280px");
  pill.style.setProperty("--room", screen.availHeight + "px");
  const now = [pill.offsetWidth, pill.offsetHeight];
  if (now.join() === size) return;
  size = now.join();
  app.tell("size", { width: now[0], height: now[1] });
}
new ResizeObserver(fit).observe(pill);

// ---- What it says
const say = (node, words) => {
  if (node.textContent !== words) node.textContent = words;
};
function status() {
  const { look, partial } = view;
  const isHearing = look === "listening" && !!partial;
  pill.classList.toggle("hearing", isHearing);
  pill.classList.toggle("heard", look === "listening" && !!view.heard);
  // Here the word itself matters. While it works, the step says it all.
  const isNamed = ["thinking", "paused", "asking", "error"].includes(look);
  // The reason often begins with the word that stands there already.
  const more = isNamed
    ? view.text.replace(/^(?:Paused|That didn’t work)[.:]?\s*/, "")
    : "";
  // A question or a reason is worth a line of its own, never cut off.
  const isApart = isNamed && look !== "thinking";
  say($("word"), isNamed ? WORDS[look] : "");
  say(
    $("now"),
    isApart
      ? ""
      : isNamed
        ? more
        : isHearing
          ? partial
          : view.text || WORDS[look],
  );
  say($("detail"), isApart ? more : "");
  $("detail").hidden = !isApart || !more;
  const label = [WORDS[look], isNamed ? more : view.text]
    .filter(Boolean)
    .join(" ");
  $("status").title = label;
  const end = /\p{P}$/u.test(label) ? " " : ". ";
  $("status").setAttribute("aria-label", label + end + tr("Type to Isaac"));
  if (look !== "listening") say($("live"), label);
}
/** Buttons stay the same nodes while nothing changes, or a click would be lost. */
let shownTools = "";
let pausedAt = 0;
function tools() {
  const { look, mic, count, others } = view;
  const isPaused = look === "paused";
  const isBusy = ["thinking", "working", "asking"].includes(look);
  const key = JSON.stringify([isPaused, isBusy, mic, count, others]);
  if (key === shownTools) return;
  if (isPaused && !shownTools.startsWith("[true")) pausedAt = Date.now();
  shownTools = key;
  const focused = document.activeElement?.dataset?.tool;
  const button = (tool, node) => {
    node.dataset.tool = tool;
    return node;
  };
  const icon = (tool, label, name, act, props) =>
    button(tool, round("tool", label, name, act, props));
  const steps = count && tr("{done} of {total}", count);
  const list = steps
    ? [
        steps,
        tr("{steps} steps done. Show them", { steps }),
        tr("Show the steps"),
      ]
    : others > 0 && [
        `+${others}`,
        others === 1
          ? tr("1 more task. Show the tasks")
          : tr("{n} more tasks. Show the tasks", { n: others }),
        tr("Show the tasks"),
      ];
  const micWords = mic.on
    ? tr("The microphone is on. Click to turn it off")
    : MIC[mic.reason ?? "user"];
  $("tools").replaceChildren(
    ...[
      list &&
        button(
          "steps",
          h(
            "button.count",
            {
              onclick: () => app.tell("steps"),
              "aria-label": list[1],
              title: list[2],
            },
            list[0],
          ),
        ),
      isBusy && icon("pause", tr("Pause"), "pause", () => app.tell("pause")),
      isPaused &&
        // It stands where Pause was. The second half of a double click isn't meant.
        icon("pause", tr("Go on"), "play", () => {
          if (Date.now() - pausedAt > DOUBLE) app.tell("resume");
        }),
      (isBusy || isPaused) &&
        icon("stop", tr("Stop"), "stop", () => app.tell("stop")),
      button(
        "mic",
        round(
          "voice",
          micWords,
          mic.on ? "mic" : "micOff",
          () => app.tell("mic", !view.mic.on),
          { "aria-pressed": String(mic.on), "aria-label": tr("Microphone") },
        ),
      ),
      icon("hide", tr("Close the bar"), "close", () => app.tell("hide")),
    ].filter(Boolean),
  );
  if (focused)
    (
      $("tools").querySelector(`[data-tool="${focused}"]`) ??
      $("tools").querySelector('[data-tool="mic"]')
    ).focus();
}
function answers() {
  const box = $("answers");
  const nodes = view.answers.map((a) => {
    const old = box.querySelector(`[data-id="${CSS.escape(a.id)}"]`);
    if (old?.said === JSON.stringify(a)) return old;
    const node =
      old ??
      h(
        ".short",
        { "data-id": a.id },
        h("div"),
        round("", tr("Close"), "close", () => app.tell("close", a.id)),
        h("small"),
      );
    node.said = JSON.stringify(a);
    node.firstChild.replaceChildren(
      ...answerNodes(a.text, h),
      ...a.notes.map((note) => h("p.why", null, note)),
    );
    node.lastChild.replaceChildren(
      ...[
        a.cost,
        a.keeps &&
          h(
            "button.link",
            { type: "button", onclick: () => app.tell("keep") },
            tr("Save the steps"),
          ),
      ].filter(Boolean),
    );
    node.lastChild.hidden = !a.cost && !a.keeps;
    return node;
  });
  for (const node of [...box.children])
    if (!nodes.includes(node)) node.remove();
  nodes.forEach((node, i) => {
    if (box.children[i] !== node) box.insertBefore(node, box.children[i]);
  });
  box.hidden = !nodes.length;
  for (const a of view.answers) if (a.ended) announce(a);
}
const announced = new Set();
function announce({ id, text, notes }) {
  const words = [plain(text), ...notes].filter(Boolean).join(". ");
  const key = id + words;
  if (announced.has(key)) return;
  announced.add(key);
  $("spoken").replaceChildren(h("p", null, words));
}
let shownDoubt = "";
function doubt() {
  const key = JSON.stringify(view.doubt ?? null);
  if (key === shownDoubt) return;
  shownDoubt = key;
  $("doubt").hidden = !view.doubt;
  if (!view.doubt) return $("doubt").replaceChildren();
  const { own } = view.doubt; // Isaac's question, not words of the user
  $("doubt").replaceChildren(
    h("p", { dir: "auto" }, own ? view.doubt.text : `“${view.doubt.text}”`),
    h(
      ".two",
      null,
      ...view.doubt.choices.map((choice) =>
        btn("sec", DOUBT[choice], () => app.tell("choose", choice)),
      ),
    ),
  );
  const ask = own ? "" : tr("What should I do with this?") + " ";
  say($("live"), ask + view.doubt.text);
}

// ---- Typing (ASK-3)
const isLong = () => length(text.value) > MOST_TYPED;
const tooLong = (n) =>
  tr(
    "This has {n} characters. Isaac takes up to {most} at once. Nothing was sent or cut off.",
    { n: n.toLocaleString("en"), most: MOST_TYPED.toLocaleString("en") },
  );
function trouble(words = "") {
  say($("trouble"), words);
  $("trouble").hidden = !words;
  if (words) text.setAttribute("aria-invalid", "true");
  else text.removeAttribute("aria-invalid");
}
function box() {
  pill.classList.toggle("open", isOpen || !!text.value || !!view.asks);
  const { mic, look } = view;
  const isStuck =
    !mic.on &&
    ["other_app", "no_permission", "no_speech", "error"].includes(mic.reason);
  text.placeholder = view.asks
    ? tr("Your answer")
    : look !== "ready"
      ? tr("Add or change something")
      : isStuck
        ? MIC[mic.reason]
        : tr("Ask Isaac…");
  $("send").hidden = !text.value.trim();
  pill.classList.toggle("typed", !$("send").hidden);
}
function changed() {
  typedSince = text.value ? (typedSince ?? Date.now()) : null;
  pasted &&= !!(text.value || kept);
  trouble(isLong() ? tooLong(length(text.value)) : "");
  box();
  fit();
  app.tell("draft", !!text.value);
}
function send() {
  if (!text.value.trim()) return;
  if (isLong()) return (trouble(tooLong(length(text.value))), fit());
  const startedAt = typedSince ?? Date.now();
  app.tell("typed", { text: text.value, startedAt, pasted });
  text.value = "";
  isOpen = false;
  changed();
}
text.oninput = ({ inputType }) => {
  pasted ||= /^insertFrom(?:Paste|Drop|Yank)/.test(inputType);
  changed();
};
$("ask").onsubmit = (event) => {
  event.preventDefault();
  send();
};
text.onkeydown = (event) => {
  // Enter also ends a word in Japanese and Chinese. That isn't "send".
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  if (!event.repeat) send();
};
// Too much at once is refused before it is in the box, so nothing is cut and
// what was typed before stays as it is.
function refuse(event, more) {
  const { selectionStart, selectionEnd, value } = text;
  const rest = value.slice(0, selectionStart) + value.slice(selectionEnd);
  const all = length(rest) + length(more);
  if (all <= MOST_TYPED) return;
  event.preventDefault();
  trouble(tooLong(all));
  fit();
}
text.onpaste = (event) =>
  refuse(event, event.clipboardData.getData("text/plain"));
text.ondrop = (event) =>
  refuse(event, event.dataTransfer.getData("text/plain"));

// ---- Keyboard and mouse
text.onfocus = fit;
text.onblur = () => {
  isOpen = false;
  box();
  fit();
};
function type() {
  isOpen = true;
  box();
  fit();
  text.focus();
}
$("status").onclick = () => {
  app.tell("keyboard");
  type();
};
document.onpointerdown = ({ target }) => {
  if (target.closest("#ask")) app.tell("keyboard");
};
// A click on a button isn't typing, so the app below gets the keyboard back.
// The same button pressed from the keyboard keeps it.
document.onclick = (event) => {
  if (event.detail > 0 && !event.target.closest("#ask, #status"))
    app.tell("done");
};
pill.onpointerenter = () => app.tell("hover", true);
pill.onpointerleave = () => app.tell("hover", false);
document.onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") app.tell("leave");
  if (event.key === "F6") app.tell("card");
};

app.onView((next) => {
  view = next;
  pill.dataset.look = view.look;
  status();
  tools();
  doubt();
  answers();
  const both = (...texts) => texts.filter(Boolean).join("\n");
  if (view.quiet && kept === null) {
    kept = text.value;
    text.value = "";
    changed();
  }
  if (!view.quiet && kept !== null) {
    text.value = both(kept, text.value);
    kept = null;
    changed();
  }
  if (view.refused.n > last.refused) {
    // Not taken, so the words come back, before anything typed since.
    if (view.quiet) kept = both(view.refused.text, kept);
    else text.value = both(view.refused.text, text.value);
    pasted ||= view.refused.pasted;
    changed();
    trouble(view.refused.why);
  }
  box();
  if (view.keyboard > last.keyboard) type();
  last = { keyboard: view.keyboard, refused: view.refused.n };
  fit();
});
