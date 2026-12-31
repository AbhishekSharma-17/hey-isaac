const { accessSync, constants } = require("node:fs");
const path = require("node:path");
function available(file) {
  return (process.env.PATH || "").split(path.delimiter).some((dir) => {
    if (!dir) return false;
    try {
      accessSync(path.join(dir, file), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}
function permissions(
  platform,
  system,
  hypr,
  env = process.env,
  has = available,
  gnome = false,
) {
  if (platform === "darwin") {
    const mic = system.getMediaAccessStatus("microphone");
    return {
      input: system.isTrustedAccessibilityClient(false) ? "ready" : "allow",
      screen:
        system.getMediaAccessStatus("screen") === "granted" ? "ready" : "allow",
      mic:
        mic === "granted"
          ? "ready"
          : mic === "denied"
            ? "settings"
            : mic === "restricted"
              ? "restricted"
              : "allow",
      detail: "Allow Accessibility to click and type.",
    };
  }
  if (platform === "win32")
    return {
      input: "ready",
      screen: "test",
      mic: "test",
      detail: "Standard apps only. Windows protects elevated windows.",
    };
  if (gnome) {
    const python = has("python3");
    return {
      input: python ? "test" : "help",
      screen: python ? "test" : "help",
      mic: "test",
      detail: python
        ? "Choose a display and turn on “Allow Remote Interaction”."
        : "Install python3 and recheck.",
      screenDetail: "Uses the same GNOME permission as desktop control.",
    };
  }
  if (!hypr)
    return {
      input: "help",
      screen: "test",
      mic: "test",
      detail: "Use GNOME, Hyprland or an X11 session.",
      screenDetail: null,
    };
  const missing = ["hyprctl", "wtype", "wlrctl"].filter((bin) => !has(bin));
  return {
    input: missing.length ? "help" : "ready",
    screen: has("grim") ? "test" : "help",
    mic: "test",
    detail: missing.length
      ? "Install " + missing.join(", ") + " and recheck."
      : "Hyprland tools found. Use one display.",
    screenDetail: has("grim") ? null : "Install grim to capture your display.",
  };
}
// macOS shows the native prompt once per app identity. After a denial
// only the user can change the switch in Privacy & Security.
async function requestMicrophone(system, openSettings) {
  const status = system.getMediaAccessStatus("microphone");
  if (status === "granted") return;
  if (status === "restricted")
    throw Error("Microphone access is restricted by this Mac’s policy.");
  if (status !== "denied" && (await system.askForMediaAccess("microphone")))
    return;
  if (status === "denied" && openSettings) await openSettings();
  throw Error(
    "Turn on Isaac in System Settings → Privacy & Security → Microphone. Then quit and reopen Isaac.",
  );
}
module.exports = { permissions, requestMicrophone };
