// Isaac's own browser (WEB-1 to WEB-7): a window with a few tabs, for searching,
// reading and comparing beside the user's work. It never decides if a step may
// happen: the gate judges it and then calls act(). Electron makes nothing of it
// before the first page, and closing the window ends all of it.
const { join } = require("node:path");
const { browserURL, isGoogleSignIn } = require("./address");
const { barState, hostOf } = require("./bar");
const { createDownloads } = require("./downloads");
const { createGuard } = require("./guard");
const { MOST_TABS, createGoing } = require("./going");
const { no } = require("./input");
const { createLook } = require("./look");
const { gone, isOnTop } = require("./page");
const { takePicture } = require("./picture");
const { createSignIns } = require("./sign-ins");
const { createSteps } = require("./steps");
const { createTab } = require("./tab");
const { createWindow } = require("./window");

const idleMs = 15 * 60_000; // hidden and unused for so long, it closes itself
const app = { pid: 0, name: "Isaac’s browser", bundle: "isaac.browser" };

const never = () => false;

const usesGoogle =
  "Google doesn’t allow signing in here. Use the user’s own browser for this.";

/**
 * createBrowser({ electron?, folder, cipher, openPage, dress, tr }) -> { part, close }.
 * folder: for the sign-ins that the user keeps. openPage(url): in the user's own
 * browser. dress(win): Isaac's colours. onOpen(): it opened or closed.
 */
