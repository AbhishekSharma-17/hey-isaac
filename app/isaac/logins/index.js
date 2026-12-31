// Logins: finds out which saved login fits the page in front, asks the user, and
// lets the computer's library fill it in. No password, no username and no list of
// sites ever comes here, so nothing here can give one away (docs/PASSWORDS.md).
const { check } = require("../contracts");
const { fault, later, within } = require("../hands/faults");
const { webAddress } = require("../hands/address");
const { plain } = require("../hands/words");

const MINUTE = 60_000;
const LIMITS = {
  usual: 10_000,
  unlock: 90_000, // the finger, or a master password
  fill: 60_000,
  mayLeave: 5000,
  approved: MINUTE, // from the answer to the first letter (PWD-5)
  wholeSignIn: 2 * MINUTE, // and until the password on a second page is in
  nextPage: 20_000,
  again: 250, // between two looks for that page
  watched: 2 * MINUTE, // after a fill
  typing: 4 * MINUTE, // of a new login into its window. Tasks waits a little longer
  glance: 500, // is that window closed, or the task over?
};
const mostPicks = 30;
const windows = ["add", "list", "setup", "move"];
/** What was in the way of filling in, as the library calls it. */
const whys = [
  "name_box_covered",
  "name_not_in",
  "no_password_box",
  "no_return",
  "page_changed",
  "password_box_covered",
  "password_not_in",
];
/** Errors of the library that say something. All else about them stays unsaid. */
const codes = ["locked", "stale", "stopped", "not_emptied", "timeout"];

/** What the user reads when their logins don't open. Settings says it too. */
const closed = (tr) => ({
  keychain_locked: tr(
    "Your Mac’s keychain is locked. Unlock it in the app Keychain Access, then say carry on.",
  ),
  entry_changed: tr(
    "Someone changed Isaac’s entry in the keychain, so your logins stay closed. Settings says what you can do. Sign in yourself this time, then say carry on.",
  ),
  chip_gone: tr(
    "The key in your Mac’s security chip is gone, so your logins don’t open. Settings says what you can do. Sign in yourself this time, then say carry on.",
  ),
  file_refused: tr(
    "Isaac didn’t write this file, so your logins stay closed. Settings says what you can do. Sign in yourself this time, then say carry on.",
  ),
  too_many: tr(
    "Too many wrong tries, so your logins stay locked for a moment. Say carry on to try again.",
  ),
  locked: tr("Your logins are locked. Say carry on to try again."),
});

/** Why this page can't be filled in. Without these words nobody knows what to do. */
const unfit = (tr, site) => ({
  no_browser: tr(
    "I fill in logins only in Safari, Chrome and Dia. Please sign in, then say carry on.",
  ),
  no_box: tr(
    "I don’t see one clear place for a username and password here. Click into the username box, then say carry on.",
  ),
  not_secure: tr(
    "This page isn’t protected (https), so I don’t fill in a password here. Please sign in, then say carry on.",
  ),
  in_a_frame: tr(
    "The sign-in on this page belongs to another website, so I don’t fill it in. Please sign in, then say carry on.",
  ),
  cannot_check: site
    ? tr(
        "I couldn’t read the sign-in page of {site}. Click into the username box, then say carry on.",
        { site: nameOf(site) },
      )
    : tr(
        "I couldn’t read this sign-in page. Click into the username box, then say carry on.",
      ),
});
const nameOf = (site) => site.replace("https://", "");

/** The hint only sorts. All that fit are still there. */
function sorted(logins, hint) {
  const wanted = plain(hint).split(" ").filter(Boolean);
  const score = ({ label }) => {
    const words = plain(label).split(" ");
    return wanted.filter((w) => words.includes(w)).length;
  };
  return logins.toSorted((a, b) => score(b) - score(a));
}

/**
 * createLogins({ computer, gate, personal, tell, tr }) offers what parts.js lists
 * for "logins". tell(text): a sentence for the user outside of any task.
 */
