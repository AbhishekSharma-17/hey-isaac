// What the Mac library saw while recording, checked once more before anyone gets
// it. The library sends nothing from password boxes and password managers. Here
// go the boxes that only their name or their code gives away.
const eyes = require("../eyes/private");
const { terminals } = require("../hands/cost");
const { isDoubtful: holdsSecret } = require("../recordings/steps");

const isPrivate = (app, title, page) =>
  eyes.isManager(app) ||
  (page && eyes.isPrivatePage(page)) ||
  (title && eyes.isBrowser(app) && eyes.isPrivateTitle(title));

/** The website, never what it was asked for. Only for something in a page, and only if it is certain. */
function siteOf(top) {
  const { protocol, origin } = URL.parse(top ?? "") ?? {};
  return /^https?:$/.test(protocol) ? origin : undefined;
}

// Codes that somebody gets once, and keys. Not the codes of a parcel or a shop.
const codeName =
  /(?<!(?:post(?:al|e)?|zip|country|area|colou?r|promo|coupon|discount|voucher)[\s_-]*)codes?(?!\p{L})|(?<!\p{L})(?:t?otp|[2m]fa|tan|cv[vc]|pin|token(?!\s+name))(?!\p{L})|(?<!\p{L}|(?<!\d)10[\s-]?)digits?(?!\p{L})|pin ?code|two[\s_-]?factor|verif(?:y|i[ck])|authenticat|(?:api|secret|access|private)[\s_-]?key|(?:recovery|seed) phrase|ओटीपी|कोड|one[\s_-]?time|einmal|bestätigung|c[oó]digo|codice|(?<!\p{L})код|验证码|驗證碼|認証コード|認証番号|인증번호/iu;
// A few digits in a box without a name, or named only by an example such as 000000.
const isExample = (name) => !name || /^[\dx•●·*_\s-]{4,}$/i.test(name);
const isCode = ({ name, near, id }, text) =>
  (/^(?:\d[\s-]?){4,8}$/.test(text ?? "") && isExample(name)) ||
  [
    name,
    near,
    id
      ?.replace(/([a-z\d])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4")
      .replaceAll("_", " "),
  ].some((words) => codeName.test(words ?? ""));
// Narrower than for the name of a box: “Item code 10023” is an everyday name.
const codeTold =
  /(?<!\p{L})(?:t?otp|[2m]fa)(?!\p{L})|one[\s-]?time|verif(?:y|i[ck])|(?:security|log-?in|sign-?in|confirmation|access|authentication|sms|your) (?:code|number|pin)(?!\p{L})|(?<!\p{L})(?:pass)?code is|^code(?!\p{L})|copy (?:the )?code|to (?:sign|log) in|ओटीपी|सत्यापन|einmal|bestätigung|c[oó]digo(?! postal)|codice|(?<!\p{L})код|验证码|驗證碼|認証コード|認証番号|인증번호/iu;
/** A name or a title without the code that it tells: “Your OTP is 314159”. */
const withoutCode = (words) =>
  /(?<!\d)\d(?:[ -]?\d){3,7}(?!\d)/.test(words ?? "") && codeTold.test(words)
    ? ""
    : words;

/** One Watched message, or null for what nobody may record. */
function clean(seen) {
  const { at, app, page, top, action, path } = seen;
  // beside: words next to a box that `read` doesn't tell. A repeat wouldn't find
  // them again, so they only say what is private.
  const { beside, ...found } = seen.target ?? {};
  const target = seen.target && { ...found, near: found.near ?? beside };
  if ([page, top].some((address) => isPrivate(app, seen.window, address)))
    return null;
  const window = withoutCode(seen.window);
  const site = siteOf(top);
  const step = {
    ...{ at, app: app.name || app.bundle || "?", window },
    ...(site && { site }),
  };
  if (target && (eyes.isLoginBox(target) || eyes.isPasswordId(target.id)))
    return { ...step, action: "sign_in" };
  const { role } = target ?? {};
  const [name, near] = [target?.name, found.near].map(withoutCode);
  const isFill = action === "fill";
  // The box of a terminal holds everything that was ever written there. And of
  // a box that says nothing about itself nobody knows that it takes no password.
  const isDoubtful =
    isFill &&
    (terminals.test(app.bundle) ||
      terminals.test(app.name) ||
      !(name || near) ||
      (beside && holdsSecret(seen.text ?? "", `${name} ${beside}`)) ||
      eyes.isPassword(target) ||
      withoutCode(seen.text) === "" ||
      isCode(target, seen.text));
  const text = isDoubtful ? null : seen.text;
  const way = path?.every(withoutCode) && path; // in a menu that is closed again
  // Without the text, what is new in the window could still show it.
  const { afterApp = app, afterPage } = seen;
  const after =
    (["fill", "press_keys"].includes(action) && text == null) ||
    isPrivate(afterApp, seen.after, afterPage)
      ? null
      : withoutCode(seen.after);
  return {
    ...step,
    ...(target && !way && { target: { role, name, ...(near && { near }) } }),
    action,
    ...(text != null && { text }),
    ...(way && { path: way }),
    ...(after && { after }),
  };
}

function createWatch({ call, events }) {
  let running = null;
  function off() {
    for (const done of running?.undo ?? []) done();
    running = null;
  }
  /** on(Watched): one for each thing the user did. ended(why): "locked" or "no_permission", then nothing comes any more. */
  async function start(on, ended = () => {}) {
    if (running) throw Error("Somebody is watching already.");
    const mine = (running = { undo: [] });
    let last = null;
    let isHidden = false;
    const hear = (event, listener) => {
      events.on(event, listener);
      mine.undo.push(() => events.off(event, listener));
    };
    const end = (why) => {
      off();
      call("watch.stop").catch(() => {});
      ended(why);
    };
    hear("watchEnded", ({ why }) => end(why));
    hear("lock", ({ state }) => {
      if (state === "locked" || state === "sleeping") end("locked");
    });
    try {
      const { locked } = await call("lockState"); // from now on it tells changes
      if (locked) throw Error("The screen is locked.");
      if (running !== mine) return;
      // Only from here: steps of an earlier run can still be on their way until this answer.
      hear("watched", (raw) => {
        const step = clean(raw);
        // A search shows its words only after the Return that follows.
        if (isHidden && step) delete step.after;
        isHidden =
          ["fill", "press_keys"].includes(raw.action) && step?.text == null;
        // Typing one password is told more than once. Another login is another step.
        const isAgain =
          step?.action === "sign_in" &&
          last?.action === "sign_in" &&
          step.app === last.app &&
          step.window === last.window &&
          (!step.site || !last.site || step.site === last.site);
        if (step && !isAgain) on(step);
        last = isAgain
          ? { ...step, site: step.site ?? last.site }
          : (step ?? last);
      });
      await call("watch.start");
    } catch (error) {
      if (running !== mine) return; // stopped meanwhile
      off();
      // It may have begun all the same, only too late for an answer.
      call("watch.stop").catch(() => {});
      throw error;
    }
  }
  /** finish: what the user is still typing is told first. Nothing comes after this. */
  async function stop({ finish = false } = {}) {
    const mine = running;
    if (!finish) off();
    try {
      await call("watch.stop", { finish });
    } finally {
      if (running === mine) off(); // and not one that began meanwhile
    }
  }
  return { start, stop };
}

module.exports = { clean, createWatch };