function createBrowser({
  electron = require("electron"),
  folder,
  cipher,
  openPage,
  dress = () => {},
  onOpen = () => {},
  tr = (text) => text,
  idle = idleMs,
  stall,
}) {
  const listeners = { UserTookOver: new Set(), Download: new Set() };
  const signIns = createSignIns({ file: join(folder, "sign-ins"), cipher });
  let live = null; // everything that ends with the window
  let ids = 0;

  const tell = (event, value) => {
    for (const listener of [...listeners[event]]) listener(value);
  };
  const tookOver = () =>
    tell("UserTookOver", { app: app.name, at: Date.now() });

  function begin() {
    const guard = createGuard({ session: electron.session });
    const now = { guard, tabs: [], active: null, note: null, told: false };
    now.isOver = never; // for the task that acted here last
    now.window = createWindow({
      electron,
      tr,
      dress,
      onDo: (what, value) => doInBar(now, what, value),
      onClosed: () => end(now),
    });
    const { app: isaac } = electron;
    const temp = isaac.getPath("temp");
    now.downloads = isaac.getPath("downloads");
    // Chromium begins every file there before anybody is asked. No setting of the
    // session changes that, and nothing else in Isaac uses this path.
    isaac.setPath("downloads", temp);
    now.files = createDownloads({
      temp,
      downloadsTo: now.downloads,
      tabOf: (contents) => now.tabs.find((t) => t.contents === contents),
      onFile: (file) => tell("Download", file),
      stall,
    });
    guard.session.on("will-download", now.files.begin);
    now.look = createLook({
      current: () => {
        if (!now.active) throw gone();
        return now.active;
      },
      sizeOf: () => now.window.size(),
      takePicture: (what) =>
        takePicture({ ...what, nativeImage: electron.nativeImage }),
      app,
    });
    now.ready = signIns.restore(guard.session);
    return now;
  }
  function touch(now) {
    clearTimeout(now.idle);
    now.idle = setTimeout(() => {
      if (now.window.isShown()) return touch(now);
      now.byIsaac = true;
      now.window.close();
    }, idle);
    now.idle.unref?.();
  }
  /** The window is gone. So are its pages and every sign-in nobody chose to keep. */
  function end(now) {
    if (live === now) live = null;
    onOpen();
    clearTimeout(now.idle);
    now.files.dropAll();
    electron.app.setPath("downloads", now.downloads);
    for (const tab of now.tabs) tab.close();
    const { session } = now.guard;
    now.ended = (async () => {
      if (!now.isCleared) await signIns.save(session);
      await session.closeAllConnections();
      await session.clearData();
    })().catch((error) => console.error("Closing the browser:", error));
    ended = Promise.all([ended, now.ended]);
    if (!now.byIsaac) tookOver();
  }
  let ended = Promise.resolve();

  /** The browser with at least one tab. */
  async function open() {
    const isNew = !live;
    const now = (live ??= begin());
    if (isNew) onOpen();
    touch(now);
    await now.ready;
    try {
      if (!now.active || now.first) await (now.first ??= newTab(now));
    } catch (error) {
      now.byIsaac = true;
      now.window.close(); // the next try begins anew
      throw error;
    }
    now.first = null;
    return now;
  }
  async function newTab(now) {
    const tab = createTab({
      electron,
      session: now.guard.session,
      id: `t${++ids}`,
      onUser: () => {
        now.isOver = never;
        tookOver();
      },
      onChange: (isNewPage) => {
        const isDone = isNewPage && now.active === tab;
        if (isDone && now.note !== "google") now.note = null; // “Please sign in”
        changed(now);
      },
      onOpen: (url) => {
        if (now.active !== tab) return;
        const { isOver } = now;
        goTo(now, url, { may: () => !isOver(), isOver }).catch((error) =>
          console.error("A new tab failed:", error.message),
        );
      },
      onGone: () => {
        if (live !== now || !now.tabs.includes(tab)) return;
        now.byIsaac = now.tabs.length === 1;
        closeTab(now, tab.id);
      },
    });
    now.tabs = [...now.tabs, tab];
    activate(now, tab);
    await tab.ready();
    return tab;
  }
  function activate(now, tab) {
    now.active = tab;
    now.note = null;
    now.window.put(tab?.view ?? null);
    changed(now);
  }
  function closeTab(now, id) {
    const tab = now.tabs.find((t) => t.id === id);
    if (!tab) throw no("There is no such tab.");
    now.tabs = now.tabs.filter((t) => t !== tab);
    if (!now.tabs.length) return now.window.close();
    if (now.active === tab) activate(now, now.tabs.at(-1));
    tab.close();
    changed(now);
  }

  function changed(now) {
    const tab = now.active;
    if (live !== now || !tab) return;
    const url = tab.url();
    if (isGoogleSignIn(url) && now.note !== "google") {
      now.note = "google";
      now.told = false;
    } else if (now.note === "google" && !isGoogleSignIn(url)) now.note = null;
    const host = hostOf(tab);
    if (!tab.isLoading() && signIns.stays(host))
      signIns
        .save(now.guard.session)
        .catch((error) => console.error("Keeping a sign-in:", error));
    now.window.tell(barState(now, { signIns, tr }));
  }

  async function clear() {
    signIns.forget();
    const now = live;
    if (!now) return;
    now.isCleared = true;
    now.window.close();
    await now.ended;
  }

  // ---- What the user does in the bar

  function doInBar(now, what, value) {
    if (live !== now) return;
    const { active } = now;
    const does = {
      tab: () => {
        const tab = now.tabs.find((t) => t.id === value);
        if (tab) activate(now, tab);
      },
      close: () => closeTab(now, value),
      back: () => active.contents.navigationHistory.goBack(),
      reload: () => active.contents.reload(),
      stay: () =>
        signIns
          .stay(now.guard.session, hostOf(active), value === true)
          .then(() => changed(now)),
      clear,
      hide: () => now.window.hide(),
      out: () => {
        const url = browserURL(active.before() ?? active.url());
        if (url) return openPage(url);
      },
    };
    if (!Object.hasOwn(does, what)) return;
    // Everything that changes a page takes it over, like a click in it.
    if (["tab", "close", "back", "reload"].includes(what)) tookOver();
    Promise.resolve()
      .then(does[what])
      .catch((error) => console.error("The browser’s bar:", error));
  }

  const { answering, goTo } = createGoing({ activate, newTab });
  const steps = createSteps({
    open,
    goTo,
    answering,
    activate,
    closeTab,
    changed,
    tr,
  });
  /**
   * One step, which the gate has judged. may(): is it still wanted? It is asked
   * before everything that gets to a page. isOver(): was its task halted?
   */
  async function act(
    { do: what, ...given },
    { may = () => true, isOver = never } = {},
  ) {
    const began = Date.now();
    const result = (status, more = {}) => ({
      status,
      via: "browser",
      message: "",
      ...more,
      ms: Date.now() - began,
    });
    if (!Object.hasOwn(steps, what)) throw Error("No such step: " + what);
    if (["save", "drop"].includes(what) && !live)
      return result("failed", { message: "The browser was closed meanwhile." });
    try {
      const now = await open();
      now.isOver = isOver;
      return result("done", await steps[what](now, given, { may, isOver }));
    } catch (error) {
      // These say that nothing happened. After any other nobody knows.
      if (!["not_done", "refused"].includes(error.code)) throw error;
      const status = error.code === "refused" ? "refused" : "failed";
      return result(status, { message: error.message });
    }
  }

  const part = {
    tabs: async () =>
      (live?.tabs ?? []).map((t) => ({
        id: t.id,
        title: t.title(),
        url: t.url(),
        isActive: t === live.active,
      })),
    show: async (isOn = true) => {
      if (!isOn) return live?.window.hide();
      (await open()).window.show();
    },
    shown() {
      const { window, active } = live ?? {};
      if (!active || !window.isShown()) return null;
      return {
        isFront: window.isFront(),
        title: active.title(),
        page: active.url(),
        area: window.pageArea(),
      };
    },
    clear,
    async capture(left = 2) {
      const now = await open();
      if (now.note === "google" && !now.told) {
        now.told = true;
        return { held: "failed", message: usesGoogle };
      }
      try {
        return await now.look.capture();
      } catch (error) {
        // Its last page closed itself, so the next picture is of a new one.
        if (live !== now && now.byIsaac && left) return part.capture(left - 1);
        console.error("A picture of the browser failed:", error);
        return { held: "failed", message: "I couldn’t look at this page." };
      }
    },
    find: async (target, frameId, use) =>
      live ? live.look.find(target, frameId, use) : { none: "gone" },
    same: async (frameId, places) =>
      live ? live.look.same(frameId, places) : places.map(() => false),
    /** What the gate needs to judge a step, in the words of computer.read. */
    async read({ covered = [] } = {}) {
      const now = await open();
      const page = await now.look.read();
      const controls = await Promise.all(
        page.controls.map(async (c) =>
          covered.includes(c.ref)
            ? { ...c, covered: !(await isOnTop(page.tab, page, c.ref)) }
            : c,
        ),
      );
      const { area, texts, url, blind } = page;
      return {
        app,
        window: {
          id: page.tab.id,
          ...area,
          title: page.tab.title(),
          modal: false,
        },
        web: "read",
        webAreas: [{ url }],
        passwordActive: controls.some(
          (c) => c.role === "password box" && c.state?.focused,
        ),
        controls,
        texts,
        complete: !blind.length,
      };
    },
    async text(ref) {
      if (!live) throw gone();
      return (await open()).look.text(ref);
    },
    act,
    on(event, listener) {
      listeners[event].add(listener);
      return () => listeners[event].delete(listener);
    },
  };

  return {
    part,
    isOpen: () => !!live,
    /** Isaac ends. */
    async close() {
      if (live) {
        live.byIsaac = true;
        live.window.close();
      }
      await ended;
    },
  };
}

module.exports = { MOST_TABS, createBrowser };
