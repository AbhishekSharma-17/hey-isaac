// Eyes and Finder: what is on the screen, and where exactly. See parts.js for
// what the other parts may call.
const { mayShow } = require("../sign-in");
const areas = require("./areas");
const { isPrivatePage } = require("./private");
const { createSight, hold, isInPlace, within } = require("./sight");
const { createFinder, isUnmoved, none } = require("./find");
const { isSame, sameParts } = require("./compare");
const { toControl } = require("./control");

const MOST = 1000; // controls in one View, as many as one look can read
const KEPT = 8; // pictures of each place that an answer may still refer to
const browserMs = 30_000; // a page may still be loading
const NAMES = 30; // apps, and as many icons, in one View
const quick = 300; // ms for their names. They are an extra, so no picture waits longer
const ANSWERS = "picturesOfApps"; // in the store: { "com.example.app": "yes" | "no" }

const messages = {
  held_back: ["password", mayShow],
  no_permission: [
    "no_permission",
    "Isaac may not see the screen yet. Allow it in the system’s privacy settings.",
  ],
  refused: ["private", "A password manager or a protected window is open."],
  password: ["private", "I never read password boxes."],
  timeout: [
    "unchecked",
    "The app didn’t answer in time, so I can’t check it for passwords.",
  ],
  not_found: ["failed", "There is no open window to look at."],
  stale: ["failed", "This is no longer there. Look again."],
};
/** Any error as a Held. What went wrong inside never becomes a picture. */
function toHeld(error) {
  if (error.held) return { held: error.held, message: error.message };
  const [held, message] = messages[error.code] ?? [
    "failed",
    "I couldn’t look at the screen.",
  ];
  return { held, message };
}

/**
 * browser: Isaac's own, whose pages it blackens and finds things in by itself.
 * store: get(key) at once, and set(key, value), like `personal`.
 * mayLeave({ app, at, texts, picture }): of the logins. False: it could hold the
 * password that was just filled in, so it stays here.
 * pixels(picture) -> { width, height, data }, left out in the app.
 * displays() -> their bounds as Electron gives them, if a picture may show all of one.
 */
