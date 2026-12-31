// The one way to see the screen. Every picture, every search for words and every
// text comes through here, and nothing else in Eyes asks the computer for them.
//
// A picture shows the display as the person sees it. Every window in it was read first.
// What couldn't be read or may show a password is black, and password boxes always are. The window is read before and after the picture. If anything moved in between, nobody can say where a password box
// was at that moment, so that picture is thrown away.
const areas = require("./areas");
const {
  boxes,
  isPassword,
  isManager,
  isClipboardTool,
  isPrivatePage,
  isPrivateTitle,
  isBrowser,
} = require("./private");
const { isOfferList } = require("../sign-in");

const LONGEST = 1568; // more is made smaller by some models, and then small text blurs
const TRIES = 4;
const TITLE = 30; // points. The title bar says nothing about the contents
const OTHERS = 6; // windows that are read beside the one in front
const LITTLE = 24; // points. What looks out less than that says nothing

/** Why there is no picture. `held` and `message` go out as a Held. */
const hold = (held, message, more) =>
  Object.assign(Error(message), { held, ...more });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The promise, or an error with the code "timeout". */
function within(ms, promise) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(Error("no answer"), { code: "timeout" })),
      ms,
    );
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const same = (a, b) =>
  ["x", "y", "w", "h"].every((side) => Math.abs(a[side] - b[side]) <= 2);
const place = ({ x, y, w, h }) => [x, y, w, h];
/**
 * Does the library answer the four questions without which nobody can say that a
 * picture is safe? What is on the page, was everything read, what lies above the
 * window, and is a password box in use.
 */
const canTell = ({ web, webAreas, passwordActive, complete }, windows) =>
  [null, "read", "empty"].includes(web) &&
  Array.isArray(webAreas) &&
  [true, false, null].includes(passwordActive) &&
  typeof complete === "boolean" &&
  windows.every((w) => Number.isInteger(w.layer));

// Who shows the questions of macOS itself. Only the person answers those: with a click,
// or with their own words where it is no password (tasks/mac-question.js).
const asksForMac =
  /^(?:UserNotificationCenter|SecurityAgent|CoreServicesUIAgent|universalAccessAuthWarn|coreautha)$/;
const macAsks =
  "Your Mac asks something that only you can answer. Please click your answer in its window. Then I go on by myself.";
const orSay =
  "Your Mac asks something. Say “click Allow” or “click Don’t Allow”, or click it yourself. Then I go on by myself.";
const askOf = (windows) => {
  const { app } = windows.find((w) => asksForMac.test(w.app)) ?? {};
  return app ? (app === "UserNotificationCenter" ? orSay : macAsks) : null;
};
const OPEN_MENU = 101; // the layer of an app's open menu, which takes no password
const BAR = 24; // the layer from which on the icons of the menu bar lie
/** Something that begins below this line, or a long text that is scrolled. */
const isBelow = (c, line) =>
  c.y >= line || (boxes.has(c.role) && areas.middle(c).y >= line);

/** The address without a name or password in it. */
function cleanAddress(address) {
  const url = URL.parse(address);
  if (url?.username || url?.password) {
    url.username = "";
    url.password = "";
    return url.href;
  }
  return address.slice(0, 2000);
}

/**
 * permission(app) -> "yes" | "no" | "ask", for apps that report nothing.
 * mayLeave: see createEyes. All that leaves through here is asked about first.
 * displays() -> their areas. Without them a picture shows only the window.
 */
