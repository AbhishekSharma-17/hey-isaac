// The browser as Eyes sees it: the message View with its picture, and the exact
// place of what a model names. It uses the same finder as the screen.
const areas = require("../eyes/areas");
const { isSame, sameParts } = require("../eyes/compare");
const { createFinder, isUnmoved, none } = require("../eyes/find");
const { isPassword, isPrivatePage } = require("../eyes/private");
const { toControl } = require("../eyes/control");
const { gone, isOnTop, readPage, textOf } = require("./page");

const MOST = 1000; // controls in one View
const MOST_TEXT = 12_000; // letters of a page in one go, as many as Tasks keeps
const KEPT = 8; // pictures an answer may still refer to
const TRIES = 4;
const loadMs = 10_000;

const notLooking = "A password manager is open, so I’m not looking.";

const isPrivate = ({ url, addresses }) =>
  [url, ...addresses].some((a) => a && isPrivatePage(a));
const hold = (held, message) => ({ held, message });
const plain = (text) => text.normalize("NFKC").toLowerCase().trim();
const LINE = 60; // points. A text that is higher has several lines
/** About where these words stand in a line of text. In more lines nobody knows. */
function partOf(text, from, words) {
  const all = plain(text.text).length;
  if (text.h > LINE || !all) return text;
  const x = text.x + (text.w * from) / all;
  return { ...text, x, w: (text.w * words.length) / all };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const place = ({ x, y, w, h }) => [x, y, w, h].map(Math.round);
const placesOf = ({ black }) => JSON.stringify(black.map(place));

/** current() -> the active tab. sizeOf() -> its size. app: what it is called. */
function createLook({ current, sizeOf, takePicture, app }) {
  const frames = new Map();
  let count = 0;
  let newest = null;

  /** Everything in the active tab. Stays on this computer. */
  async function read() {
    for (let left = TRIES; ; left--)
      try {
        const tab = current(); // a page can close itself meanwhile
        const page = await readPage(tab, sizeOf());
        return { ...page, tab };
      } catch (error) {
        if (!left) throw error;
        await wait(150); // a new page is just coming
      }
  }

  /** The same, in the words of the finder. */
  async function look() {
    const page = await read();
    const { area, texts, url, tab } = page;
    const controls = page.controls.flatMap((c) => {
      const part = areas.partIn(c, area);
      return part ? [{ ...c, ...part }] : [];
    });
    const black = [...page.controls.filter(isPassword), ...page.blind]
      .map(({ x, y, w, h }) => ({ x, y, w, h }))
      .filter((box) => areas.touches(box, area));
    return {
      page: url || null,
      whole: page,
      app,
      window: { ...area, title: tab.title() },
      area,
      controls,
      texts,
      black,
      complete: !page.blind.length,
      found: true,
      above: [],
      documents: page.documents,
      print: JSON.stringify([
        tab.id,
        page.documents,
        url,
        black.map(place),
        controls.map((c) => [c.ref, c.role, ...place(c)]),
      ]),
      said: JSON.stringify([
        controls.map((c) => [c.name, c.filled, c.state?.value]),
        texts.filter((t) => areas.touches(t, area)).map((t) => t.text),
      ]),
    };
  }

  /** The View, or a Held that says why there is none. */
  async function capture() {
    const until = Date.now() + loadMs;
    while (current().isLoading() && Date.now() < until) await wait(100);
    for (let left = TRIES; left; left--) {
      const tab = current();
      const before = await look();
      if (isPrivate(before.whole)) return hold("private", notLooking);
      let after = before;
      const shot = await takePicture({
        contents: tab.contents,
        area: before.area,
        settles: !!before.black.length,
        black: async () => (after = await look()).black,
      }).catch((error) => {
        if (tab === current()) throw error;
      });
      if (!shot) continue; // the page closed itself
      // A box that moved was at a third place while the picture was taken.
      const isSamePage =
        tab === current() &&
        after.documents === before.documents &&
        placesOf(after) === placesOf(before);
      if (isSamePage && after.area.w === before.area.w)
        return publish(after, shot);
    }
    return hold("unchecked", "The page keeps changing, so I can’t check it.");
  }

  function publish(seen, shot) {
    const shown = seen.controls;
    const controls = shown.slice(0, MOST);
    const view = {
      frameId: ++count,
      at: Date.now(),
      ...shot,
      app: { pid: app.pid, name: app.name, id: app.bundle },
      window: seen.window.title,
      ...(seen.page && { page: seen.page }),
      where: "browser",
      controls: controls.map((c, i) => toControl(c, i, shot)),
      complete: seen.complete && shown.length <= MOST,
    };
    newest = { ...seen, ...shot, frameId: count, controls, shown, view };
    frames.set(count, newest);
    frames.delete(count - KEPT);
    return view;
  }

  const pictureOf = async (seen) =>
    (
      await takePicture({
        contents: current().contents,
        area: seen.area,
        black: async () => seen.black,
      })
    ).picture;

  async function samePlaces(frame, places) {
    const seen = await look();
    if (!frame || seen.page !== frame.page) return places.map(() => false);
    const parts = places.map((p) => areas.toPicture(frame, p));
    return sameParts(frame.picture, await pictureOf(seen), undefined, parts);
  }

  const sight = {
    look,
    /** The words as the page itself has them, so no picture has to be read. */
    findWords: async ({ texts, area }, words, box = area) =>
      texts
        .filter((t) => areas.touches(t, box))
        .flatMap((t) => {
          const from = plain(t.text).indexOf(plain(words));
          return from < 0
            ? []
            : [{ ...partOf(t, from, plain(words)), sure: 1 }];
        }),
    inWindow: async (now, { area }) => {
      const part = areas.partIn(now, area);
      return part && { ...part, cover: now.isFree ? null : "same" };
    },
  };
  const finder = createFinder({
    computer: {
      frame: async (ref) => {
        const page = await read();
        const control = page.controls.find((c) => c.ref === ref);
        const old = newest?.shown.find((c) => c.ref === ref);
        if (!control || (old && old.name !== control.name)) throw gone();
        return { ...control, isFree: await isOnTop(page.tab, page, ref) };
      },
    },
    sight,
    changed: async (frame) => {
      const seen = await look();
      if (!isUnmoved(seen, frame)) return true;
      return !isSame(frame.picture, await pictureOf(seen));
    },
    same: samePlaces,
    newest: () => newest,
  });

  /** What the page says, or one box. ref: a handle, or a number of the last View. */
  async function text(ref) {
    const page = await read();
    if (isPrivate(page))
      throw Object.assign(Error(notLooking), { code: "refused" });
    if (ref != null) {
      const handle =
        typeof ref === "number" ? newest?.controls[ref - 1]?.ref : ref;
      return { text: textOf(page, handle), whole: true };
    }
    // From where it is scrolled to.
    const from = page.texts.filter((t) => t.y + t.h > 0);
    const all = from.map((t) => t.text).join("\n");
    return {
      text: all.slice(0, MOST_TEXT),
      whole: all.length <= MOST_TEXT && !page.blind.length,
    };
  }

  return {
    read,
    text,
    capture,
    /** For each of these places in the page: does it still look as in that picture? */
    same: async (frameId, places) => samePlaces(frames.get(frameId), places),
    async find(target, frameId, use) {
      const frame = frames.get(frameId);
      if (!frame) return none("unsure");
      return finder(target, frame, use).catch(({ code }) =>
        none(code === "stale" ? "gone" : "unsure"),
      );
    },
  };
}

module.exports = { createLook };
