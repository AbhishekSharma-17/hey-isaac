// A browser without Electron: pages are lists of controls.
const { pretend } = require("../pretend/part");

const app = { pid: 0, name: "Isaac’s browser", bundle: "isaac.browser" };
const control = (role, name, more) => ({
  ref: `t1.1.page.${name}`,
  role,
  name,
  x: 100,
  y: 300,
  w: 80,
  h: 30,
  ...more,
});

/** Pages: address -> its controls. `did` holds what the gate had done. */
function pretendBrowser(pages = {}, { url = null, capture, shown } = {}) {
  const now = { url, frame: 0, did: [], texts: {}, shown };
  const controls = () =>
    (pages[now.url] ?? []).map((c, i) => ({ ...c, y: 100 + i * 40 }));
  const area = { x: 0, y: 0, w: 1000, h: 700 };
  const browser = pretend("browser", {
    tabs: () => [{ id: "t1", title: "Page", url: now.url, isActive: true }],
    /** `now.shown`: "front", "behind", or nothing if the window is hidden. */
    shown: () =>
      now.shown
        ? {
            isFront: now.shown === "front",
            title: "Page",
            page: now.url ?? "",
            area: { ...area, x: 200, y: 150 },
          }
        : null,
    same: (_, places) => places.map(() => true),
    capture: () =>
      capture?.(now) ?? {
        frameId: ++now.frame,
        at: Date.now(),
        picture: Buffer.from("page"),
        width: 1000,
        height: 700,
        area,
        app: { pid: 0, name: app.name, id: app.bundle },
        window: "Page",
        ...(now.url && { page: now.url }),
        where: "browser",
        controls: controls().map((c, i) => ({
          ref: i + 1,
          role: c.role,
          name: c.name,
          x: c.x,
          y: c.y,
          w: c.w,
          h: c.h,
        })),
        complete: true,
      },
    find: ({ ref, words, x, y }, frameId) => {
      if (frameId !== now.frame) return { none: "unsure" };
      if (x != null)
        return { place: { x, y, w: 0, h: 0, frameId }, by: "pixels" };
      const c = controls().find((c, i) => i + 1 === ref || c.name === words);
      if (!c) return { none: "gone" };
      const place = { x: c.x, y: c.y, w: c.w, h: c.h, frameId };
      return { place, by: "element", ref: c.ref, name: c.name };
    },
    read: () => ({
      app,
      window: { id: "t1", ...area, title: "Page", modal: false },
      web: "read",
      webAreas: [{ url: now.url ?? "" }],
      passwordActive: false,
      controls: controls(),
      texts: [{ text: "Some words", x: 0, y: 0, w: 100, h: 20 }],
      complete: true,
    }),
    text: (ref) => ({
      text: ref ? (now.texts[ref] ?? "") : "Mouse Two weighs 60 grams",
      whole: true,
    }),
    act: (given) => {
      now.did.push(given);
      if (given.do === "fill") now.texts[given.ref] = given.text;
      if (given.do === "open") now.url = given.url;
      return { status: "done", via: "browser", message: "", ms: 1 };
    },
  });
  return { browser, now };
}

module.exports = { app, control, pretendBrowser };
