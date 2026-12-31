// A pretend library for logins. It answers like sections 2 to 5 of the design say,
// its refusals included, and it is the only place in the tests that knows a password.
const { createHash } = require("node:crypto");
const { moods } = require("./part");

const fail = (code) => Object.assign(Error("Pretend: " + code), { code });
const MINUTE = 60_000;

// Made up. None of these may ever come out of the library.
const secrets = {
  username: "bo.secret-user",
  password: "p@ss-Made-Up 77",
  site: "https://hidden-shop.example.org",
};
const amazon = {
  id: "0a".repeat(16),
  label: "Amazon, work",
  username: secrets.username,
  password: secrets.password,
  sites: ["https://www.amazon.in", secrets.site],
  protected: false,
  voice: true, // a spoken yes is enough. false: “click only”
};
const secondAmazon = {
  ...amazon,
  id: "0b".repeat(16),
  label: "Amazon, home",
  username: secrets.username + "-2",
  password: secrets.password + "-2",
};

const originOf = (url) => {
  const at = URL.parse(url ?? "");
  return at?.protocol === "https:" && !at.username && !at.password
    ? at.origin
    : null;
};

/**
 * library({ saved, hands, … }) -> { functions, calls, next, now(), change() }
 * hands: what the real one does at the browser.
 *   page() -> null or { app, window?, key, url, boxes: { username?, password? }, isFramed?, isUnknown? }.
 *             A box is the text in it now. key: another one is another page.
 *   write(kind, letter), empty(kind), enter()
 *   shows(password, { app, texts, picture }) -> is it in there?
 * turn(): goes up with every releaseAll. clock(): the time.
 */
function library({
  saved = [amazon],
  hands,
  turn = () => 0,
  clock = Date.now,
  ...start
}) {
  let now = {
    place: "own", // "keychain", or null before the setup
    locked: true,
    ways: ["chip", "password"],
    broken: undefined,
    keychain: "never",
    endsAt: undefined,
    finger: "open", // what the user does at the finger window
    ...start,
  };
  const calls = [];
  const mood = moods();
  let locks = 0;
  let kept = null; // { password, app, until } of the last fill
  const change = (more) => (now = { ...now, ...more });
  const idOf = (...what) =>
    createHash("sha256").update(JSON.stringify(what)).digest("hex");

  /** The page now, or why it can't be filled. */
  async function look() {
    const page = await hands.page();
    if (!page) return { refused: "no_browser" };
    if (!Object.keys(page.boxes).length)
      return { refused: "no_box", site: originOf(page.url) };
    if (page.isUnknown) return { refused: "cannot_check" };
    if (page.isFramed) return { refused: "in_a_frame" };
    if (!originOf(page.url)) return { refused: "not_secure" };
    const { app, window, key, url } = page;
    return {
      ...page,
      site: originOf(url),
      pageId: idOf(app, window, key),
      windowId: idOf(app, window),
    };
  }
  const bare = (site) => site.replace("://www.", "://");
  const fits = (login, site) => login.sites.some((s) => bare(s) === bare(site));

  async function fill({ pageId, id, press }) {
    if (now.locked || now.broken) return "locked";
    const mine = turn() + locks;
    const mayGo = () => {
      if (turn() + locks !== mine) throw fail("stopped");
    };
    const login = saved.find((l) => l.id === id);
    if (!login) return "no_match";
    /** The same page and an empty box, right before the first letter. */
    async function check(kind) {
      const page = await look();
      if (page.refused) return "needs_user";
      if (!fits(login, page.site)) return "wrong_site";
      if (page.pageId !== pageId) return "needs_user";
      return page.boxes[kind] === "" ? null : "needs_user";
    }
    async function write(kind, text) {
      try {
        for (const letter of text) {
          mayGo();
          await hands.write(kind, letter);
        }
        mayGo();
      } catch (error) {
        await hands.empty(kind).catch(() => {
          throw fail("not_emptied");
        });
        throw error;
      }
    }
    const { boxes, app } = await look();
    if (login.protected && now.finger !== "open") return now.finger;
    if (boxes?.username != null) {
      const no = await check("username");
      if (no) return no;
      await write("username", login.username);
      if (boxes.password == null) {
        if (press) await hands.enter();
        return "next_page";
      }
    }
    const no = await check("password");
    if (no) return no;
    kept = { password: login.password, app, until: Infinity };
    try {
      await write("password", login.password);
      if (press) await hands.enter();
    } finally {
      kept = { ...kept, until: clock() + 2 * MINUTE };
    }
    return "filled";
  }

  const answers = {
    "logins.state": () => {
      const { place, locked, ways, broken, keychain, endsAt } = now;
      return {
        ...{ place, locked, ways, keychain },
        ...(broken && { broken }),
        ...(endsAt && { endsAt }),
      };
    },
    "logins.page": async () => {
      const { pageId, windowId, site, boxes, refused } = await look();
      if (refused) return { refused, ...(site && { site }) };
      const asks =
        boxes.password == null
          ? "username"
          : boxes.username == null
            ? "password"
            : "both";
      return { pageId, windowId, site, asks };
    },
    "logins.unlock": () => {
      if (now.broken) return { cannot: now.broken };
      if (now.finger === "open") change({ locked: false });
      return now.finger;
    },
    "logins.matches": async (pageId) => {
      if (now.locked || now.broken) return [];
      const page = await look();
      if (page.refused || page.pageId !== pageId) return [];
      return saved
        .filter((l) => fits(l, page.site))
        .map(({ id, label, protected: isProtected, voice }) => ({
          id,
          label,
          protected: isProtected,
          voice,
        }));
    },
    "logins.fill": async (given) => ({ result: await fill(given) }),
    "logins.lock": () => {
      locks++;
      change({ locked: true });
      if (kept) kept = { ...kept, password: null };
    },
    // types: what the user saves in that window, or nothing if they close it
    "logins.window": async (which, known) => {
      const { types } = now;
      if (types && which === "add")
        saved.push({
          ...amazon,
          id: "0c".repeat(16),
          sites: [known.site],
          ...types,
        });
      return which === "add" ? { saved: !!types } : now.window;
    },
    // Nothing kept any more, but still inside the 2 minutes: nobody can say.
    "logins.mayLeave": async ({ app, at, texts, picture }) => {
      const isOther = app != null && app !== kept?.app;
      if (!kept || isOther || at >= kept.until) return true;
      if (kept.password == null) return false;
      return !(await hands.shows(kept.password, { app, texts, picture }));
    },
  };
  const functions = Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      async (...args) => {
        calls.push([name, ...args]);
        return mood.apply(name, () => answer(...args));
      },
    ]),
  );
  return { functions, calls, next: mood.next, now: () => now, change };
}

