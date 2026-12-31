// What went wrong, in words that help, and the way back. The bar shows the
// result as a sheet with two buttons. “act” names what the main process does.
const { serviceName } = require("./ai");

const dismiss = (label) => ({ label, act: "dismiss" });
const retry = { label: "Try again", act: "retry" };
const another = { label: "Use another AI", act: "setup:ai" };

// Google says this during its key check.
// Never show arbitrary provider text, even if it starts with this reason.
const unavailableHere =
  "Gemini isn’t available in your location. Choose another AI.";
function googleLocationError(reason) {
  if (
    typeof reason === "string" &&
    /^User location is not supported for the API use\.?$/i.test(reason.trim())
  )
    return unavailableHere;
}

// Technical reasons for the AI, or for a log. People get normal words instead.
// The AI sent something that isn’t a plan, or nothing at all.
const unusable =
  /^(?:Invalid (?:region|position|text|response from|tool arguments|model response)|Unsupported tool request|Expected 1–\d+ actions|A pointing request can only|The model (?:sent an invalid response|stream failed|response (?:ended early|was too large))|No (?:answer|response) from)/;
// Somebody can ask for these as well, such as an unknown shortcut.
const impossible =
  /^(?:Unsupported (?:action|app|shortcut)|Invalid scroll amount|Record 1–15 seconds)/;
const unseen =
  /^(?:Missing screen image|No screen image from the desktop|Expected a PNG screenshot|Cannot check the current screen)/;

function kind(message, connection) {
  if (unusable.test(message)) return "unusable";
  if (impossible.test(message)) return "impossible";
  if (unseen.test(message)) return "unseen";
  if (/microphone/i.test(message)) return "microphone";
  if (/Accessibility in Settings/.test(message)) return "access";
  if (/Windows blocked input/.test(message)) return "protected";
  if (/API key|provider key|\bsk-/i.test(message)) {
    // Some services fold a lost connection into their advice about the key.
    if (!/network/i.test(message)) return "key";
  }
  if (/rate limit|quota|more credits|usage limit/i.test(message))
    return "limit";
  if (
    /network|DNS|could not (?:reach|resolve)|timed out|refused|disconnected|lost the connection|fetch failed|connection failed/i.test(
      message,
    )
  )
    return connection === "custom" ? "server" : "offline";
  return "other";
}

function trouble(message, { connection, platform, tr, original = message }) {
  const service = serviceName(connection);
  const computer = tr(
    platform === "darwin"
      ? "this Mac"
      : platform === "win32"
        ? "this PC"
        : "this computer",
  );
  const id = kind(original, connection);
  const pages = {
    microphone: {
      title: "Isaac can’t hear you",
      text: "Check that the microphone is on and that Isaac may use it. You can still type.",
      left: dismiss("Type instead"),
      right: { label: "Turn on", act: "mic" },
    },
    access: {
      title: "Isaac isn’t allowed to click",
      text: "Turn on “Click and type” and Isaac will finish this for you.",
      left: dismiss("Not now"),
      right: { label: "Turn on", act: "setup:access" },
    },
    protected: {
      // SendInput reports how many events went through, not why it stopped.
      title: "Windows blocked this step",
      text: "This can happen in apps running as administrator. Check the result and finish this step before you carry on.",
      left: dismiss("Stop"),
      right: { label: "Carry on", act: "carry" },
    },
    limit: {
      title: "You’ve reached your {service} limit",
      text: "Check your credit with {service}, or try again soon. Quick commands still work.",
      left: dismiss("OK"),
      right: another,
    },
    key: {
      title: "{service} didn’t accept your key",
      text: "It may have been deleted or replaced. Paste a new one to carry on.",
      left: dismiss("Not now"),
      right: { label: "Paste a new key", act: "setup:key" },
    },
    offline: {
      title: "Can’t reach {service}",
      text: "Check your internet connection. Quick commands like “Scroll down” still work.",
      left: dismiss("OK"),
      right: retry,
    },
    server: {
      title: "Your server isn’t answering",
      text: "Check that it’s on and on the same network as {computer}.",
      left: another,
      right: retry,
    },
    unusable: {
      title: "That didn’t work",
      text: "The AI sent something Isaac can’t use. Try again, or use another AI.",
      left: another,
      right: retry,
    },
    impossible: {
      title: "That didn’t work",
      text: "Isaac can’t do one of these steps. Say it another way, or use another AI.",
      left: another,
      right: retry,
    },
    unseen: {
      title: "That didn’t work",
      text: "Isaac couldn’t see the screen.",
      left: dismiss("OK"),
      right: retry,
    },
    other: {
      title: "That didn’t work",
      text: message,
      left: dismiss("OK"),
      right: original === unavailableHere ? another : retry,
    },
  };
  const page = pages[id];
  const values = { service, computer };
  const button = (b) => b && { ...b, label: tr(b.label) };
  return {
    id,
    title: tr(page.title, values),
    text: id === "other" ? tr(message) : tr(page.text, values),
    left: button(page.left),
    right: button(page.right),
  };
}

// What was not done, and the offer to ask once more.
const stopped = {
  send: "Not sent",
  pay: "Not paid",
  delete: "Nothing deleted",
  move: "Nothing moved",
  record: "Not recorded",
  run: "Not run",
};
function unanswered(why, effect, tr) {
  const timeout = why === "timeout";
  return {
    id: timeout ? "timeout" : "cancelled",
    title: tr(
      timeout ? "No answer, so Isaac stopped" : stopped[effect] || "Stopped",
    ),
    text: tr(
      timeout
        ? "Isaac waits 24 seconds, then cancels to be safe."
        : "Everything is still as it was, in case you cancelled by accident.",
    ),
    left: dismiss(tr("Discard")),
    right: { label: tr(timeout ? "Ask me again" : "Try again"), act: "carry" },
  };
}
function unsure(tr, reason, canLook = true) {
  const advice = {
    scroll:
      "I couldn’t confirm the scroll. Check whether you reached the edge or move the pointer over the list.",
    type: "Check the text in the field before typing again. I couldn’t confirm it appeared.",
    press: "Check which field has the keyboard before pressing the key again.",
    state:
      "The control didn’t confirm its new state. Check it before clicking again.",
    open: "Check whether the app opened behind another window.",
  };
  return {
    id: "unsure",
    title: tr("Did that work?"),
    text: tr(
      advice[reason] ??
        "Isaac couldn’t confirm the result. It stopped to avoid a second click.",
    ),
    ...(canLook
      ? {
          left: dismiss(tr("Stop")),
          right: { label: tr("Look again"), act: "carry" },
        }
      : { right: dismiss(tr("OK")) }),
  };
}
module.exports = { trouble, unanswered, unsure, kind, googleLocationError };
