// Errors and waiting. An error before a step means that nothing happened. A
// step that doesn't answer in time may have happened, so it is "unsure".
const { mayShow, signIn } = require("../sign-in");

const own = new WeakSet(); // the errors that Isaac's hands wrote for people
function fault(code, message) {
  const error = Object.assign(Error(message), { code });
  own.add(error);
  return error;
}
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Gives up waiting after `ms`. The other side may still go on. */
function within(ms, promise, otherwise) {
  const { promise: gaveUp, resolve, reject } = Promise.withResolvers();
  const timer = setTimeout(() => {
    if (otherwise === undefined)
      reject(fault("timeout", "It didn’t answer in time."));
    else resolve(otherwise);
  }, ms);
  return Promise.race([promise, gaveUp]).finally(() => clearTimeout(timer));
}

/** For a catch of a text that couldn't be read. What is held back isn't “no text”. */
const unlessHeld = (otherwise) => (error) => {
  if (error?.code === "held_back") throw error;
  return otherwise;
};

/** Tries one way after the other, but only while nothing has happened yet. */
async function firstThatWorks(ways) {
  let last;
  for (const way of ways)
    try {
      return await way();
    } catch (error) {
      if (error?.code !== "not_available") throw error;
      last = error;
    }
  throw last;
}

// For people and for the models.
const sentences = {
  stopped: "Stopped.",
  no_permission:
    "This computer hasn’t allowed Isaac to do that. You can change it in the system’s privacy settings.",
  not_available: "This computer or app can’t do that.",
  stale: "It isn’t there any more, or it has changed. Look again.",
  disabled: "It is greyed out right now.",
  password: `A password box is active. Isaac never types there. ${signIn}`,
  cursor_unknown:
    "This app doesn’t tell where its cursor is. It could be in a password box, so Isaac doesn’t type there.",
  not_in_front: "Another app or window is in front now.",
  covered: "Something else is on top of it.",
  bad_request:
    "That can’t be done with this place or these values. Nothing was done. Look again.",
  ambiguous: "More than one fits.",
  not_found: "It isn’t there.",
  refused: "Isaac isn’t allowed to do that here.",
  held_back: mayShow,
  timeout: "The app didn’t answer in time. Nothing was done.",
  mac_asks:
    "Your Mac asks if Isaac may do that, and only the user can answer. Try again once they have.",
  question:
    "A question is waiting for an answer. Isaac clicks nothing until then.",
};
// These mean that Isaac wasn't allowed to. All others are a failure.
const refusals = [
  "stopped",
  "password",
  "held_back",
  "refused",
  "no_permission",
  "question",
];

/**
 * What an error becomes when nothing has happened. Only Isaac's own words go
 * out. Those of the library, an app or JavaScript could say anything.
 */
function failure(error) {
  const code = error?.code;
  const status = refusals.includes(code) ? "refused" : "failed";
  const known = Object.hasOwn(sentences, code) ? sentences[code] : "";
  if (own.has(error)) {
    const usual = code === "refused" ? "" : known; // its own words say why
    const more = error.message === known ? "" : error.message;
    const message = [usual, more].filter(Boolean).join(" ");
    return { status, code, message: message || "It didn’t work." };
  }
  if (!known) console.error("A step failed:", error);
  return {
    status,
    code: known ? code : "unknown",
    message: known || "That didn’t work.",
  };
}

module.exports = {
  failure,
  fault,
  firstThatWorks,
  later,
  unlessHeld,
  within,
};
