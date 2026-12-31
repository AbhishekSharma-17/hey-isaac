// The search above the list of sections. It reads the pages themselves, drawn out of
// sight, so whatever is added to a page can be found without a word here.

/** Other words people use for what stands on a page. */
const alsoCalled = {
  ai: tr("model provider key API"),
  memory: tr("facts instructions prompt"),
  playbooks: tr("workflow instructions rules job"),
  recordings: tr("record macro automation repeat replay"),
  voice: tr(
    "microphone speech language listen model local cloud provider Whisper Nemotron ElevenLabs OpenRouter light standard memory",
  ),
  shortcuts: tr("keyboard keys hotkey"),
  commands: tr(
    "allow ask hands-free autonomy terminal browser other programs agent MCP connect Claude Code Codex",
  ),
  passwords: tr("login sign in vault keychain Touch ID"),
  costs: tr("money spending limit usage"),
  privacy: tr("access data history delete"),
  look: tr("theme color dark light cursor appearance"),
};

const bare = (text) => text.replace(/\s+/g, " ").trim();
/** The name of a row, without the small text that explains it. */
const nameOf = (node) =>
  bare(
    [...node.childNodes]
      .filter((part) => part.nodeName !== "SMALL")
      .map((part) => part.textContent)
      .join(" "),
  );
/** Everything on a page that one could look for: { title, under, words, node }. */
function rowsOf(root) {
  const rows = [];
  for (const section of root.querySelectorAll(".group")) {
    const under = nameOf(section.querySelector(":scope > h2") ?? h("h2"));
    const about = section.querySelector(":scope > .note")?.textContent ?? "";
    if (under)
      rows.push({ title: under, under: "", words: about, node: section });
    for (const node of section.querySelectorAll(
      ".ln, .md, .fieldset, .after > button",
    )) {
      const name = node.querySelector(":scope > :is(div, span, label, .name)");
      const title = nameOf(node.matches(".after > *") ? node : (name ?? node));
      if (title && title !== under)
        rows.push({ title, under, words: node.textContent, node });
    }
  }
  return rows;
}

let turnOfSearch = 0;
let index = [];
async function readPages() {
  const pages = Object.entries(names).map(async ([page, title]) => {
    const own = { page, title, under: "", words: alsoCalled[page] };
    try {
      const { nodes } = await order[page]();
      const rows = rowsOf(h("div", null, ...nodes.filter(Boolean)));
      return [own, ...rows.map(({ node, ...row }) => ({ page, ...row }))];
    } catch {
      return [own]; // the page itself says what is wrong
    }
  });
  index = (await Promise.all(pages)).flat();
}

/** The best first: the name is it, begins with it, has it, has all words, or only its text does. */
function search(asked) {
  const query = bare(asked).toLowerCase();
  const parts = query.split(" ");
  const has = (text) => parts.every((part) => text.includes(part));
  const rank = ({ title, under, words }) => {
    const name = title.toLowerCase();
    if (name === query) return -1;
    if (name.startsWith(query)) return 0;
    if (name.includes(query)) return 1;
    if (has(name)) return 2;
    return has(`${name} ${under} ${words}`.toLowerCase()) ? 3 : 4;
  };
  return index
    .map((row) => ({ ...row, rank: rank(row) }))
    .filter((row) => row.rank < 4)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 30);
}

/** Opens the page and shows the place on it. */
async function openHit({ page, title, under }) {
  await go(page);
  if (current.name !== page) return; // they kept editing
  const row = rowsOf($("content")).find(
    (r) => r.title === title && r.under === under,
  );
  if (!row) return;
  const { node } = row;
  node.scrollIntoView({ block: "center" });
  node.classList.add("found");
  node.onanimationend = () => node.classList.remove("found");
  const control = "button:not(:disabled), input, select, textarea";
  (node.matches(control) ? node : node.querySelector(control))?.focus({
    preventScroll: true,
  });
}

async function showHits() {
  const mine = ++turnOfSearch;
  const query = $("search").value;
  const isAsked = !!query.trim();
  if (isAsked && !index.length) await readPages();
  if (mine !== turnOfSearch) return;
  $("nav").hidden = isAsked;
  $("hits").hidden = !isAsked;
  const hits = isAsked ? search(query) : [];
  $("hits").replaceChildren(
    ...hits.map((hit) =>
      h(
        "button",
        { onclick: () => openHit(hit) },
        h("span", null, hit.title),
        h(
          "small",
          null,
          [hit.title !== names[hit.page] && names[hit.page], hit.under]
            .filter(Boolean)
            .join(" › "),
        ),
      ),
    ),
    h(
      "p.note",
      { role: "status" },
      hits.length || !isAsked ? "" : tr("Nothing found."),
    ),
  );
}

$("search").placeholder = tr("Search");
$("search").setAttribute("aria-label", tr("Search the settings"));
$("search").oninput = showHits;
// Read again each time, because settings and connections change.
$("search").onfocus = () => readPages().then(showHits);
$("search").parentNode.prepend(draw("search"));
$("side").onkeydown = (event) => {
  const list = [$("search"), ...$("hits").querySelectorAll("button")];
  const at = list.indexOf(document.activeElement);
  if (at < 0 || $("hits").hidden) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    event.preventDefault();
    list[Math.min(Math.max(at + step, 0), list.length - 1)].focus();
  } else if (event.key === "Enter" && at === 0) list[1]?.click();
};
addEventListener("keydown", (event) => {
  if (event.key !== "f" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  $("search").select();
  $("search").focus();
});
