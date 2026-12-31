// What is really on the screen, read fresh right before the gate decides. None
// of it comes from a model.
const { fault, later, within } = require("./faults");
const {
  appKind,
  costs,
  grave,
  isBox,
  isBrowser,
  isShort,
  money,
  passive,
  total,
} = require("./risk");

const { isOfferList } = require("../sign-in");

const readMs = 8000;
const middle = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
const holds = (box, { x, y }) =>
  x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
/** The smallest control at a place: what a click there means. */
const controlAt = (controls, at) =>
  controls
    .filter((c) => holds(c, at))
    .toSorted((a, b) => a.w * a.h - b.w * b.h)[0];
/**
 * Where to let go in a window: the middle of its largest part that nothing covers,
 * or null. above: what lies on top of it.
 */
function freePlace(win, above) {
  const away = (b, { x, y }) =>
    Math.hypot(
      Math.max(b.x - x, 0, x - b.x - b.w),
      Math.max(b.y - y, 0, y - b.y - b.h),
    );
  const [steps, enough] = [20, 30]; // enough: points around it
  const centre = middle(win);
  let best = { room: enough };
  for (let i = 1; i < steps; i++)
    for (let j = 1; j < steps; j++) {
      const at = {
        x: Math.round(win.x + (win.w * i) / steps),
        y: Math.round(win.y + (win.h * j) / steps),
      };
      const room =
        Math.min(
          at.x - win.x,
          win.x + win.w - at.x,
          at.y - win.y,
          win.y + win.h - at.y,
          ...above.map((b) => away(b, at)),
        ) -
        Math.hypot(at.x - centre.x, at.y - centre.y) / 1000;
      if (room > best.room) best = { room, at };
    }
  return best.at ?? null;
}
const aims = (step) => step.ref != null || step.words != null || step.x != null;

// macOS doesn't call every open or save window a dialog, but its buttons do.
const cancels =
  /^(?:cancel|abbrechen|annuler|cancelar|annulla|रद्द करें|取消|キャンセル)$/iu;
