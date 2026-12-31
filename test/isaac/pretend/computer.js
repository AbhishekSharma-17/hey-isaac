// A pretend computer that fits app/isaac/platform.js. It has one window with
// controls, remembers what was done to it, and can be told to misbehave.
// Its answers and error codes are those of native/mac.
const { functions } = require("../../../app/isaac/platform");
const { library, onPretend } = require("./logins");
const { moods } = require("./part");

const fail = (code, message = code) => Object.assign(Error(message), { code });
const boxes = ["text box", "search box", "combo box", "password box"];
const kinds = [
  "move",
  "click",
  "double_click",
  "right_click",
  "drag",
  "draw",
  "scroll",
];
const done = (via, more) => ({ status: "done", via, ...more });

const inside = (b, { x, y }) =>
  x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
const covers = (a, b) =>
  a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;
const touches = (a, b) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isWeb = (url) => /^https?:$/.test(URL.parse(url)?.protocol ?? "");

/**
 * computer({ controls: [{ ref, role, name, x, y, w, h, does }], page, apps, … })
 * `does` runs when the control is pressed or clicked. The role "password box"
 * can't be read or filled, as on a real Mac.
 *
 * calls: every call as [name, ...arguments]. next(name, mood): see part.js.
 * change({ … }): the screen changes. tell(event, …): "hotkey", "user", "lock" …
 *
 * A picture is JSON with what it would show, `text` of a control included. So a
 * test sees at once if a password box went out without a mask.
 */
