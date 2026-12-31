// Which question does this step on the screen need? Each function looks at facts
// and answers with { kinds, target, content, … }. No kinds: no question.
// What the model says about its own step is added later, and can only add.
const {
  isEngine,
  linkAddress,
  looksLikeAddress,
  mayOpen,
  misleads,
  siteOf,
  spacedAddress,
  webAddress,
} = require("./address");
const {
  inToolbar,
  isAddressBar,
  isSearch,
  isTitle,
  messageBoxes,
} = require("./facts");
const { fault, within } = require("./faults");
const { createKeyJudge, lineBreak } = require("./judge-keys");
const { createOutgoing } = require("./outgoing");
const { visible } = require("./question");
const {
  doubtful,
  isBox,
  isHarmless,
  disguised,
  pressRisks,
  risks,
} = require("./risk");
const { said } = require("./words");

const quote = (name) => `“${visible(name)}”`;
const nameOf = (c) =>
  c?.name ||
  (c?.near ? `the ${c.role || "button"} next to ${c.near}` : "") ||
  "something without a name";
const none = { kinds: [] };

const searchButton =
  /^(?:search|go|find|suchen?|rechercher|buscar|cerca|搜索|検索|검색|खोजें)$/i;
const pasteItem =
  /^(?:paste|einsetzen|einfügen|coller|pegar|incolla|colar|粘贴|貼上|ペースト|붙여넣기)/i;
/** Also “Print”: a PDF is a copy too. */
const copyName =
  /(?<!\p{L})(?:copy|cut|copier|couper|copiar|cortar|recortar|copia|taglia|kopier\p{L}*|kopiëren|knippen|ausschneiden|kopyala|kopiuj|wytnij|скопировать|копировать|вырезать|print|drucken|imprimer|imprimir|stampa|afdrukken)(?!\p{L})|复制|複製|拷贝|剪切|剪下|コピー|切り取り|복사|잘라|कॉपी|काट/iu;
// “Paste and Go” opens what is on the clipboard.
const pasteAndGo = /\b(?:go|search)\b|öffnen|suchen|ouvrir|accéder|ir a/i;
const openItem = /^(?:open|öffnen|ouvrir|abrir|apri)/i;
const sharing = /share|air ?drop|teilen|partager|compartir|condividi/i;
const scripts = /^(?:services|scripts?|automation|dienste)$/i;
// These would press a key, or steer the terminal, instead of being written.
const steering = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/;
const bin = /trash|\bbin\b|papierkorb|corbeille|papelera|cestino/i;
const emptiesBin =
  /^(?:empty (?:the )?(?:bin|trash)|empty|papierkorb (?:ent)?leeren|vider la corbeille|vaciar (?:la )?papelera|svuota (?:il )?cestino)(?:…|\.\.\.)?$/i;
const passwordApps =
  /password|agilebits|bitwarden|dashlane|lastpass|keepass|keychain|proton\.pass|enpass|nordpass|strongbox/i;

