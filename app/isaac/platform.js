// What every computer must offer. No part calls the system in any other way.
// The libraries in mac/ and linux/ fill this list in. How each function answers
// is described in mac/index.js.
const functions = [
  "supports",
  "on",
  "permissions",
  "askPermission", // a permission: macOS shows its own question
  // Reading
  "read",
  "frame",
  "readText",
  "page.address",
  "links.addressAt",
  "links.fileAt",
  "capture",
  "prepareWords",
  "findWords",
  // Acting
  "press",
  "setText",
  "selectText",
  "menu",
  "scrollIntoView",
  "pointer",
  "keys",
  "type",
  "releaseAll",
  // Apps, windows, files
  "apps.list",
  "apps.front",
  "apps.open",
  "apps.quit",
  "apps.toFront",
  "windows.list",
  "windows.arrange",
  "files.find",
  "files.open",
  "files.show",
  "tabs.list",
  "tabs.switch",
  "tabs.open",
  "clipboard.info",
  "clipboard.read",
  "clipboard.write",
  "media",
  "volume",
  // People
  "people.find",
  "calendar.add",
  "calendar.remove",
  "reminders.add",
  "reminders.remove",
  // Noticing
  "listenKeys",
  "mic.usedByOthers",
  "sound.watch",
  "sound.playedBetween",
  "lockState",
  // Programs, never with Isaac's own permissions
  "program.start",
  "program.write", // these two for a program that was started with `input: true`
  "program.end",
  "program.owns", // is this pid Isaac's, or a child of one that was?
  "program.freeze",
  "program.resume",
  "program.stop",
  "program.startAsAdmin", // only this one, through the system's password window
  "door", // requests from hey-isaac, each with its caller from the system
  // Stopping
  "pauseWindow.show",
  "pauseWindow.hide",
  "hotkeys.register",
  "hotkeys.release",
];

// Not on every computer. Ask supports(name) first. A Shortcut can run through
// program.start with /usr/bin/shortcuts until then.
const later = [
  "shortcuts.run",
  "icons.list", // the programs with an icon at the right end of a Mac's menu bar
  "icons.menu",
  "files.binAsks", // does the Finder ask by itself before it empties the Bin?
  "voiceOver", // is it on? Only a Mac has it
  // voiceOnly() -> clean(block): for one recording, block by block (20 ms, mono, 16 bits,
  // 16,000 a second). It answers at once with the same sound without everything that is
  // no voice, 66 ms late, or null if this Mac can't
  "sound.voiceOnly",
  // A question of macOS about a permission, only for Tasks and only on the user's words.
  // read() -> { text, buttons: [name] } or null. answer({ text, button }) presses one
  "macQuestion.read",
  "macQuestion.answer",
  // For recordings. watch.start(on, ended): on(Watched) for each thing the user does,
  // ended("locked" | "no_permission") if it ended by itself. watch.stop() lets nothing
  // more through. watch.stop({ finish: true }) first tells the text that is being typed.
  // For 2 minutes after logins.fill the library searches each Watched for the password,
  // like logins.mayLeave. One that holds it, or that can't be searched any more, is told
  // only as { at, app, window: "", action: "by_hand" }
  "watch.start",
  "watch.stop",
  // For logins, only for the part in logins/. docs/PASSWORDS.md has the rules. None
  // of them ever answers with a password, a username, their length or a saved site,
  // and an error is only a code: "locked", "timeout", "stopped", "not_emptied", or
  // "stale" for a page that is gone. Section 2 there also lists the time limits and
  // what is trusted here without a check, such as: read() calls the filled box a
  // "password box" until its page is gone, also after “Show password”
  // state() -> { place: "own"|"keychain"|null, locked, ways: ["chip","password"],
  //   broken?: "chip_gone"|"file_refused"|"entry_changed"|"keychain_locked",
  //   keychain: "works"|"ends_soon"|"ended"|"never", endsAt?: like Date.now() }.
  //   It only looks and never makes macOS ask for something
  "logins.state",
  // page() -> { pageId, windowId, site: "https://…", asks: "username"|"password"|"both" }
  //   or { refused: "no_browser"|"no_box"|"cannot_check…"|"not_secure"|"in_a_frame", site? }. pageId is another
  //   one for another browser, window, tab, document or navigation, and windowId for
  //   another browser or window. Nothing can be read from either
  "logins.page",
  // unlock(pageId) -> "open"|"declined"|"too_many"|{ cannot: a `broken` of state() }
  "logins.unlock",
  // matches(pageId) -> [{ id, label, protected, voice }], only while open. voice: true if
  // the user allows a spoken yes for it, and false for “click only”
  "logins.matches",
  // fill({ pageId, id, press }) -> { result: a LoginResult or "next_page", why?: a code }. After releaseAll it
  // empties the box and fails with "stopped", or with "not_emptied" if it couldn't
  "logins.fill",
  "logins.lock", // also ends a fill that still runs, like releaseAll
  // window("add"|"list"|"setup"|"move", { site?, name? }) answers when it is closed.
  // site and name stand in the window for "add" already, and it answers { saved }
  "logins.window",
  // mayLeave({ app: pid or null, at, texts: [text], picture? }) -> true or false. Only
  // true lets it out. False if the password of a fill in this app is in it, and for
  // all that was read there (at, like Date.now()) in the 2 minutes after a fill if it
  // can't be searched any more. null: nobody knows the app, so it counts as this one
  "logins.mayLeave",
];

const pick = (from, name) => name.split(".").reduce((o, key) => o?.[key], from);

/** The names on the list that `made` lacks. */
const missing = (made) =>
  functions.filter((name) => typeof pick(made, name) !== "function");

/** Where Isaac has a library: on the Mac, and on Linux with X11. */
function isKnown(platform = process.platform, env = process.env) {
  if (platform !== "linux") return platform === "darwin";
  // Under Wayland DISPLAY only leads to the apps that still use X11.
  const isWayland = env.WAYLAND_DISPLAY || env.XDG_SESSION_TYPE === "wayland";
  return !!env.DISPLAY && !isWayland;
}

/** This computer, or a promise of it. loginsFolder: where the store with the logins lies. Throws with a clear message where Isaac has no such part. */
function computer(options) {
  if (isKnown())
    return require(process.platform === "darwin" ? "./mac" : "./linux").load(
      options,
    );
  throw Object.assign(
    Error(
      "Isaac can’t control this system yet. It works on a Mac and on Linux with X11.",
    ),
    { code: "not_available" },
  );
}

module.exports = { functions, later, missing, computer, isKnown };