function createSight({
  computer,
  permission,
  mayLeave,
  displays,
  limitMs,
  settleMs,
}) {
  let reading = Promise.resolve(); // the search for words

  /** at: when the reading began. */
  async function letOut(app, at, texts, picture) {
    const given = { app: app.pid, at, texts: texts.filter(Boolean) };
    const isFine = await mayLeave({ ...given, ...(picture && { picture }) });
    if (isFine !== true) throw Object.assign(Error(), { code: "held_back" });
  }
  /** All words of a look, of which a View shows only some. */
  const wordsOf = ({ title, window, page, controls, texts, others }) => [
    title,
    window.title,
    page,
    ...controls.flatMap((c) => [c.name, c.near, c.state?.value]),
    ...texts.map((t) => t.text),
    ...others.flatMap((o) => [o.page, o.title, ...o.texts.map((t) => t.text)]),
  ];

  /**
   * An extension's own frame in a page, such as the list of a password manager below a
   * sign-in box. The library didn't look into it, so it only has to be black.
   */
  const closedIn = (webAreas) =>
    webAreas.filter((a) => a.closed === true && areas.proper(a));
  const openIn = (webAreas) =>
    webAreas.filter((a) => a.closed !== true).map((a) => a.url);

  /**
   * A window beside or above the one in front, as it was read, or null: then it stays
   * black. The same rules as for the one in front, but nobody is asked about it.
   */
  async function readOther(w) {
    try {
      const { x, y, w: wide, h } = w;
      const at = { x, y, w: wide, h };
      const options = { max: 300, budgetMs: 700, texts: true, at };
      const r = await computer.read(w.pid, options);
      const { app, controls, texts = [], web, webAreas = [] } = r;
      const isRead =
        r.complete === true &&
        r.passwordActive === false &&
        same(r.window, w) &&
        [null, "read"].includes(web) &&
        [...controls, ...texts].some((c) => isBelow(c, w.y + TITLE));
      if (!isRead || permission(app) === "no") return null;
      if (isManager(app) || isClipboardTool(app)) return null;
      if (controls.some(isPassword)) return null;
      // Its address bar is asked only for the window that it works in.
      const page = isBrowser(app) ? openIn(webAreas).find(Boolean) : null;
      if (isBrowser(app) && !page && !r.window.modal) return null;
      if ([page, ...openIn(webAreas)].some((a) => a && isPrivatePage(a)))
        return null;
      const closed = closedIn(webAreas);
      return {
        w,
        app,
        title: isPrivateTitle(r.window.title ?? "") ? "" : r.window.title,
        controls,
        texts,
        closed,
        page: page && cleanAddress(page),
      };
    } catch {
      return null;
    }
  }
  /** Those that one can see, with the parts of them that look out. */
  async function readOthers(candidates, windows) {
    let count = 0;
    const shown = candidates.flatMap((w) => {
      const over = windows.slice(0, windows.indexOf(w));
      const parts = over
        .reduce((all, o) => all.flatMap((p) => areas.without(p, o)), [w])
        .filter((p) => p.w >= LITTLE && p.h >= LITTLE);
      if (!parts.length || ++count > OTHERS) return [];
      return [{ w, parts }];
    });
    const read = await Promise.all(shown.map(({ w }) => readOther(w)));
    return read.flatMap((r, i) => (r ? [{ ...r, parts: shown[i].parts }] : []));
  }

  /** Front to back. The Dock always has a see-through one over the whole screen. */
  const listWindows = async (all) =>
    (all ?? (await computer.windows.list())).filter((w) => !w.clear);

  const nothing = { controls: [], texts: [], complete: true };
  /** No window of the app in front is on the screen, so only the desktop is there. */
  const desktop = (app, [display]) => ({
    app,
    window: { ...display, title: "" },
    ...nothing,
    web: null,
    webAreas: [],
    passwordActive: false,
    isDesktop: true,
  });

  async function readWindow(app, windows) {
    const options = { max: 1000, budgetMs: 2000, texts: true };
    try {
      return await computer.read(app, options);
    } catch (error) {
      const { code } = error;
      if (code !== "refused" && code !== "not_found") throw error;
      const front = await computer.apps.front();
      // Isaac's own window has the keyboard, so the app right behind it counts.
      const behind = windows.find((w) => w.layer === 0); // not the menu bar
      if (code === "refused" && app == null && !front && behind)
        return computer.read(behind.pid, options);
      // A game can have a window and not report even that.
      const window =
        code === "not_found" &&
        (app == null || front?.pid === app) &&
        windows.find((w) => w.pid === front?.pid);
      if (!window && code === "not_found" && front && displays().length)
        return desktop(front, displays());
      if (!window) throw error;
      // Nobody can tell, so only the user can allow it.
      return {
        app: front,
        window,
        ...nothing,
        web: null,
        webAreas: [],
        passwordActive: null,
      };
    }
  }

  /**
   * What is in the window in front, or in the one of this app. Stays on this computer.
   * all: also in the other windows that one can see.
   */
  async function look(pid, all = false) {
    const list = await computer.windows.list();
    const windows = await listWindows(list);
    let seen = await readWindow(pid, windows);
    const isAway = !windows.some((w) => w.pid === seen.app.pid);
    // It says what is in a window that lies in the Dock or on another desktop.
    if (isAway && displays().length) seen = desktop(seen.app, displays());
    const { isDesktop = false } = seen;
    const { app, window, controls, texts = [], complete, web } = seen;
    const secret = "A password manager is open, so I’m not looking.";
    if (isManager(app)) throw hold("private", secret);
    const browser = isBrowser(app) && !isDesktop;
    const address = browser && (await computer.page.address(app.pid))?.url;
    // Every web page in it, in whatever app: a frame can hold a password manager.
    const frames = openIn(seen.webAreas ?? []);
    if ([address, ...frames].some((a) => a && isPrivatePage(a)))
      throw hold("private", secret);
    const page = address ? cleanAddress(address) : null;

    const passwords = controls.filter(isPassword);
    const [x, y, w, h] = place(window);
    const area = { x, y, w, h };
    const display = displays().find((d) => areas.has(d, areas.middle(area)));
    // Of two that look the same the one with this title, else the upper one. The app in
    // front has the window it works in on top.
    const isIt = (w) =>
      window.id == null
        ? w.pid === app.pid && same(w, window)
        : w.id === window.id;
    const named = windows.findIndex((w) => isIt(w) && w.title === window.title);
    const at = named < 0 ? windows.findIndex(isIt) : named;
    const above = windows
      .slice(0, Math.max(0, at))
      .filter((w) => areas.touches(w, area));
    const isShown = (w) =>
      w.dock ||
      (w.layer >= BAR && w.y <= display.y + 2 && w.h <= 50) ||
      (w.layer === OPEN_MENU && w.pid === app.pid) ||
      (browser && isOfferList(w, app.pid));
    // Of a window behind another a part may look out.
    const others =
      all && display
        ? await readOthers(
            windows.filter((w, i) => !isShown(w) && w.layer < BAR && i !== at),
            windows,
          )
        : [];
    const isRead = (w) => others.some((o) => o.w === w);
    const hidden = display
      ? windows.flatMap((w, i) => {
          if (isShown(w) || isRead(w) || (i === at && !isDesktop)) return [];
          // Not where one that was read lies over it.
          const over = windows.slice(0, i).filter(isRead);
          return [...over, ...(i < at || isDesktop ? [] : [area])].reduce(
            (parts, o) => parts.flatMap((p) => areas.without(p, o)),
            [w],
          );
        })
      : above;
    const addOns = [
      ...closedIn(seen.webAreas ?? []),
      ...others.flatMap((o) => o.closed),
    ];
    const black = [...hidden, ...passwords, ...addOns].map(({ x, y, w, h }) => {
      return { x, y, w, h };
    });
    return {
      app,
      window,
      title: windows[at]?.title,
      page,
      browser,
      web,
      webAreas: seen.webAreas ?? [],
      passwordActive: seen.passwordActive,
      canTell: canTell(seen, windows),
      complete,
      // Of a long text only the part in the window counts. An open menu can reach out
      // of it, and so out of the picture. Its items are still in the list, because the
      // picture may not show what lies there. So are controls under a window of the
      // same app, which can be its open dialog.
      controls: [
        ...controls.flatMap((c) => {
          if (!areas.proper(c)) return [];
          if (c.role === "menu item") return [c];
          const part = areas.partIn(c, area);
          const other = above.filter((w) => w.pid !== app.pid);
          return part && !other.some((w) => areas.has(w, areas.middle(part)))
            ? [{ ...c, ...part }]
            : [];
        }),
        // `pid` tells them apart, and `near` whose they are.
        ...others.flatMap((o) =>
          o.controls
            .filter((c) => areas.proper(c) && c.name)
            .filter((c) => o.parts.some((p) => areas.has(p, areas.middle(c))))
            .map((c) => ({
              ...c,
              pid: o.app.pid,
              near: [c.near, o.app.name].filter(Boolean).join(", "),
            })),
        ),
      ],
      others,
      texts,
      area,
      display,
      dock: list.find((w) => w.dock)?.pid,
      above: isDesktop ? [] : above,
      isDesktop,
      black,
      passwords,
      found: at >= 0 || isDesktop,
      covered: above.some((w) => !isRead(w) && areas.holds(w, window)),
      // Where everything is. The same before and after a picture, or the picture doesn't count.
      print: JSON.stringify([
        app.pid,
        page,
        web,
        seen.passwordActive,
        complete,
        at >= 0,
        place(window),
        black.map(place),
        controls.map((c) => [c.ref, c.role, ...place(c)]),
        texts.map(({ x, y }) => [x, y]),
        others.flatMap((o) => o.controls.map((c) => [c.ref, ...place(c)])),
      ]),
      // And what it says. A clock may tick during a picture, so this counts only later.
      said: JSON.stringify([
        controls.map((c) => [c.name, c.filled, c.state?.value]),
        texts.map((t) => t.text),
      ]),
    };
  }

  const unchecked = (why) =>
    hold("unchecked", `${why}, so I’m not looking at it.`);

  /**
   * What everything that goes out of a window needs, also a text or a title.
   * Throws if the user said no to this app, if the library can't say what is
   * there, or if a web page wasn't read.
   */
  function checkApp(seen) {
    checkAllowed(seen);
    const { window, page, browser, web } = seen;
    // A dialog of a browser has no page.
    const isUnread = browser && !window.modal && (web !== "read" || !page);
    if (browser && web === "empty" && !seen.webAreas.length)
      throw unchecked("I find no web page in this window, as in a new tab");
    if (web === "empty" || isUnread)
      throw unchecked("I can’t check this web page for passwords");
  }
  function checkAllowed({ app, canTell }) {
    if (permission(app) === "no")
      throw hold(
        "ask_app",
        `You chose not to share what ${app.name || "this app"} shows.`,
      );
    if (!canTell)
      throw hold(
        "unchecked",
        "Isaac can’t check this screen for passwords yet, so I’m not looking at it.",
      );
  }

  /** Throws unless everything that a picture would show has been checked. */
  function check(seen) {
    const { app, window, controls, texts } = seen;
    if (!areas.proper(window) || !seen.found)
      throw unchecked("I can’t tell which window is in front");
    const asks = askOf(seen.above);
    if (asks) throw hold("mac_asks", asks);
    if (seen.covered) throw unchecked("Another window covers this one");
    if (!seen.complete || !seen.passwords.every(areas.proper))
      throw unchecked("I can’t check all of this window for passwords");
    checkApp(seen);
    // It has the keyboard, but nobody knows where it is.
    if (seen.passwordActive && !seen.passwords.length)
      throw unchecked("I can’t find the password box that is in use");
    const says = [
      ...controls.filter((c) => c.role !== "menu item"),
      ...texts,
    ].some((c) => isBelow(c, window.y + TITLE));
    const knows = seen.passwordActive !== null;
    if (seen.browser && !knows)
      throw unchecked("I can’t check this web page for passwords");
    if (knows && (says || seen.browser || seen.isDesktop)) return;
    const name = app.name || "this app";
    if (permission(app) !== "yes")
      throw hold("ask_app", `I may not share pictures of ${name} yet.`, {
        ask: app,
      });
  }

  async function shoot({ area: window, display, black }) {
    const area = display ?? window;
    const shot = await computer.capture({
      area,
      mask: black,
      withoutIsaac: true,
      longest: LONGEST,
    });
    const wanted = black.filter((b) => areas.touches(b, shot.area)).length;
    if (!(shot.hidden >= wanted) || !areas.holds(area, shot.area, 1))
      throw hold("failed", "The picture could not be covered safely.");
    const { picture, width, height } = shot;
    return { picture, width, height, area: shot.area };
  }

  /** What is in the Dock, and in a menu that is open there. Its `pid` tells it apart. */
  async function inDock({ dock: pid, display }) {
    if (!pid || !display) return [];
    const { controls } = await computer.read(pid, { max: 200, budgetMs: 500 });
    return controls
      .filter((c) => c.name && areas.proper(c))
      .filter((c) => areas.has(display, areas.middle(c)))
      .map((c) => ({ ...c, pid, near: "Dock" }));
  }

  /** A checked look with its picture. Throws if there can't be one. */
  async function picture() {
    const from = Date.now();
    let before = await look(undefined, true);
    for (let left = TRIES - 1; left >= 0; left--) {
      try {
        check(before);
      } catch (error) {
        // A page or an app that is just opening looks the same.
        if (!left) throw error;
        await pause(settleMs);
        before = await look(undefined, true);
        continue;
      }
      const shot = await shoot(before);
      const at = Date.now();
      // Apps report a change a little after they show it. What appears and is gone
      // again within this moment, with nothing else moving, stays unnoticed.
      await pause(settleMs);
      const after = await look(undefined, true);
      if (after.print === before.print) {
        const dock = await inDock(after).catch(() => []);
        after.controls = [...after.controls, ...dock];
        await letOut(after.app, from, wordsOf(after), shot.picture);
        // The window can go on beside the display.
        const inside = areas.partIn(after.area, shot.area) ?? after.area;
        return { ...after, ...shot, at, inside };
      }
      before = after;
    }
    throw hold(
      "unchecked",
      "The screen keeps changing, so I can’t check it for passwords.",
    );
  }

  /** What to tell the user while macOS asks something, or null. It takes no picture. */
  const asksOfMac = async () => askOf(await listWindows());

  /** Where these words are: [{ x, y, w, h, sure }]. Read on this computer, one search at a time. */
  function findWords(seen, words, area = seen.area) {
    const search = () =>
      within(limitMs, computer.findWords(words, area, { mask: seen.black }));
    const hits = reading.then(search);
    reading = hits.catch(() => {});
    return hits;
  }

  /**
   * What is left of a control in its window as it is now, or null if nothing is.
   * `cover` says which window lies over that: of an "other" app, of the "same" app
   * such as a dialog, "unknown" if nobody can tell, or null.
   */
  async function inWindow(box, { app, window, title, inside: area }) {
    const windows = await listWindows();
    // It may have been moved since, but then it still has its size. Of several
    // with this size, only the title tells which one it is.
    const alike = windows.filter(
      (w) =>
        w.pid === app.pid && same({ ...w, x: window.x, y: window.y }, window),
    );
    const named = alike.filter((w) => w.title === title);
    const own = [alike, named].find((list) => list.length === 1)?.[0];
    // In `area` it already ends where the display does.
    const part = areas.partIn(box, own && !same(own, window) ? own : area);
    // Off the display, or hidden, although it lies in the window.
    if (!part || (!box.visible && areas.has(part, areas.middle(box))))
      return null;
    const at = areas.middle(part);
    const over = windows.find((w) => areas.has(w, at));
    if (over && over.pid !== app.pid) return { ...part, cover: "other" };
    if (!own) return { ...part, cover: "unknown" };
    return { ...part, cover: over === own ? null : "same" };
  }

  /** What one control says. Never a password box, and nothing in a password manager. */
  async function textOf({ ref }, pid) {
    const from = Date.now();
    const checkBox = async () => {
      const seen = await look(pid);
      checkApp(seen);
      const control = seen.controls.find((c) => c.ref === ref);
      if (!control) throw Object.assign(Error("gone"), { code: "stale" });
      if (isPassword(control))
        throw hold("private", "I never read password boxes.");
    };
    await checkBox();
    const { text, whole } = await computer.readText(ref);
    await checkBox(); // it may have become something else in the meantime
    await letOut({ pid }, from, [text]);
    return { text, whole };
  }

  /** What the window in front says, without what was typed into it. */
  async function windowText() {
    const from = Date.now();
    const seen = await look();
    checkApp(seen);
    const { texts, controls, complete } = seen;
    const written = new Set(texts.map((t) => t.text));
    const lines = [
      ...texts,
      ...controls
        .filter((c) => c.name && !written.has(c.name))
        .map((c) => ({ ...c, text: c.name })),
    ].sort((a, b) => a.y - b.y || a.x - b.x);
    await letOut(
      seen.app,
      from,
      lines.map((l) => l.text),
    );
    return {
      text: lines.map((l) => l.text).join("\n"),
      whole: complete && lines.length > 0,
    };
  }

  /**
   * Which of these titles of its tabs, its menus or the menu of its icon in the menu bar a model may read. The menus of a
   * browser hold its history and its bookmarks, so none of those.
   */
  async function titles(what, pid, all) {
    const from = Date.now();
    if (what === "icon") {
      // Such a program often has no window that anybody could look at.
      const app = (await computer.icons.list()).find((a) => a.pid === pid);
      if (!app || isManager(app) || isClipboardTool(app))
        throw hold("private", "What this icon shows is private.");
      checkAllowed({ app, canTell: true });
      await letOut(app, from, all);
      return { titles: all.filter((title) => !isPrivateTitle(title)) };
    }
    const seen = await look(pid);
    // Nothing of an empty new tab goes out, only the titles of the others.
    if (what === "tabs" && seen.web === "empty") checkAllowed(seen);
    else checkApp(seen);
    if (what === "menu" && seen.browser)
      throw hold("private", "A browser’s menus are private.");
    await letOut(seen.app, from, all);
    return { titles: all.filter((title) => !isPrivateTitle(title)) };
  }

  return {
    look,
    shoot,
    picture,
    asksOfMac,
    findWords,
    inWindow,
    textOf,
    windowText,
    titles,
  };
}

module.exports = { createSight, hold, isInPlace: same, within };