/** As typed, and as it stands in a web address. */
const holds = (text, password) =>
  [password, encodeURIComponent(password)].some((p) => text.includes(p));

/**
 * The hands for the pretend computer. A control with `login: "username"` or the
 * role "password box" is a box of the page. `filled(kind, now)` in the start
 * values runs at the Return and changes the page.
 */
const onPretend = (c) => {
  const boxOf = (kind) =>
    c
      .now()
      .controls.find((b) =>
        kind === "password" ? b.role === "password box" : b.login === kind,
      );
  const set = (kind, change) => {
    const box = boxOf(kind);
    if (!box) throw fail("stale");
    c.change({
      controls: c
        .now()
        .controls.map((b) =>
          b === box ? { ...b, text: change(b.text ?? "") } : b,
        ),
    });
  };
  return {
    async page() {
      const { app, page, web, windowNumber, isFramed } = c.now();
      if (!page) return null;
      const boxes = Object.fromEntries(
        ["username", "password"].flatMap((kind) => {
          const box = boxOf(kind);
          return box ? [[kind, box.text ?? ""]] : [];
        }),
      );
      return {
        app: app.pid,
        window: windowNumber,
        key: page.url,
        url: page.url,
        boxes,
        isFramed,
        isUnknown: web === "empty",
      };
    },
    async write(kind, letter) {
      set(kind, (text) => text + letter);
      await c.now().onLetter?.(kind);
    },
    async empty(kind) {
      if (c.now().cannotEmpty) throw fail("failed");
      set(kind, () => "");
    },
    async enter() {
      await c.now().onEnter?.(c);
    },
    async shows(password, { texts, picture }) {
      return [...texts, Buffer.from(picture ?? "").toString()].some((t) =>
        holds(t, password),
      );
    },
  };
};

module.exports = { amazon, holds, library, onPretend, secondAmazon, secrets };