function computer(start = {}) {
  let now = {
    // Not the size of a picture, so that mixing up pixels and points shows.
    screen: { x: 0, y: 0, w: 2000, h: 1000 },
    app: { pid: 100, name: "Demo", bundle: "test.demo" },
    window: { x: 0, y: 0, w: 1000, h: 700, title: "Demo", modal: false },
    controls: [],
    apps: [],
    page: null, // { url }
    links: {}, // ref -> address
    fileOf: {}, // ref -> { path, kind }: what a row of the Finder stands for
    words: [], // { text, x, y, w, h }
    files: [], // { path, name }
    people: [],
    clipboard: { text: "", secret: false, copiedFrom: null },
    volume: 50,
    muted: false,
    playing: [], // names of the apps that play sound
    sound: false, // what sound.playedBetween answers while it is watching
    passwordActive: false, // a password box has the keyboard. null: nobody can tell
    web: undefined, // null, "read" or "empty". Without it, what fits to `page`
    frames: [], // addresses of web pages inside the page
    layer: 0, // of the window
    over: [], // windows above it: { x, y, w, h, pid, layer }
    icons: null, // [{ pid, name, menu }]: the icons in a Mac's menu bar. menu is like `menus`
    menus: null, // { "File": { "Save": action } }. Without it, every menu is there
    taken: [], // shortcuts that another app has
    ready: true, // text recognition is prepared
    locked: false,
    permissions: {},
    macQuestion: null, // { text, buttons }: what macOS itself asks
    watch: null, // what a recording listens with: { on, ended }. See `watches`
    ...start,
  };
  const watching = new Set(); // who
  let turn = 0;
  const calls = [];
  const listeners = [];
  const typed = [];
  const mood = moods();
  const change = (more) => (now = { ...now, ...more });

  const control = (ref) => {
    const found = now.controls.find((c) => c.ref === ref);
    if (!found) throw fail("stale", "this control is gone");
    return found;
  };
  const box = ({ x = 0, y = 0, w = 10, h = 10 }) => ({ x, y, w, h });
  const hit = (c) => c?.does?.({ change, now });
  const bad = (message) => fail("bad_request", message);
  const allowed = (what) => {
    if (now.permissions[what] === false) throw fail("no_permission");
  };
  const topAt = (at) => now.controls.findLast((c) => inside(box(c), at));
  const isOnTop = (ref) => {
    const { x, y, w, h } = box(control(ref));
    return topAt({ x: x + w / 2, y: y + h / 2 })?.ref === ref;
  };
  const enabled = (ref) => {
    const c = control(ref);
    if (c.state?.disabled) throw fail("disabled");
    return c;
  };
  const noPassword = (c) => {
    if (c.role === "password box") throw fail("password");
    return c;
  };
  const mayType = (app) => {
    if (app == null) throw bad("'app' is missing");
    if (now.passwordActive !== false) throw fail("password");
    if (app !== now.app.pid) throw fail("not_in_front");
  };
  const picture = ({ area, mask = [], longest = 1600 }) => {
    allowed("screen");
    const shown = area ? box(area) : now.screen;
    if (!touches(shown, now.screen)) throw bad("this area is on no screen");
    const seen = [...now.controls, ...now.words].filter(
      (c) => touches(box(c), shown) && !mask.some((m) => covers(m, box(c))),
    );
    const scale = Math.min(1, longest / Math.max(shown.w, shown.h));
    return {
      picture: Buffer.from(
        JSON.stringify(
          seen.map(({ role, name, text }) => ({ role, name, text })),
        ),
      ),
      width: Math.round(shown.w * scale),
      height: Math.round(shown.h * scale),
      area: shown,
      hidden: mask.filter((m) => touches(m, shown)).length,
      ms: 1,
    };
  };
  const set = (ref, more) =>
    change({
      controls: now.controls.map((c) =>
        c.ref === ref ? { ...c, ...more } : c,
      ),
    });
  const toFront = (fits) => {
    if (fits(now.app)) return;
    const app = now.apps.find(fits);
    if (!app) throw fail("not_found");
    change({ app, apps: [...now.apps.filter((a) => a !== app), now.app] });
  };
  const file = (path) => {
    if (!now.files.some((f) => f.path === path)) throw fail("not_found");
  };
  function choose(menu, path) {
    let at = menu;
    for (const title of path) {
      const titles = Object.keys(at);
      const fits = titles.filter((t) => t.replace(/…$/, "") === title);
      if (fits.length > 1) throw fail("ambiguous", "two items have this name");
      if (!fits.length)
        throw Object.assign(fail("not_found", "there is no such menu item"), {
          titles,
        });
      at = at[fits[0]];
    }
    if (at === "disabled") throw fail("disabled");
    if (typeof at === "function") at();
    else if (menu !== now.menus && typeof at === "object")
      return { titles: Object.keys(at) }; // only an icon's menu tells
    return done("accessibility");
  }
  const added = [];
  const add = (item) => {
    const id = "new-" + (added.length + 1);
    added.push({ id, ...item });
    return done("system", { id });
  };
  const remove = (id) => {
    const at = added.findIndex((item) => item.id === id);
    if (at < 0) throw fail("not_found");
    added.splice(at, 1);
    return done("system");
  };

  const answers = {
    permissions: () => ({
      control: true,
      screen: true,
      contacts: "yes",
      calendar: "yes",
      reminders: "yes",
      ...now.permissions,
    }),
    askPermission: () => true,
    read: (app, { texts, max = 150, budgetMs = 250, covered = [] } = {}) => {
      allowed("control");
      if (!(max >= 1 && max <= 1000)) throw bad("'max' must be 1 to 1000");
      if (!(budgetMs >= 20 && budgetMs <= 4000))
        throw bad("'budgetMs' must be 20 to 4000");
      if (covered.length > 20) throw bad("'covered' takes up to 20");
      if (/1password|bitwarden|keepass/i.test(now.app.name))
        throw fail("refused", "this is a password manager");
      if (!now.window) throw fail("not_found", "the app has no open window");
      return {
        web: now.web === undefined ? (now.page ? "read" : null) : now.web,
        webAreas: [...(now.page ? [now.page.url] : []), ...now.frames].map(
          (url) => ({ url, empty: false, ...box(now.pageAt ?? now.window) }),
        ),
        passwordActive: now.passwordActive,
        app: now.app,
        window: { id: now.window && 1, ...now.window },
        controls: now.controls
          .slice(0, max)
          .map(
            ({
              does,
              text,
              hidden,
              ref,
              role = "button",
              name = "",
              ...c
            }) => ({
              ...c,
              ...box(c),
              ref,
              role,
              name,
              ...(boxes.includes(role) && { filled: !!text }),
              ...(covered.includes(ref) && { covered: !isOnTop(ref) }),
            }),
          ),
        ...(texts && { texts: now.words }),
        complete: now.controls.length <= max,
        ...(now.controls.length > max && { why: "many" }),
        elements: now.controls.length,
        ms: 1,
        waited: false,
      };
    },
    frame: (ref) => {
      const c = control(ref);
      return { ...box(c), visible: !c.hidden };
    },
    readText: (ref) => {
      const { role, name, text } = noPassword(control(ref));
      if (boxes.includes(role)) return { text: text ?? "", whole: true };
      if (!text && !name) throw fail("not_available");
      return { text: text ?? name, whole: true };
    },
    "page.address": () => now.page && { ...now.page, app: now.app },
    "links.addressAt": (ref) => (control(ref), now.links[ref] ?? null),
    "links.fileAt": (ref) => (
      control(ref),
      now.fileOf[ref] ?? { path: null, kind: null }
    ),
    capture: (options = {}) => picture(options),
    prepareWords: () => now.ready,
    findWords: (words, area, options = {}) => {
      if (!now.ready) throw fail("not_ready");
      const { area: shown } = picture({ area, ...options });
      const plain = words.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
      // Whole words only: "Send" isn't found in "Sender".
      const whole = RegExp(
        `(?<![\\p{L}\\p{N}])${plain}(?![\\p{L}\\p{N}])`,
        "iu",
      );
      const { mask = [] } = options;
      return now.words
        .filter((w) => whole.test(w.text) && touches(box(w), shown))
        .filter((w) => !mask.some((m) => touches(m, box(w))))
        .map((w) => ({ ...w, sure: 1 }));
    },

    press: (ref) => {
      hit(enabled(ref));
      return done("accessibility");
    },
    setText: (ref, text) => {
      if (typeof text !== "string") throw bad("'text' is missing");
      const { role } = noPassword(control(ref));
      if (now.passwordActive !== false) throw fail("password");
      if (!boxes.includes(role)) throw fail("not_available");
      enabled(ref);
      set(ref, { text });
      return done("accessibility");
    },
    selectText: (ref) => (noPassword(control(ref)), done("accessibility")),
    menu: (path, app) => {
      if (app == null) throw bad("'app' is missing");
      if (!now.menus) return done("accessibility");
      return choose(now.menus, path);
    },
    "icons.list": () => now.icons.map(({ menu, ...app }) => app),
    "icons.menu": (path, app) => {
      const icon = now.icons.find((i) => i.pid === app);
      if (!icon?.menu) throw fail("not_available", "this icon has no menu");
      return choose(icon.menu, path);
    },
    scrollIntoView: (ref) => {
      if (control(ref).fixed) throw fail("not_available");
      const at = box(control(ref));
      set(ref, { hidden: false });
      return done("accessibility", { at });
    },
    pointer: (step) => {
      if (!kinds.includes(step.kind)) throw bad("unknown kind");
      if (step.app == null && step.ref == null)
        throw bad("'app' or 'ref' is missing");
      if (step.kind === "scroll" && !step.down && !step.right)
        throw bad("scroll needs 'down' or 'right' in lines");
      if (step.kind === "drag" && !(step.x2 != null && step.y2 != null))
        throw bad("'x2' or 'y2' is missing");
      const at = step.ref ? box(control(step.ref)) : null;
      const [x, y] = at
        ? [at.x + at.w / 2, at.y + at.h / 2]
        : (step.path ?? [step.x, step.y]);
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw bad("'x' or 'y' is missing");
      if (["click", "double_click"].includes(step.kind)) {
        if (step.ref && !isOnTop(step.ref))
          throw fail("covered", "something else is on top of it");
        const c = topAt({ x, y });
        if (!c?.state?.disabled) hit(c);
      }
      return done("input", { x, y });
    },
    keys: (chord, { app } = {}) => {
      if (!chord) throw bad("'chord' is missing");
      mayType(app);
      typed.push({ chord });
      return done("input");
    },
    type: (text, { app } = {}) => {
      if (typeof text !== "string") throw bad("'text' is missing");
      if (text.length > 2000) throw bad("too long to type, use setText");
      mayType(app);
      typed.push({ text });
      return done("input");
    },
    releaseAll: () => ({ turn: ++turn }),

    "apps.list": () =>
      [{ ...now.app, front: true }, ...now.apps].map((a) => ({
        path: `/Applications/${a.name}.app`,
        ...a,
      })),
    "apps.front": () => ({ ...now.app, front: true }),
    "apps.open": (wanted) => {
      const fits = now.apps.filter((a) => a.name === wanted);
      if (fits.length > 1) throw fail("ambiguous", "two apps have this name");
      if (fits[0]?.elsewhere)
        throw fail("refused", "this app isn't in an Applications folder");
      if (fits[0]?.slow)
        return done("system", { pid: fits[0].pid, front: false });
      toFront((a) => [a.name, a.bundle].includes(wanted));
      return done("system", { pid: now.app.pid, front: true });
    },
    "apps.quit": (pid) => {
      const app = [now.app, ...now.apps].find((a) => a.pid === pid);
      if (!app) throw fail("not_found", "this app is not open");
      if (app.unsaved) return { status: "unsure", via: "system" };
      const [front, ...apps] = [now.app, ...now.apps].filter((a) => a !== app);
      change({ app: front, apps });
      return done("system");
    },
    "apps.toFront": (pid) => {
      toFront((a) => a.pid === pid);
      return done("system");
    },
    "windows.list": (app) => {
      const { title } = now.window ?? {};
      const own = now.window && { ...box(now.window), title, pid: now.app.pid };
      if (app != null) return own ? [{ ...own, ref: "w1", main: true }] : [];
      const { screen } = now;
      return [
        // Above the screen, because the pretend window begins at its top.
        {
          ...screen,
          y: screen.y - 24,
          h: 24,
          id: 90,
          layer: 24,
          pid: 1,
          app: "Window Server",
        },
        { ...screen, id: 91, layer: 20, pid: 2, app: "Dock", clear: true },
        ...now.over.map((w, i) => ({ id: 50 + i, layer: 0, ...w, ...box(w) })),
        ...(own
          ? [{ ...own, id: 1, layer: now.layer, app: now.app.name }]
          : []),
      ];
    },
    "windows.arrange": () => {
      if (!now.window) throw fail("not_found", "the app has no open window");
      const before = box(now.window);
      return done("accessibility", { before, now: before });
    },
    "files.find": (words) =>
      now.files.filter((f) =>
        f.name.toLowerCase().includes(words.toLowerCase()),
      ),
    "files.open": (path) => {
      file(path);
      if (/\.(app|command|sh|pkg|scpt|terminal|workflow)$/i.test(path))
        throw fail("refused", "opening this would start a program");
      return done("system");
    },
    "files.show": (path) => (file(path), done("system")),
    "tabs.list": () => [],
    "tabs.switch": (ref) => (control(ref), done("accessibility")),
    "tabs.open": (url) => {
      if (!isWeb(url)) throw bad("only http and https addresses");
      change({ page: { url } });
      return done("system");
    },
    "clipboard.info": () => ({
      secret: now.clipboard.secret,
      copiedFrom: now.clipboard.copiedFrom,
      count: 1,
    }),
    "clipboard.read": () => {
      if (now.clipboard.secret) throw fail("refused");
      return { text: now.clipboard.text || null, whole: true, files: [] };
    },
    "clipboard.write": (text) => {
      change({ clipboard: { text, secret: false, copiedFrom: null } });
      return done("system");
    },
    media: (action) => {
      if (!["play", "pause", "next", "previous"].includes(action))
        throw bad("unknown action");
      const { playing } = now;
      if (action === "play" && playing.length)
        throw fail("not_available", `${playing[0]} already plays`);
      if (action === "pause" && !playing.length)
        return done("system", { changed: false });
      // The computer never says if “next” or “previous” reached anyone.
      if (action === "play") change({ playing: ["Music"] });
      if (action === "pause") change({ playing: [] });
      const isSure = ["play", "pause"].includes(action);
      return {
        ...done("system", { changed: true, playing: now.playing }),
        ...(!isSure && { status: "unsure" }),
      };
    },
    volume: (level = null, muted = null) => {
      const before = { level: now.volume, muted: now.muted };
      if (level === null && muted === null) return before;
      const isLoud = level > 0 ? false : now.muted;
      change({ volume: level ?? now.volume, muted: muted ?? isLoud });
      return { status: "done", level: now.volume, muted: now.muted, before };
    },

    "people.find": (name) =>
      now.people.filter((p) =>
        p.name.toLowerCase().includes(name.toLowerCase()),
      ),
    "calendar.add": add,
    "calendar.remove": remove,
    "reminders.add": add,
    "reminders.remove": remove,

    listenKeys: () => ({}),
    "mic.usedByOthers": () => [],
    "sound.watch": (on, who) => {
      if (on) watching.add(who);
      else watching.delete(who);
      return {};
    },
    // null: it wasn't listening, so nobody knows
    "sound.playedBetween": () => (watching.size ? now.sound : null),
    // computer({ voiceOnly: (block) => … }) can take the noise out of the sound.
    lockState: () => ({ locked: now.locked }),

    // `program: { out: "text", code: 0, done? }` in the start values says what every program does.
    "program.start": ({ program }) => {
      if (!program?.startsWith("/")) throw bad("'program' must be a full path");
      const { out = "", code = 0, done } = now.program ?? {};
      return {
        id: 1,
        pid: 200,
        done: done ?? Promise.resolve({ code }),
        on: (listener) => out && listener("out", out),
      };
    },
    "program.write": () => ({ status: "done" }),
    "program.end": () => ({ status: "done" }),
    "program.owns": () => ({ ours: false }),
    "program.freeze": () => ({ status: "done", frozen: 1, running: 0 }),
    "program.resume": () => ({ status: "done", resumed: 1 }),
    "program.stop": () => ({ status: "done", stopped: 1, running: 0 }),
    "program.startAsAdmin": () => {
      throw fail("cancelled");
    },
    // A test calls with now().call({ caller, args, … }).
    door: ({ onCall }) => {
      change({ call: onCall });
      return () => change({ call: null });
    },

    "macQuestion.read": () => now.macQuestion,
    "macQuestion.answer": ({ text, button }) => {
      if (now.macQuestion?.text !== text) throw fail("stale");
      if (!now.macQuestion.buttons.includes(button)) throw fail("not_found");
      change({ macQuestion: null });
      return done("accessibility");
    },
    "pauseWindow.show": () => ({ x: 900, y: 10, w: 180, h: 52 }),
    "pauseWindow.hide": () => ({}),
    "hotkeys.register": (id, chord) => {
      if (now.taken.includes(chord)) throw fail("taken");
      return {};
    },
    "hotkeys.release": () => true,
    // computer({ watches: true }) is a Mac that can watch what the user does. A
    // test calls now().watch.on(event), and change({ typing: event }) for a text that
    // only watch.stop({ finish: true }) tells.
    "watch.start": (on, ended) => change({ watch: { on, ended } }),
    "watch.stop": ({ finish } = {}) => {
      const { watch, typing } = now;
      if (finish && typing) watch?.on(typing);
      change({ watch: null, typing: null });
    },
  };

  // computer({ logins: {} }) is a Mac that can fill in logins. See logins.js for
  // what else can stand in there. `vault` is what the test may do to it.
  const vault =
    start.logins &&
    library({
      hands: onPretend({ now: () => now, change }),
      turn: () => turn,
      ...start.logins,
    });
  const made = {
    supports: (name) =>
      functions.includes(name) ||
      (!!start.watches && name.startsWith("watch.")) ||
      ("macQuestion" in start && name.startsWith("macQuestion.")) ||
      (!!start.icons && name.startsWith("icons.")) ||
      (!!start.voiceOnly && name === "sound.voiceOnly") ||
      (!!start.logins && name.startsWith("logins.")),
    on: (event, listener) => {
      const entry = [event, listener];
      listeners.push(entry);
      return () => listeners.splice(listeners.indexOf(entry), 1);
    },
  };
  for (const [name, answer] of Object.entries({
    ...answers,
    ...vault?.functions,
  })) {
    const call = async (...args) => {
      calls.push([name, ...args]);
      return mood.apply(name, () => answer(...args));
    };
    const [group, inner] = name.split(".");
    if (inner) made[group] = { ...made[group], [inner]: call };
    else made[name] = call;
  }
  // This one answers at once, unlike all others.
  made.sound.voiceOnly = () => start.voiceOnly;
  return {
    ...made,
    calls,
    vault,
    typed,
    added,
    change,
    next: mood.next,
    now: () => now,
    tell: (event, message) => {
      for (const [wanted, listener] of [...listeners])
        if (wanted === event) listener({ event, at: Date.now(), ...message });
    },
  };
}

module.exports = { computer };
