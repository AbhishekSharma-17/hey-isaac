// The frame of Settings: the list on the left and one page at a time.
const order = {
  ai: aiPage,
  memory: memoryPage,
  playbooks: playbooksPage,
  recordings: recordingsPage,
  recording: recordingPage, // one of them, so it isn’t in the list on the left
  voice: voicePage,
  shortcuts: shortcutsPage,
  commands: commandsPage,
  passwords: passwordsPage,
  costs: costsPage,
  privacy: privacyPage,
  look: lookPage,
};
let info; // what start() of desk.js told
let current; // { name, page, args }
let isUnsaved = () => false; // isChanged of a page with a form

/** Opens a page. args go to its draw(), such as the playbook to edit. */
async function go(name, args, { focus = true } = {}) {
  if (isUnsaved() && !(await mayLeave())) return;
  isUnsaved = () => false;
  current = { name, args };
  notice("");
  await redraw();
  $("main").scrollTop = 0;
  if (focus) $("title").focus();
}
const mayLeave = () =>
  dialog(tr("Leave without saving?"), (close) => [
    h("p", null, tr("Your changes aren’t saved yet.")),
    h(
      ".ends",
      null,
      btn("sec", tr("Leave"), () => close(true)),
      btn("pri", tr("Keep editing"), () => close(false), { autofocus: true }),
    ),
  ]);

let turn = 0;
/** Draws the page again and puts the keyboard back where it was. */
async function redraw() {
  const mine = ++turn;
  const { name, args } = current;
  const [fresh, view] = [await ask("start"), order[name]];
  info = fresh;
  setFrame(info.platform);
  const { title, lead, nodes, before, tools, isChanged } = await view(args);
  if (mine !== turn) return; // another page was opened meanwhile
  isUnsaved = isChanged ?? (() => false);
  const id = document.activeElement?.id;
  $("title").textContent = title;
  $("lead").textContent = lead ?? "";
  $("lead").hidden = !lead;
  $("before").replaceChildren(...(before ? [before] : []));
  $("tools").replaceChildren(...(tools ? [tools] : []));
  $("content").replaceChildren(...nodes.filter(Boolean));
  const at = name === "recording" ? "recordings" : name;
  for (const node of $("nav").children)
    if (node.dataset.name === at) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  if (id && id !== document.activeElement?.id) $(id)?.focus();
}

// What another part or window changed. A form that is being filled in stays.
const shows = {
  playbooks: ["playbooks", "memory", "recordings"],
  active: ["playbooks"],
  draft: ["playbooks"],
  runs: ["costs", "playbooks", "memory", "recordings"],
  recordings: ["recordings", "recording", "playbooks"],
  picturesOfApps: ["privacy"],
  alwaysAllowed: ["commands"],
  shortcuts: ["shortcuts"],
  speechModel: ["voice"],
  models: ["ai", "voice", "privacy"],
};
isaac.onChange((key) => {
  const isOpen = $("content").contains(document.activeElement);
  const isBusy =
    document.querySelector("dialog, [aria-busy]") ||
    (isOpen &&
      /^(?:INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  if (shows[key]?.includes(current?.name) && !isUnsaved() && !isBusy) redraw();
});
isaac.onSection((name) => Object.hasOwn(order, name) && go(name));

const names = {
  ai: tr("AI"),
  memory: tr("Memory"),
  playbooks: tr("Playbooks"),
  recordings: tr("Recordings"),
  voice: tr("Voice"),
  shortcuts: tr("Shortcuts"),
  commands: tr("Permissions"),
  passwords: tr("Passwords"),
  costs: tr("Costs"),
  privacy: tr("Privacy"),
  look: tr("Look"),
};
// Line icons, drawn on 24 points and shown at 18.
const pictures = {
  ai: '<rect x="6.500" y="6.500" width="11" height="11" rx="2.500"/><path d="M10 3.500v3M14 3.500v3M10 17.500v3M14 17.500v3M3.500 10h3M3.500 14h3M17.500 10h3M17.500 14h3"/>',
  memory:
    '<path d="M7 3.750h8.500a2 2 0 0 1 2 2v14.500L12 16.500l-5.500 3.750V4.250a.5.5 0 0 1 .5-.5zM9.500 8h5M9.500 11.500h3.500"/>',
  playbooks:
    '<path d="M12 6.500C10.500 5 8 4.500 4 4.750v13C8 17.500 10.500 18 12 19.500c1.500-1.500 4-2 8-1.750v-13C16 4.500 13.500 5 12 6.500zM12 6.500v13"/>',
  recordings:
    '<circle cx="12" cy="12" r="8.250"/><circle cx="12" cy="12" r="3.250" fill="currentColor" stroke="none"/>',
  voice: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.500v3"/>',
  shortcuts:
    '<path d="M9 9V6.500A2.500 2.500 0 1 0 6.500 9zM15 9h2.500A2.500 2.500 0 1 0 15 6.500zM15 15v2.500a2.500 2.500 0 1 0 2.500-2.500zM9 15H6.500A2.500 2.500 0 1 0 9 17.500zM9 9h6v6H9z"/>',
  commands:
    '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m7 9.500 2.750 2.500L7 14.500M12.500 14.500h4"/>',
  passwords:
    '<circle cx="8" cy="15.500" r="4.250"/><path d="m11 12.500 8-8M15.750 7.750l2.750 2.750"/>',
  costs:
    '<rect x="3" y="5.500" width="18" height="13" rx="2.500"/><path d="M3 9.750h18M6.500 14.750h3.500"/>',
  privacy:
    '<rect x="5.500" y="10.500" width="13" height="9.500" rx="2.500"/><path d="M8.250 10.500V7.750a3.750 3.750 0 0 1 7.500 0v2.750"/>',
  look: '<circle cx="12" cy="12" r="8.250"/><path d="M12 3.750a8.250 8.250 0 0 1 0 16.500z" fill="currentColor"/>',
};
$("nav").append(
  ...Object.entries(names).map(([name, text]) => {
    const node = h(
      "button",
      { onclick: () => go(name) },
      icon(pictures[name]),
      text,
    );
    node.dataset.name = name;
    return node;
  }),
);
$("main").onscroll = ({ target }) =>
  target.parentNode.classList.toggle("under", target.scrollTop > 0);
const asked = location.hash.slice(1);
go(Object.hasOwn(order, asked) ? asked : "ai", undefined, {
  focus: false,
}).then(() => document.body.classList.add("ready"));