const answers =
  /^(?:ok|open|save|choose|replace|delete|move|upload|don['’]t save|discard|öffnen|sichern|speichern|auswählen|ersetzen|löschen|ouvrir|enregistrer|choisir|remplacer|supprimer|abrir|guardar|elegir|reemplazar|eliminar)…?$/iu;
/** In a page any form can have such buttons, and pages are judged by their own rules. */
const isDialog = ({ web, controls }) => {
  const has = (names) =>
    controls.some((c) => c.role === "button" && names.test(c.name ?? ""));
  return web !== "read" && has(cancels) && has(answers);
};

const missed = {
  gone: "I can’t find it on the screen any more.",
  several: "More than one thing fits, so I pressed nothing.",
  disagree:
    "The number, the words and the position don’t point to the same thing.",
  unsure: "I’m not sure where it is, so I pressed nothing.",
  offscreen: "It has to be scrolled into view first, with scroll.",
};

/**
 * mayLeave(pid, at, texts): false while they may hold a password (PWD-8). Then what
 * was read ends as “held_back”, which pauses the task. So nobody may catch that and
 * go on as if there was nothing to read.
 */
function createFacts({ computer, eyes, mayLeave = async () => true }) {
  /** pid: null if nobody knows the app, as with the clipboard. */
  async function letOut(pid, at, texts) {
    if (!(await mayLeave(pid, at, texts.filter(Boolean))))
      throw fault("held_back", "");
  }
  // With its usual limits `read` leaves out the end of a large window.
  const whole = { max: 1000, budgetMs: 2000, texts: true };
  /** Right after typing to Isaac its own window may be in front. Then the app behind it. */
  async function behindUs() {
    if (await within(readMs, computer.apps.front())) return null;
    const windows = await within(readMs, computer.windows.list());
    return windows.find((w) => !w.clear && w.layer === 0)?.pid ?? null;
  }
  async function readApp(pid) {
    try {
      const now = await within(readMs, computer.read(pid, whole));
      // null: the app doesn't say. Then it counts as a dialog.
      return now.window?.modal === null || isDialog(now)
        ? { ...now, window: { ...now.window, modal: true } }
        : now;
    } catch (error) {
      const behind =
        error?.code === "refused" && pid == null && (await behindUs());
      if (behind) return readApp(behind);
      if (error?.code !== "not_found") throw error;
      // Without a window there is still a menu, and keys such as “new window”.
      const app = await within(readMs, computer.apps.front());
      if (!app) throw error;
      return { app, window: null, controls: [], texts: [], complete: true };
    }
  }

  // null: no page. undefined: nobody could tell, which never counts as safe.
  const pageOf = (pid) =>
    within(readMs, computer.page.address(pid)).then(
      (page) => page?.url ?? null,
      () => undefined,
    );

  async function find(step, frameId) {
    const found = await within(readMs, eyes.find(step, frameId, "act"));
    if (!found.none) return found;
    const { ref } = found;
    throw Object.assign(fault(found.none, missed[found.none]), { ref });
  }

  // A control by its handle, or else the smallest one at that place.
  function controlOf(found, controls) {
    const byRef = found.ref && controls.find((c) => c.ref === found.ref);
    if (byRef) return byRef;
    if (found.ref) return { ref: found.ref, role: "", name: found.name ?? "" };
    return controlAt(controls, middle(found.place)) ?? null;
  }

  /**
   * Everything the gate needs to judge a step on the screen. `pid` keeps it in
   * the app it was decided for, also after a question took the front. `opened` is the
   * app that a step before this one, of the same reply, has put in front.
   */
  async function look(wanted) {
    const from = Date.now();
    const seen = await gather(wanted);
    const { app, window, page, controls, texts, link, file } = seen;
    await letOut(app.pid, from, [
      window.title,
      page,
      ...controls.flatMap((c) => [c.name, c.near, c.state?.value]),
      ...texts.map((t) => t.text),
      link?.url,
      file?.path,
    ]);
    return seen;
  }
  async function gather({ step, frameId, pid, opened }) {
    const seen = eyes.latest();
    const isShown = seen && seen.frameId === frameId;
    const meant = pid ?? opened ?? (isShown ? seen.app.pid : undefined);
    // The picture may show another app than the one that is in front by now.
    if (pid == null && meant != null) {
      const front = await within(readMs, computer.apps.front());
      if (front && front.pid !== meant)
        throw fault("not_in_front", "Look again.");
    }
    let [found, now, page] = await Promise.all([
      aims(step) ? find(step, frameId) : null,
      readApp(meant),
      pageOf(meant),
    ]);
    if (meant != null && now.app.pid !== meant) throw fault("not_in_front", "");
    // An app that was just opened is in front before it has a window.
    for (let i = 0; opened && !now.window && i < 8; i++) {
      await later(200);
      now = await readApp(meant);
    }
    // The Dock is there beside every app.
    if (found?.pid) {
      now = await readApp(found.pid);
      const isDock = appKind(String(now.app.bundle ?? ""), null) === "dock";
      page = isDock ? null : await pageOf(found.pid);
    }
    const id = String(now.app.bundle ?? now.app.id ?? "");
    const focused =
      now.controls
        .filter((c) => c.state?.focused)
        .toSorted((a, b) => isBox(b) - isBox(a))[0] ?? null;
    // An editor can have a terminal in its window.
    const kind = focused?.terminal ? "terminal" : appKind(id, page);
    const facts = {
      raw: now,
      app: {
        pid: now.app.pid,
        name: now.app.name || "this app",
        id,
        kind,
        isBrowser: isBrowser(id),
      },
      window: now.window ?? {},
      page,
      web: kind === "browser" || /^https?:/i.test(page ?? ""),
      controls: now.controls,
      texts: now.texts ?? [],
      complete: now.complete !== false,
      focused,
      place: found && middle(found.place),
      to: found?.to ? middle(found.to) : null, // the end of a drag
      by: found?.by,
      control: null,
      inside: [],
      link: null,
      file: null,
      around: aroundOf(now, focused),
    };
    if (!found) return facts;
    // What lies below that list isn't meant, and nobody can read what is in it.
    if (facts.app.isBrowser && (await isOffered(now.app.pid, facts.place)))
      return {
        ...facts,
        offered: true,
        inside: [step.words ?? found.name ?? ""],
      };
    const { name } = found;
    const control =
      controlOf(found, now.controls) ??
      // Words that were read on the picture itself, in an app that names nothing.
      (found.by === "words" && name
        ? { ...found.place, role: "", name }
        : null);
    // What is drawn on it, what Eyes read there and what the model saw. A page
    // can give a button a name that nobody sees.
    const inside = [
      ...(control
        ? facts.texts
            .filter((t) => holds(control, middle(t)))
            .map((t) => t.text)
        : []),
      found.name ?? "",
      step.words ?? "",
    ].filter((t) => t && t !== control?.name);
    const [link, file] = await Promise.all([
      linkOf(control, facts),
      fileOf(control, facts),
    ]);
    const around = aroundOf(now, control);
    const app = {
      ...facts.app,
      ...(control?.terminal && { kind: "terminal" }),
    };
    return { ...facts, app, control, inside, link, file, around };
  }

  /**
   * The window of another app that something is dragged into, and where to let go.
   * No model can aim there, because its picture shows other apps black.
   */
  async function dropIn(name, from) {
    const windows = await within(readMs, computer.windows.list());
    const shown = windows.filter((w) => !w.clear && !w.dock);
    const isMeant = (w) =>
      w.layer === 0 &&
      w.pid !== from &&
      w.app?.toLowerCase() === name.trim().toLowerCase();
    const n = shown.findIndex(isMeant);
    if (n < 0)
      throw fault(
        "failed",
        `${name} has no window on the screen. Open it and put both windows side by side with arrange_windows.`,
      );
    const place = freePlace(shown[n], shown.slice(0, n));
    if (!place)
      throw fault(
        "failed",
        `The window of ${name} is covered. Put both windows side by side with arrange_windows.`,
      );
    const { pid } = shown[n];
    const began = Date.now();
    const [now, page] = await Promise.all([readApp(pid), pageOf(pid)]);
    // An app can have several windows, and only one of them was read.
    if (now.app.pid !== pid || !now.window || !holds(now.window, place))
      throw fault("failed", `I can’t tell what is in that window of ${name}.`);
    if ((await eyes.permission(now.app.bundle || `process ${pid}`)) === "no")
      throw fault("refused", `You chose that I don’t look at ${name}.`);
    await letOut(pid, began, [
      now.window.title,
      page,
      ...now.controls.flatMap((c) => [c.name, c.near, c.state?.value]),
      ...(now.texts ?? []).map((t) => t.text),
    ]);
    const id = String(now.app.bundle ?? now.app.id ?? "");
    const isTerminal = now.controls.some((c) => c.terminal && holds(c, place));
    return {
      raw: now,
      page,
      place,
      controls: now.controls,
      app: {
        pid,
        id,
        name: now.app.name || name,
        kind: isTerminal ? "terminal" : appKind(id, page),
      },
    };
  }

  const isOffered = async (pid, at) =>
    (await within(readMs, computer.windows.list())).some(
      (w) => isOfferList(w, pid) && holds(w, at),
    );

  // What a row of the Finder stands for. No answer means that nobody knows.
  async function fileOf(control, { app }) {
    if (app.kind !== "files" || !control || isBox(control)) return null;
    const nobody = { path: null, kind: null };
    if (!control.ref) return nobody;
    const at = within(readMs, computer.links.fileAt(control.ref));
    return (await at.catch(() => null)) ?? nobody;
  }

  // The real address behind a link. { url: null }: a link that doesn't say.
  async function linkOf(control, { web }) {
    if (!control?.ref || isBox(control)) return null;
    const isLink = control.role === "link";
    if (!isLink && !web) return null;
    const url = await within(
      readMs,
      computer.links.addressAt(control.ref),
    ).catch(() => null);
    return isLink || url ? { url } : null;
  }

  /** The full text of a box of the app `pid`. Throws if it can't be read to its end. */
  async function textOf(ref, pid = null) {
    const from = Date.now();
    const { text, whole } = await within(
      readMs,
      computer.readText(ref, { max: 1_000_000 }),
    );
    if (whole === false)
      throw fault("failed", "The text is too long to show you all of it.");
    await letOut(pid, from, [text]);
    return text ?? "";
  }

  return { dropIn, letOut, look, readApp, pageOf, textOf };
}

// “You can delete this later.” only tells what is possible.
const isOffer = /(?<!\p{L})you (?:can|could)(?!\p{L}|['’]t| not)/iu;
const warns = (text) =>
  text
    .split(/(?<=[.!。！।])\s*/)
    .some(
      (sentence) =>
        /\S\s+\S|[^\x00-\u024f]/.test(sentence.trim()) &&
        !isOffer.test(sentence) &&
        (grave.test(sentence) ||
          costs(sentence).some((kind) => ["delete", "pay"].includes(kind))),
    );
/** What a control seems to answer: all of a dialog, or a question close to it. */
function aroundOf({ window, texts = [] }, control) {
  const near = (t) => {
    const { x, y } = middle(t);
    return (
      (/[?？؟]/.test(t.text) || warns(t.text)) &&
      y > control.y - 250 &&
      y < control.y + control.h + 12 &&
      x > control.x - 400 &&
      x < control.x + control.w + 400
    );
  };
  return texts
    .filter((t) => window?.modal || (control && near(t)))
    .map((t) => t.text);
}

/**
 * Two looks at a window differ. A look that ran out of time ends somewhere else
 * each time, so then only what both of them reached is compared.
 */
function differs(a, b) {
  const ranOut = ({ raw }) => ["time", "slow"].includes(raw.why);
  const whole = !ranOut(a) && !ranOut(b);
  const upTo = (key) =>
    whole
      ? Infinity
      : Math.min(a.raw[key]?.length ?? 0, b.raw[key]?.length ?? 0);
  const [controls, texts] = [upTo("controls"), upTo("texts")];
  return print(a, controls, texts) !== print(b, controls, texts);
}
const print = ({ raw: { app, window, controls, texts }, page }, most, words) =>
  JSON.stringify([
    app.pid,
    window?.title,
    window?.modal,
    page,
    controls
      .slice(0, most)
      .map((c) => [c.role, c.name, c.filled, c.state, c.x, c.y]),
    texts?.slice(0, words).map((t) => [t.text, t.x, t.y]),
  ]);

// `elsewhere`: in a page of another site inside this one, which nobody named.
const isSearch = (c) =>
  !c?.elsewhere &&
  (c?.role === "search box" ||
    (isBox(c) &&
      /\b(?:search|suche|rechercher|buscar|cerca)\b|搜索|検索|검색|खोज/iu.test(
        c.name,
      )));

// A page could name one of its own boxes like the address bar. So it must also
// be where no page can draw: at the very top of the window.
const inToolbar = (c, { app, window }) =>
  app.isBrowser && !!c && middle(c).y <= (window.y ?? 0) + 75;
/**
 * A tab, a bookmark or another title in the browser's own part of its window. A press
 * only opens that page, also if it is called “Buy iPhone 17”. No page can draw there.
 */
function isTitle(c, { app, window, raw }) {
  const pages = (raw.webAreas ?? []).filter((a) => a.w > 0 && a.h > 0);
  if (!app.isBrowser || !c || !pages.length || window.modal) return false;
  if (pages.some((page) => holds(page, middle(c)))) return false;
  const opens = ["button", "link"].includes(c.role) && !isShort(c.name);
  return passive.includes(c.role) || opens;
}
function isAddressBar(c, facts) {
  return (
    inToolbar(c, facts) &&
    isBox(c) &&
    /address and search|smart search|enter address|search or enter|adress- und|adresse et|barra de direcciones/i.test(
      c.name,
    )
  );
}

/** The boxes whose words would go out: not passwords, not the browser's own. */
const messageBoxes = (facts) =>
  facts.controls.filter(
    (c) =>
      isBox(c) &&
      c.role !== "password box" &&
      c.filled !== false &&
      !isAddressBar(c, facts),
  );

// What stands beside a word, on the same line.
const sameLine = (a, b) =>
  Math.abs(middle(a).y - middle(b).y) <= Math.max(6, Math.min(a.h, b.h) / 2);
function beside(texts, one, after) {
  return texts
    .filter(
      (t) =>
        t !== one && sameLine(t, one) && (after ? t.x > one.x : t.x < one.x),
    )
    .toSorted((a, b) => Math.abs(a.x - one.x) - Math.abs(b.x - one.x))[0];
}
const about =
  /(?<!\p{L})(?:deliver(?:y|ed)?|ship(?:ping)?|address|quantity|qty|item|product|recipient|payee|card|liefer\w*|menge|adresse|livraison|quantité)(?!\p{L})/iu;

/** Amounts, items and addresses as they stand on the screen (SAF-4). */
function receiptFrom(texts) {
  const rows = texts.flatMap((t) => {
    if (money.test(t.text)) {
      const label = beside(texts, t, false)?.text;
      return [
        {
          label: label ?? "Amount",
          value: t.text,
          first: total.test(label ?? t.text),
        },
      ];
    }
    if (!about.test(t.text)) return [];
    const value = beside(texts, t, true)?.text;
    return value && !money.test(value) ? [{ label: t.text, value }] : [];
  });
  return rows
    .toSorted((a, b) => !!b.first - !!a.first)
    .slice(0, 12)
    .map(({ label, value }) => ({ label: label.slice(0, 80), value }));
}

module.exports = {
  holds,
  aims,
  controlAt,
  createFacts,
  differs,
  inToolbar,
  isAddressBar,
  isSearch,
  isTitle,
  messageBoxes,
  middle,
  receiptFrom,
};