function createEyes({
  computer,
  gate,
  store,
  browser,
  mayLeave = async () => true,
  pixels,
  displays = () => [],
  limitMs = 10_000,
  settleMs = 150,
  answerMs = 90_000, // from when the question is shown. The gate itself gives up after 60 s
}) {
  const frames = new Map(); // frameId -> what was seen. Never on disk
  const unsaved = new Map(); // answers that the store didn't take, until Isaac ends
  const asking = new Map();
  let count = 0;
  let newest = null;
  let newestPage = null; // the last View of Isaac's own browser
  let line = Promise.resolve();

  // An app without an id of its own is known only as long as it runs.
  const idOf = ({ bundle, pid }) => bundle || `process ${pid}`;
  function permission(id) {
    const saved = store.get(ANSWERS) ?? {};
    const answer = Object.hasOwn(saved, id) ? saved[id] : unsaved.get(id);
    return ["yes", "no"].includes(answer) ? answer : "ask";
  }
  const sight = createSight({
    computer,
    limitMs,
    settleMs,
    mayLeave,
    displays: () =>
      displays().map(({ x, y, width, height }) => ({
        x,
        y,
        w: width,
        h: height,
      })),
    permission: (app) => permission(idOf(app)),
  });

  let saving = Promise.resolve();
  /** One after another, or the second would overwrite the first. */
  function remember(app, answer) {
    const id = idOf(app);
    unsaved.set(id, answer);
    if (!app.bundle) return;
    const save = async () =>
      store.set(ANSWERS, { ...store.get(ANSWERS), [id]: answer });
    saving = saving
      .then(() => within(limitMs, save()))
      // From here on only the store counts, so that a change in Settings works at once.
      .then((done) => done?.ok && unsaved.delete(id))
      .catch(() => {});
    return saving;
  }
  /** The gate shows one question after the other, so this one may have to wait. */
  function answerTo(question) {
    const shown = Promise.withResolvers();
    const off = gate.on("ask", ({ kind, content }) => {
      if (kind === question.kind && content === question.content)
        shown.resolve();
    });
    const answer = gate.ask(question);
    const late = shown.promise.then(() => within(answerMs, answer));
    return Promise.race([answer, late]).finally(off);
  }
  /** One question per app, however many are waiting for it. */
  function ask(app) {
    const id = idOf(app);
    if (!asking.has(id)) {
      const name = app.name || "this app";
      const question = {
        kind: "share_pictures",
        app: name,
        target: name,
        content: `I can’t check ${name} for passwords. Share pictures of it?`,
        receipt: [],
      };
      const answered = answerTo(question)
        .then(async ({ answer, by }) => {
          if (by !== "nobody") await remember(app, answer);
          return answer === "yes";
        })
        .catch(() => false)
        .finally(() => asking.delete(id));
      asking.set(id, answered);
    }
    return asking.get(id);
  }

  /** The browser works beside the screen, so neither uses up the other's. */
  function keep(frameId, frame) {
    frames.set(frameId, frame);
    const alike = [...frames].filter(
      ([, f]) => !f.inBrowser === !frame.inBrowser,
    );
    if (alike.length > KEPT) frames.delete(alike[0][0]);
  }

  function publish(shot) {
    const { app, window, page, at, picture, width, height, area } = shot;
    // The computer cuts the picture where the display ends.
    const shown = shot.controls.flatMap((c) => {
      const part = c.role === "menu item" ? c : areas.partIn(c, area);
      return part ? [{ ...c, ...part }] : [];
    });
    const controls = shown.slice(0, MOST);
    const view = {
      frameId: ++count,
      at,
      picture,
      width,
      height,
      area,
      app: { pid: app.pid, name: app.name ?? "", id: app.bundle ?? "" },
      window: window.title ?? "",
      ...(page && { page }),
      where: "screen",
      controls: controls.map((c, i) => toControl(c, i, shot)),
      complete: shown.length <= MOST,
      ...beside(shot),
    };
    newest = { ...shot, frameId: count, controls, shown, view };
    keep(count, newest);
    return view;
  }

  let around = { apps: [], icons: [] }; // as they were a moment ago
  let iconsAt = -Infinity;
  async function lookAround() {
    const apps = (await computer.apps.list()).filter((a) => a.pid && a.name);
    around = { ...around, apps };
    // They hardly ever change, and to ask every app for its own takes 0.2 s.
    if (!computer.supports?.("icons.list") || Date.now() < iconsAt + 10_000)
      return;
    iconsAt = Date.now();
    around = { ...around, icons: await computer.icons.list() };
  }
  /** What else is open, and Isaac's own browser, which is in no picture. */
  function beside({ app, others }) {
    const name = (a) => a.name;
    const apps = around.apps
      .filter((a) => a.pid !== app.pid)
      .map(({ pid, name }) => {
        const seen = others.find((o) => o.app.pid === pid);
        return { name, ...(seen && { window: seen.title || name }) };
      })
      .toSorted((a, b) => !a.window - !b.window)
      .slice(0, NAMES);
    const icons = [...new Set(around.icons.map(name).filter(Boolean))];
    const own = browser?.shown();
    const page = own && !isPrivatePage(own.page) ? own.page : null;
    return {
      ...(apps.length && { apps }),
      ...(icons.length && { icons: icons.slice(0, NAMES) }),
      ...(own && {
        own: { title: page ? own.title : "", ...(page && { page }) },
      }),
    };
  }

  /** One after another, so that the highest number is always the newest picture. */
  function takeTurn() {
    const turn = line.then(async () => {
      try {
        const names = lookAround().catch(() => {});
        const shot = await within(limitMs, sight.picture());
        await within(quick, names).catch(() => {});
        return { view: publish(shot) };
      } catch (error) {
        // Nobody knows what the screen shows now, so no position counts any more.
        newest = null;
        return { held: toHeld(error), ask: error.ask };
      }
    });
    line = turn;
    return turn;
  }
  /** Its pictures get a number of the same row, so no number means two pictures. */
  async function lookAtPage() {
    newestPage = null;
    if (!browser)
      return toHeld(hold("failed", "Isaac’s own browser isn’t there yet."));
    const seen = await within(browserMs, browser.capture()).catch(toHeld);
    if (seen.held) return seen;
    newestPage = { ...seen, frameId: ++count };
    keep(count, {
      inBrowser: seen.frameId,
      pageArea: browser.shown()?.area,
    });
    return newestPage;
  }
  /** mayAsk: false gives nothing at once if the user has to allow the app first. */
  async function capture({ where = "screen", mayAsk = true } = {}) {
    if (where === "browser") return lookAtPage();
    for (;;) {
      const { view, held, ask: app } = await takeTurn();
      if (view) return view;
      // Asked outside the turn, so that nobody else has to wait for the answer.
      if (!app || !mayAsk || !(await ask(app))) return held;
    }
  }

  const AROUND = 40; // points around a place that must still look the same
  /** at: only what lies there. The rest of the screen may have gone on. */
  async function differs(frame, at) {
    const seen = await sight.look(at && frame.app.pid);
    const isElsewhere =
      seen.app.pid !== frame.app.pid ||
      seen.page !== frame.page ||
      !isInPlace(seen.window, frame.window) ||
      seen.black.some((b) => at && areas.has(b, at));
    if (at ? isElsewhere : !isUnmoved(seen, frame)) return true;
    const { picture } = await sight.shoot(seen);
    const near = at && {
      x: at.x - AROUND,
      y: at.y - AROUND,
      w: 2 * AROUND,
      h: 2 * AROUND,
    };
    const part = areas.toPicture(frame, near ?? frame.inside);
    return !isSame(frame.picture, picture, pixels, part);
  }
  /** For each of these places: does it still look as in this picture? */
  async function samePlaces(frame, places) {
    if (frame.inBrowser) {
      const now = browser.shown()?.area;
      if (!now || !isInPlace(now, frame.pageArea))
        return places.map(() => false);
      return browser.same(
        frame.inBrowser,
        places.map((p) => ({ ...p, x: p.x - now.x, y: p.y - now.y })),
      );
    }
    const seen = await sight.look(undefined, true);
    const windows = [seen, ...seen.others];
    const isThere =
      seen.page === frame.page &&
      windows.some(
        (o) =>
          o.app.pid === frame.app.pid &&
          isInPlace(o.w ?? o.window, frame.window),
      );
    if (!isThere) return places.map(() => false);
    const { picture } = await sight.shoot(seen);
    const parts = places.map((p) => areas.toPicture(frame, p));
    return sameParts(frame.picture, picture, pixels, parts);
  }
  /** True as well if nobody can tell. */
  const changed = (frame, at) =>
    frame && !frame.inBrowser
      ? within(limitMs, differs(frame, at)).catch(() => true)
      : true;

  const finder = createFinder({
    computer,
    sight,
    changed,
    same: samePlaces,
    newest: () => newest,
  });
  /** For a mark: a place in Isaac's own browser as one on the screen. */
  async function showInPage(target, frameId, { inBrowser }) {
    const at = browser.shown()?.area;
    if (!at) return none("offscreen");
    const found = await browser.find(target, inBrowser, "show");
    const move = ({ x, y, w, h }) => ({
      x: x + at.x,
      y: y + at.y,
      w,
      h,
      frameId,
    });
    return {
      ...found,
      ...(found.place && { place: move(found.place) }),
      ...(found.to && { to: move(found.to) }),
    };
  }
  async function find(target, frameId, use, where = "screen") {
    const frame = frames.get(frameId);
    if (!frame) return none("unsure");
    try {
      if (frame.inBrowser && use === "show")
        return await within(limitMs, showInPage(target, frameId, frame));
      // A number of one place must never be a click in the other.
      if (!!frame.inBrowser !== (where === "browser")) return none("unsure");
      if (frame.inBrowser)
        return await within(
          limitMs,
          browser.find(target, frame.inBrowser, use),
        );
      return await within(limitMs, finder(target, frame, use));
    } catch ({ code }) {
      return none(["stale", "not_found"].includes(code) ? "gone" : "unsure");
    }
  }

  /** A number from the newest View, or the `ref` of a Found. */
  function controlOf(ref) {
    if (typeof ref === "number")
      return { control: newest?.controls[ref - 1], frame: newest };
    for (const frame of [...frames.values()].reverse()) {
      if (frame.inBrowser) continue;
      const control = frame.controls.find((c) => c.ref === ref);
      if (control) return { control, frame };
    }
  }
  /** { text, whole }, or a Held that says why not. Without ref: the window in front. */
  async function text(ref, where) {
    try {
      if (where === "browser") return await within(limitMs, browser.text(ref));
      if (ref == null) return await within(limitMs, sight.windowText());
      const { control, frame } = controlOf(ref) ?? {};
      if (!control) return toHeld({ code: "stale" });
      return await within(limitMs, sight.textOf(control, frame.app.pid));
    } catch (error) {
      return toHeld(error);
    }
  }

  return {
    capture,
    latest: (where) => {
      if (where === "browser") return newestPage;
      if (!newest || permission(idOf(newest.app)) === "no") return null;
      return newest.view;
    },
    text,
    titles: (what, pid, all) =>
      within(limitMs, sight.titles(what, pid, all)).catch(toHeld),
    permission: async (id) => permission(id),
    find,
    macAsks: () => within(limitMs, sight.asksOfMac()),
    /** Not the same as well if nobody can tell. */
    same: async (frameId, places) => {
      const frame = frames.get(frameId);
      const no = () => places.map(() => false);
      return frame
        ? within(limitMs, samePlaces(frame, places)).catch(no)
        : no();
    },
  };
}

module.exports = { createEyes };