function createLogins({
  computer,
  gate,
  personal,
  tell,
  tr,
  now = Date.now,
  limits: given,
}) {
  const limits = { ...LIMITS, ...given };
  const says = closed(tr);
  const canFill = computer.supports("logins.fill");
  const isOn = () => canFill && personal.get("passwords") === true;
  let watchedUntil = 0; // what is read before then may show a password
  let last = null; // the state, as it was at the last look
  // A locked keychain: task -> its epoch when it was told. That goes up only when
  // the user does something, and until then the keychain is left alone.
  let stuck = null;
  let saidNo = new Map(); // a no at the question or the finger, in the same way
  let warnedOf = null;

  /** In the same moment, so that nothing fits between mayAct and the library. */
  async function call(name, ...args) {
    try {
      const wait = limits[name] ?? limits.usual;
      return await within(wait, computer.logins[name](...args));
    } catch (error) {
      // Its message could say anything, so it goes nowhere, not even to the log.
      throw fault(codes.includes(error?.code) ? error.code : "failed", "");
    }
  }

  async function look() {
    last = check("LoginState", await call("state"));
    const { broken, endsAt, keychain, place } = last;
    if (broken === "keychain_locked") stuck ??= new Map();
    const isEnding = place === "keychain" && keychain === "ends_soon";
    if (isEnding && endsAt && warnedOf !== endsAt) warn(endsAt);
    return last;
  }
  /** PWD-13, two days before. Once for each end. */
  function warn(endsAt) {
    warnedOf = endsAt;
    const day = new Date(endsAt).toLocaleDateString("en", { weekday: "long" });
    tell(
      tr(
        "Your Keychain logins stop working on {day}. You can move them to Isaac’s own store in Settings, under Passwords.",
        { day },
      ),
    );
  }

  async function lock() {
    if (canFill) await call("lock");
  }
  const lockNow = () =>
    lock().catch(({ code }) => console.error("Locking the logins:", code));

  // The second line: the library locks by itself too.
  if (canFill) {
    // The computer tells it only to those who asked once.
    Promise.resolve(computer.lockState()).catch(() => {});
    computer.on("lock", ({ state }) => {
      if (["locked", "sleeping"].includes(state)) lockNow();
      // Some computers run for days, and the user is back now.
      else if (isOn() && !stuck)
        look().catch(({ code }) => console.error("Logins:", code));
    });
    personal.on("change", (key, value) => {
      if (key === "passwords" && value !== true) lockNow();
    });
  }

  // ---- One sign-in

  /** { pageId, windowId, site, asks }, or null if this page can't be filled. */
  const pageNow = async () => fillable(await call("page"));
  function fillable(page) {
    const url = webAddress(page?.site);
    const { pageId, windowId, asks } = page ?? {};
    const isWhole =
      [pageId, windowId].every((id) => id && typeof id === "string") &&
      ["username", "password", "both"].includes(asks);
    return !page?.refused && isWhole && url?.protocol === "https:"
      ? { pageId, windowId, site: url.origin, asks }
      : null;
  }
  async function matches({ pageId }) {
    const found = await call("matches", pageId);
    return found.map((login) =>
      check("Login", { ...login, voice: login?.voice === true }),
    );
  }

  /** The login the user chose for this page and until when, or null for a no. */
  async function ask(logins, page, { taskId, caller }) {
    const isOne = logins.length === 1;
    const { answer, pick, endedAt } = await gate.ask({
      taskId,
      kind: "password",
      app: "Isaac",
      target: page.site,
      voice: isOne && logins[0].voice,
      content: tr("Isaac will fill it and press Sign in once."),
      receipt: [
        ...(isOne ? [{ label: tr("Login"), value: logins[0].label }] : []),
        ...(caller ? [{ label: tr("Asked by"), value: caller }] : []),
      ],
      ...(!isOne && { picks: logins.map((l) => l.label) }),
    });
    const login = logins[isOne ? 0 : pick];
    if (answer !== "yes" || !login) return null;
    return {
      login,
      page,
      answeredAt: endedAt,
      until: endedAt + limits.approved,
    };
  }

  /** The page after the username, once it asks for the password. */
  async function nextPage(go) {
    const end = now() + limits.nextPage;
    while (now() < end) {
      const page = await go(pageNow);
      if (page && page.asks !== "username") return page;
      await later(limits.again);
    }
    return null;
  }

  /** The yes is for this login on this very page, and only for a while. */
  async function fillPage({ login, page: { pageId }, until }, go) {
    const page = await go(pageNow);
    if (page?.pageId !== pageId || now() > until)
      return { result: "needs_user", why: "page_changed" };
    watchedUntil = Infinity;
    try {
      return await go(() =>
        call("fill", { pageId, id: login.id, press: true }),
      );
    } finally {
      watchedUntil = now() + limits.watched;
    }
  }

  const locked = (why, { taskId, epoch }) => {
    if (why === "keychain_locked") {
      stuck = new Map([...(stuck ?? []), [taskId, epoch]]);
      last = last && { ...last, broken: why }; // Settings shows it too
    }
    return { result: "locked", says: says[why] ?? says.locked };
  };

  function declined({ taskId, epoch }) {
    saidNo = new Map([...saidNo, [taskId, epoch]]);
    return { result: "declined" };
  }

  async function signIn(hint, task, go) {
    const front = await go(() => call("page"));
    const page = fillable(front);
    if (!page) {
      const why = front?.refused;
      // “cannot_check_window”: the rest is for the log.
      const known = /^cannot_check/.test(why) ? "cannot_check" : why;
      const says = unfit(tr, webAddress(front?.site)?.origin)[known];
      return { result: "needs_user", ...(says && { says, why }) };
    }
    const { place, keychain, ways, broken, locked: isLocked } = await go(look);
    // With the chip's key gone the master password still opens the store.
    const canOpen =
      !broken ||
      (["chip_gone", "entry_changed"].includes(broken) &&
        ways.includes("password"));
    if (!canOpen) return locked(broken, task);
    if (!place || (place === "keychain" && keychain === "ended"))
      return { result: "needs_user" };
    if (isLocked) {
      const got = await go(() => call("unlock", page.pageId));
      if (got === "declined") return declined(task);
      if (got !== "open") return locked(got?.cannot ?? got, task);
      // The page may have changed behind that window.
      if ((await go(pageNow))?.pageId !== page.pageId)
        return { result: "needs_user" };
    }
    let fitting = await go(() => matches(page));
    // Like a browser: a login that isn't there yet can be typed in right now.
    if (!fitting.length && !task.caller && (await add(page, go, task)))
      fitting = await go(() => matches(page));
    fitting = sorted(fitting, hint);
    if (!fitting.length)
      return {
        result: "no_match",
        says: tr(
          "I have no saved login for {site}. Please sign in, then say carry on.",
          { site: nameOf(page.site) },
        ),
      };
    if (fitting.length > mostPicks)
      return {
        result: "needs_user",
        says: tr(
          "More than {n} saved logins fit here. Please sign in, then say carry on.",
          { n: mostPicks },
        ),
      };
    let yes = await ask(fitting, page, task);
    if (!yes) return declined(task);

    let { result, why } = await fillPage(yes, go);
    if (result === "next_page") {
      const next = await nextPage(go);
      if (next?.windowId !== page.windowId)
        return { result: "needs_user", why: "no_second_page" };
      const until = yes.answeredAt + limits.wholeSignIn;
      yes = { ...yes, page: next, until };
      if (next.site !== page.site) {
        // Another address is another question, and only if this login knows it.
        const { id } = yes.login;
        const same = (await go(() => matches(next))).filter((l) => l.id === id);
        if (!same.length) return { result: "wrong_site" };
        yes = await ask(same, next, task);
        if (!yes) return declined(task);
      }
      ({ result, why } = await fillPage(yes, go));
    }
    // Only one Return for the username, so a second “next page” is the user's.
    if (result === "next_page") return { result: "needs_user" };
    check("LoginResult", result);
    if (result === "locked") return locked("locked", task);
    return {
      result,
      ...(result === "filled" && { label: yes.login.label }),
      ...(whys.includes(why) && { why }),
    };
  }

  /**
   * The computer's own window for a new login, with name and address filled in. True
   * once the user saved it. It stays open if the task ends or they take their time.
   */
  async function add({ site, name }, go, { isOver = () => false } = {}) {
    const known = { ...(site && { site }), ...(name && { name }) };
    const closed = await go(() => ({
      end: computer.logins.window("add", known).then(
        (answer) => ({ saved: answer?.saved === true }),
        () => ({ saved: false }),
      ),
    }));
    stuck = null;
    const until = now() + limits.typing;
    while (now() < until && !isOver()) {
      const end = await Promise.race([closed.end, later(limits.glance)]);
      if (end) return end.saved;
    }
    return false;
  }

  /** “Save this in the vault”. */
  async function save({ name }, { other, isOver }) {
    if (!isOn())
      return {
        saved: false,
        says: tr(
          "Saving logins is off. You can switch it on in Settings, under Passwords.",
        ),
      };
    const page = await other(() => call("page").catch(() => null));
    const site = webAddress(page?.site)?.origin;
    const saved = await add({ site, name }, other, { isOver });
    return { saved };
  }

  async function fill({ hint, ...task }, { other }) {
    if (!isOn()) return { result: "needs_user" };
    if (task.epoch <= saidNo.get(task.taskId)) return { result: "declined" };
    if (stuck && !(task.epoch > stuck.get(task.taskId)))
      return locked("keychain_locked", task);
    stuck = null;
    /** Only while the task may act and the feature is still on. */
    const go = (run) =>
      other(() => {
        if (!isOn()) throw fault("stopped", "");
        return run();
      });
    try {
      return await signIn(hint, task, go);
    } catch (error) {
      const { code } = error;
      if (code === "not_emptied")
        tell(
          tr(
            "I stopped, but I couldn’t empty the password box. Please empty it yourself.",
          ),
        );
      if (code === "locked") return locked(code, task);
      // It may still be typing.
      if (!codes.includes(code) || code === "timeout") await lockNow();
      await go(async () => {}); // a stopped task ends as “stopped”
      return { result: "needs_user" };
    }
  }

  return {
    isOn,
    isWatching: () => now() < watchedUntil,
    fill,
    save,
    async state(again) {
      if (stuck && !again && last) return last;
      stuck = null;
      return look();
    },
    async window(which) {
      if (!windows.includes(which)) throw fault("failed", "");
      try {
        await computer.logins.window(which);
      } catch {
        throw fault("failed", tr("This window didn’t open. Try again."));
      }
      stuck = null; // the user did something
    },
    lock,
    async mayLeave({ app, at, texts, picture }) {
      if (at >= watchedUntil) return true;
      const given = { app, at, texts, ...(picture && { picture }) };
      const isFine = await call("mayLeave", given).catch(() => false);
      return isFine === true;
    },
  };
}

module.exports = { createLogins };
