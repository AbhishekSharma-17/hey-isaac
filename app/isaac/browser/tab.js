// One tab: a page that is locked in, and the line to it. Isaac reads and works
// through Chromium's own inspector, so a page's scripts can't change what it says.
const { isGoogleSignIn } = require("./address");

const answerMs = 6000;
const gestureMs = 1500; // a new tab must follow a click or a key that closely
const downloadMs = 15_000; // and a file must

// The only code that runs among a page's own scripts, before any of them. It
// takes something away and says nothing. The first four reach past the session's
// checks. The other two kinds of workers have no line where that can be done.
const noDirectLines = `for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport", "SharedWorker"])
  Object.defineProperty(globalThis, name, { value: undefined });
if (globalThis.Navigator) delete Navigator.prototype.serviceWorker;`;

const preferences = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webviewTag: false,
  devTools: false,
  navigateOnDragDrop: false,
  disableDialogs: true,
  spellcheck: false,
  backgroundThrottling: false, // it works while nobody sees it
  webSecurity: true,
  allowRunningInsecureContent: false,
  plugins: false,
  autoplayPolicy: "document-user-activation-required",
};

/** Where a page may go. Whether that is on the open internet, the guard says. */
function mayGo(address, isMainFrame) {
  const url = URL.parse(address);
  if (!url || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (isMainFrame) return url.protocol === "http:"; // the guard makes it https
  return (
    ["about:blank", "about:srcdoc"].includes(address) ||
    /^(?:data:|blob:https:)/.test(address)
  );
}

const refuse = (wc, name, answer) =>
  wc.on(name, (event, ...rest) => {
    event.preventDefault();
    rest.findLast((v) => typeof v === "function")?.(answer);
  });

/**
 * onUser(): the user clicked or typed in the page. onChange(isNewPage): title,
 * address or loading. onOpen(url): a link wants a new tab. onGone(): the page
 * closed itself or crashed.
 */
function createTab({
  electron,
  session,
  id,
  onUser,
  onChange,
  onOpen,
  onGone,
}) {
  const view = new electron.WebContentsView({
    webPreferences: { ...preferences, session },
  });
  const wc = view.webContents;
  const inspector = wc.debugger;
  const frames = new Map(); // inspector session -> { frameId, parent }: pages of other sites inside
  const expected = []; // Isaac's own mouse events on their way
  const secrets = new Set(); // boxes that once were password boxes
  const heard = new Set(); // events that got to the page, see input.js
  let isAsking = false; // it goes to another page, and no answer has come yet
  let documents = 0; // counts pages, so that a handle of an old one fits none
  let gesture = 0; // the last click or key, until it has opened a tab
  let clicked = 0;
  let loaded = null; // the address that was opened last
  let before = null; // the page before Google's sign-in
  let ready = null;

  wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(({ url }) => {
    const isWanted = Date.now() - gesture < gestureMs;
    gesture = 0; // one click, one tab
    if (isWanted && mayGo(url, true)) onOpen(url);
    return { action: "deny" };
  });
  refuse(wc, "will-attach-webview");
  refuse(wc, "will-prevent-unload");
  refuse(wc, "login");
  refuse(wc, "select-client-certificate");
  refuse(wc, "select-bluetooth-device", "");
  for (const name of ["will-frame-navigate", "will-redirect"])
    wc.on(name, (event) => {
      if (!mayGo(event.url, event.isMainFrame)) event.preventDefault();
    });
  wc.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    documents++;
    isAsking = true;
  });
  for (const name of ["did-fail-load", "did-fail-provisional-load"])
    wc.on(name, (_event, _code, _why, _url, isMainFrame) => {
      if (isMainFrame) isAsking = false;
    });
  wc.on("did-stop-loading", () => (isAsking = false));
  wc.on("did-navigate", (_event, url) => {
    documents++;
    isAsking = false;
    secrets.clear();
    if (url !== "about:blank" && !isGoogleSignIn(url)) before = url;
    const { navigationHistory: past } = wc;
    if (past.getEntryAtIndex(0)?.url === "about:blank" && past.length() > 1)
      past.removeEntryAtIndex(0);
    onChange(true);
  });
  wc.once("destroyed", onGone);
  wc.on("render-process-gone", onGone);
  for (const name of [
    "did-navigate-in-page",
    "page-title-updated",
    "did-start-loading",
    "did-stop-loading",
  ])
    wc.on(name, () => onChange(false));

  const byUser = () => {
    gesture = clicked = Date.now();
    onUser();
  };
  // Isaac's keys don't come by here, its mouse does.
  wc.on("before-input-event", (_event, { type }) => {
    if (type === "keyDown") byUser();
  });
  wc.on("before-mouse-event", (_event, { type, x, y }) => {
    const at = expected.findIndex(
      (e) => e.type === type && e.x === x && e.y === y,
    );
    if (at >= 0) expected.splice(0, at + 1);
    else if (type === "mouseDown") byUser();
  });

  async function send(method, params = {}, frame) {
    let timer;
    const late = new Promise((_, reject) => {
      const error = Object.assign(Error(method), { code: "timeout" });
      timer = setTimeout(() => reject(error), answerMs);
    });
    try {
      return await Promise.race([
        inspector.sendCommand(method, params, frame || undefined),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  /** Pages of other sites and workers have lines of their own, and wait for this. */
  const prepare = (frame, isWorker) =>
    Promise.all([
      isWorker
        ? send("Runtime.evaluate", { expression: noDirectLines }, frame)
        : send(
            "Page.addScriptToEvaluateOnNewDocument",
            { source: noDirectLines, runImmediately: true },
            frame,
          ),
      send(
        "Target.setAutoAttach",
        {
          autoAttach: true,
          waitForDebuggerOnStart: true,
          flatten: true,
        },
        frame,
      ),
      // No window of the system may open for choosing a file.
      !isWorker &&
        send("Page.enable", {}, frame).then(() =>
          send("Page.setInterceptFileChooserDialog", { enabled: true }, frame),
        ),
    ]);
  inspector.on("message", (_event, method, params, parent = "") => {
    if (method === "Runtime.bindingCalled") heard.add(params.payload);
    if (method === "Target.detachedFromTarget") frames.delete(params.sessionId);
    if (method !== "Target.attachedToTarget") return;
    const { sessionId, targetInfo } = params;
    const isPage = targetInfo.type === "iframe";
    if (isPage) frames.set(sessionId, { frameId: targetInfo.targetId, parent });
    // Told in this same moment to go on, the page would wait forever.
    prepare(sessionId, !isPage)
      .then(() => send("Runtime.runIfWaitingForDebugger", {}, sessionId))
      .catch(() => {}); // the frame is gone again
  });

  /** The line exists only once there is a page, so it begins with an empty one. */
  async function open() {
    await wc.loadURL("about:blank");
    inspector.attach("1.3");
    await prepare();
    // It has the keyboard as far as the page can tell, also while it is hidden.
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  }

  return {
    id,
    view,
    contents: wc,
    frames,
    secrets,
    heard,
    send,
    ready: () => (ready ??= open()),
    documents: () => documents,
    url: () => wc.getURL().replace(/^about:blank$/, ""),
    title: () => wc.getTitle().slice(0, 200),
    before: () => before,
    isLoading: () => wc.isLoadingMainFrame(),
    isAsking: () => isAsking && !wc.isDestroyed(),
    /** The next mouse events are Isaac's. */
    expect: (events) => expected.splice(0, Infinity, ...events),
    /** Isaac's own click or key, which the gate has judged. */
    acts: () => (gesture = clicked = Date.now()),
    /** Did a click, a key or the opened address ask for this file? */
    asksFor: (address) =>
      address === loaded || Date.now() - clicked < downloadMs,
    /** Loads an address. The promise ends when its page is there. */
    async load(url) {
      await ready;
      loaded = url;
      await wc.loadURL(url);
    },
    close() {
      if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false });
    },
  };
}

module.exports = { createTab, mayGo };