const isCopy = (name) => copyName.test(name);
const isPaste = (name) => pasteItem.test(name.trim());
const withoutHash = (url) => String(url).replace(/#.*$/, "");
/** A long name of a link to another site is a headline, as in search results. */
const isHeadline = (name) => name.split(/\s+/).length > 6;
const leadsAway = ({ page, link }) => {
  const [here, there] = [webAddress(page), linkAddress(link.url)];
  return !!here && siteOf(here) !== siteOf(there);
};

const addressQuestion = (url) => ({
  kinds: ["address"],
  target: url.host,
  content: url.href,
});

/**
 * me, about this task: own (the user's sentences), facts (their memory),
 * knows(url): they named or opened that site, strange(facts): Isaac wrote words
 * on this page that aren't the user's, attached(facts): the rows that name the
 * files that would go along.
 * isWatching(): a login was just filled in, so its password may be on a page (PWD-8).
 */
function createJudge({ textOf, letOut, computer, isWatching = () => false }) {
  const { sent, submit } = createOutgoing({ textOf });

  /** Until then nothing goes from a page to where nobody searches for it. */
  function keepInside({ app, web }) {
    if (isWatching() && (app.isBrowser || web))
      throw fault(
        "refused",
        "A login was just filled in, so Isaac copies nothing out of the browser for 2 minutes. It also prints nothing and uses no menus there.",
      );
  }

  /** -> the app that it was copied from, if anybody knows. */
  async function notSecret() {
    const { secret, copiedFrom } = await computer.clipboard.info();
    // “Nobody knows” doesn't mean that it is no secret (ACT-9).
    if (secret !== false || passwordApps.test(copiedFrom ?? ""))
      throw fault(
        "refused",
        "The clipboard holds something secret, so I leave it alone.",
      );
    return copiedFrom;
  }

  /**
   * Nothing is gone yet: the Finder shows its own question first, and Isaac asks
   * before it answers that one. So the user is asked once, at the end.
   */
  const onlyOpensQuestion = async (name, { app, window }) =>
    ["dock", "files"].includes(app.kind) &&
    !window?.modal &&
    emptiesBin.test(name.trim()) &&
    (await finderAsks());
  const finderAsks = () =>
    within(2000, Promise.resolve(computer.files.binAsks?.()), false).then(
      (asks) => asks === true,
      () => false,
    );

  // An address, or words for the browser's own search, typed at the very top.
  function typedAddress(typed, me) {
    const text = spacedAddress(typed);
    if (!looksLikeAddress(text))
      // The browser's own search engine gets it, and nobody else.
      return !text.trim() || me.spoken.length
        ? none
        : { kinds: ["send"], target: "your search engine", content: text };
    const url = webAddress(text);
    if (!url)
      throw fault("refused", "Isaac opens only http and https addresses.");
    return mayOpen(url, me) ? none : addressQuestion(url);
  }

  const { keys, paste, prompts } = createKeyJudge({
    computer,
    finderAsks,
    isCopy,
    isWatching,
    keepInside,
    letOut,
    press,
    nameOf,
    notSecret,
    quote,
    sent,
    submit,
    textOf,
    typedAddress,
  });

  /** SAF-5 for links: the real address counts and not the visible words. */
  function link({ link: { url: raw }, control, inside, app, page }, me) {
    const url = linkAddress(raw);
    if (!url)
      return {
        kinds: ["address"],
        target: quote(nameOf(control)),
        content: raw ?? "I can’t read where this link leads.",
      };
    // Google shows the address of a result and sends the click through its own.
    const here = webAddress(page);
    const isResult = !!here && isEngine(here) && siteOf(here) === siteOf(url);
    const lies =
      !isResult && [control.name, ...inside].some((n) => misleads(n, url));
    // A link in a terminal is some command's output and not an app's own.
    return (lies || app.kind === "terminal") && !mayOpen(url, me)
      ? addressQuestion(url)
      : none;
  }

  /** A line in the browser's list below a box. On a page with a password box it signs in. */
  const offered = ({ controls, page, inside: [name] }) =>
    controls.some((c) => c.role === "password box")
      ? {
          kinds: ["password"],
          target: page ?? "",
          voice: true,
          sure: true,
          content: name
            ? `Choose ${quote(name)} in the browser’s list of saved logins.`
            : "Choose this in the browser’s list of saved logins.",
        }
      : { ...none, sure: true };

  async function press({ facts, me, step }) {
    const { control, file, inside, app, web } = facts;
    if (facts.offered) return offered(facts);
    if (control?.state?.disabled) throw fault("disabled", "");
    const name = control?.name ?? "";
    const target = quote(nameOf(control));
    const base = {
      target,
      content:
        name || control?.near
          ? `Press ${target}.`
          : "I can’t read what this button does. Look at it first.",
      undo: app.kind === "files",
    };
    const opensMenu = step.action === "right_click";
    if (!opensMenu && (await onlyOpensQuestion(name, facts)))
      return { ...none, sure: true };
    if (app.kind === "dock") {
      if (!name) throw fault("unsure", "I can’t tell what this is.");
      // Its icons only open something. Of their menus, “Empty Bin” deletes.
      const isFree = control.role !== "menu item" || /\bdock\b/i.test(name);
      return {
        ...base,
        kinds: isFree || opensMenu ? [] : risks(name),
        sure: true,
      };
    }
    // A page's own menu, such as the one with “Sign out”, is no way out of the browser.
    const inMenu =
      opensMenu || (control?.role === "menu item" && !control.inPage);
    if (inMenu || [name, ...inside].some(isCopy)) keepInside(facts);
    if (opensMenu) return none;
    // The menu of a right click offers the same as the one at the top.
    let foreign = false;
    if (control?.role === "menu item" || (!web && isPaste(name))) {
      const chosen = await item([...inside, name], facts, me, base);
      if (chosen.kinds.length)
        return { ...chosen, kinds: [...chosen.kinds, ...pressRisks(facts)] };
      foreign = chosen.foreign;
    }
    if (step.action === "double_click" && app.kind === "files")
      // Its name can hide how it ends, so only the computer's own answer counts.
      return isBox(control) || ["folder", "document"].includes(file?.kind)
        ? none
        : {
            ...base,
            kinds: ["run"],
            content: `Open ${target}. It could be a program.`,
            receipt: file?.path ? [{ label: "File", value: file.path }] : [],
          };

    if (isTitle(control, facts)) return none;
    // The model may know that it sends something, such as a button with an arrow.
    const known = pressRisks(facts);
    const kinds = [...known, ...(step.effect === "send" ? ["send"] : [])];
    // Of a recorded step often nobody knows what it does (REC-7).
    if (!kinds.length && step.effect === "unclear" && !isHarmless(control))
      kinds.push("unclear");
    // “javascript:” is a button that only looks like a link.
    if (facts.link && !/^javascript:/i.test(facts.link.url ?? "")) {
      const where = link(facts, me);
      if (where.kinds.length)
        return {
          ...where,
          kinds: [...where.kinds, ...kinds.filter((k) => k !== "unclear")],
        };
      // Only a real link to another page does nothing else than open it.
      const leaves =
        withoutHash(facts.link.url) !== withoutHash(facts.page ?? "");
      const away = leadsAway(facts);
      if (control.role === "link" && leaves && (away || !me.strange(facts))) {
        const skip =
          away && isHeadline(name)
            ? ["unclear", "send", "share", "run", "record", "move"]
            : ["unclear"];
        // “Buy the iPhone 17 Pro - Croma” among search results only opens the shop.
        const here = webAddress(facts.page);
        const isResult = isHeadline(name) && !!here && isEngine(here);
        if (isResult) skip.push("pay", "delete", "accept");
        return {
          ...base,
          kinds: [
            ...kinds.filter((k) => !skip.includes(k)),
            ...([name, ...inside].some(disguised) ? ["unclear"] : []),
          ],
        };
      }
    }
    if (web && !isBox(control)) {
      const searches = messageBoxes(facts).filter(isSearch);
      const form =
        searchButton.test(name.trim()) && searches.length
          ? await submit(facts, me, searches)
          : none;
      // A page's button can send off a form whatever it is called.
      const strange = me.strange(facts) && !inToolbar(control, facts);
      if (form.kinds.length || strange)
        return {
          ...base,
          ...(await sent(facts, me, messageBoxes(facts))),
          kinds: ["send", ...kinds],
        };
    }
    if (
      kinds.includes("send") &&
      kinds.every((k) => ["send", "unclear"].includes(k))
    )
      return {
        ...base,
        ...(await sent(facts, me)),
        // Only the button's own name can say that it sends and does nothing else.
        ...(!known.includes("send") && { own: false }),
        kinds,
      };
    return { ...base, foreign, kinds };
  }

  async function fill({ step, facts, me }) {
    const box = facts.control ?? facts.focused;
    if (box?.role === "password box") throw fault("password", "");
    if (!isBox(box)) throw fault("failed", "This is not a text box.");
    if (box.state?.disabled) throw fault("disabled", "");
    if (steering.test(step.text))
      throw fault("refused", "Isaac types no control characters.");
    if (isAddressBar(box, facts)) return typedAddress(step.text, me);
    if (
      facts.app.kind === "terminal" &&
      (lineBreak.test(step.text) || (await prompts(facts)))
    )
      return {
        kinds: ["run"],
        target: facts.app.name,
        content: step.text,
      };
    return { ...none, foreign: !said(me.own, step.text) };
  }

  async function menu({ step, facts, me }) {
    keepInside(facts);
    const { path } = step.input;
    if (await onlyOpensQuestion(path.at(-1), facts))
      return { ...none, sure: true };
    const asked = await item(path, facts, me, {
      target: facts.app.name,
      content: `Choose ${path.map(quote).join(" > ")}.`,
      undo: facts.app.kind === "files",
    });
    const isKnown = asked.kinds.length || step.effect !== "unclear";
    return isKnown ? asked : { ...asked, kinds: ["unclear"] };
  }

  /**
   * An item of a menu. path: its name last, and before it what one chose on the
   * way there or what else is drawn on it. base: how the question calls it.
   */
  async function item(path, facts, me, base) {
    const last = path.at(-1);
    const inFiles = facts.app.kind === "files";
    const pastes = path.some(isPaste);
    const pasted = pastes
      ? await paste(
          facts,
          me,
          path.some((p) => pasteAndGo.test(p)),
        )
      : none;
    if (pasted.kinds.length) return pasted;
    const kinds = [
      ...path.slice(pastes ? 0 : -1).flatMap(risks),
      ...(doubtful(last) ? ["unclear"] : []),
      ...(path.some((p) => sharing.test(p)) ? ["share"] : []),
      ...(path.some((p) => scripts.test(p)) ||
      (inFiles && path.some((p) => openItem.test(p)))
        ? ["run"]
        : []),
    ];
    return kinds.length && kinds.every((k) => k === "send")
      ? { ...base, ...(await sent(facts, me)), kinds }
      : { ...base, foreign: pasted.foreign, kinds };
  }

  /** end: where the mouse lets go, in points of the screen. goal: another app's window that lies there. */
  function drag({ facts, end, goal: other }) {
    const under = (c) =>
      c.x <= end.x && end.x < c.x + c.w && c.y <= end.y && end.y < c.y + c.h;
    // This only takes an icon out of the Dock, or moves it there. No file is touched.
    if (facts.app.kind === "dock" && facts.control?.name)
      return {
        kinds: [],
        sure: true,
        target: "the Dock",
        content: `Drag ${quote(nameOf(facts.control))} in the Dock.`,
      };
    // Nobody read what lies there, so nobody here can tell what a drop does.
    if (!other && !under(facts.window))
      throw fault(
        "refused",
        "That is outside this window. To drag into another app, name it with to_app. Between two windows of one app, copy and paste instead.",
      );
    const { app, controls } = other ?? facts;
    const goal = controls.findLast(under);
    if (controls.some((c) => c.role === "password box" && under(c)))
      throw fault("password", "");
    const names = [facts.control?.name, goal?.name, ...facts.inside].filter(
      Boolean,
    );
    const inFiles = app.kind === "files";
    const to = goal?.name ? ` to ${quote(goal.name)}` : "";
    const into = other ? ` into ${app.name}` : "";
    // An app may send off what is dropped there. Only these surely keep it here.
    const isKept = ["files", "terminal", "editor"].includes(app.kind);
    return {
      kinds: [
        ...names.flatMap(risks),
        ...(names.some((n) => bin.test(n)) ? ["delete"] : []),
        ...(inFiles ? ["move"] : []),
        ...(app.kind === "terminal" ? ["run"] : []),
        ...(other && !isKept ? ["share"] : []),
      ],
      target: goal?.name ? quote(goal.name) : app.name,
      content: `Drag ${quote(nameOf(facts.control))}${into}${to}.`,
      undo: inFiles && !other,
    };
  }

  return {
    addressQuestion,
    drag,
    fill,
    keys,
    menu,
    notSecret,
    press,
    sent,
    typed: typedAddress,
  };
}

module.exports = { createJudge };
