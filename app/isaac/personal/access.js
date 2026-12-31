// The Mac's permissions: which ones Isaac has, and how the Mac asks for one. It
// never resets a permission, because that could throw away an older, easier one.
const pages = {
  control: "Privacy_Accessibility",
  screen: "Privacy_ScreenCapture",
  mic: "Privacy_Microphone",
};
const settings = "x-apple.systempreferences:com.apple.preference.security?";

/**
 * createAccess({ system, openPage, askScreen, platform }) -> { list, ask }.
 * system: Electron's systemPreferences. openPage(address) opens a page of the system's settings.
 * askScreen(): the Mac library asks for the screen, where it can.
 */
function createAccess({
  system,
  openPage,
  askScreen,
  platform = process.platform,
}) {
  const isOn = {
    control: () => system.isTrustedAccessibilityClient(false),
    screen: () => system.getMediaAccessStatus("screen") === "granted",
    mic: () => system.getMediaAccessStatus("microphone") === "granted",
  };
  /** [{ id, on }]. Empty where the system has no such permissions. */
  const list = () =>
    platform === "darwin"
      ? Object.entries(isOn).map(([id, on]) => ({ id, on: on() }))
      : [];
  const microphone = () => list().find((a) => a.id === "mic");
  return {
    list,
    /** False if the system would first ask for the microphone. */
    mayListen: () => microphone()?.on !== false,
    /** “When Isaac opens” for someone who was set up before there was this choice. */
    whenOpened: () => (microphone()?.on ? "listen" : "type"),
    async ask(id) {
      if (platform !== "darwin" || !Object.hasOwn(pages, id) || isOn[id]())
        return;
      if (
        id === "mic" &&
        system.getMediaAccessStatus("microphone") === "not-determined"
      )
        return void (await system.askForMediaAccess("microphone"));
      // The Mac's own question comes once. Its button opens the same page.
      if (id === "screen") await askScreen?.();
      if (id === "control") system.isTrustedAccessibilityClient(true);
      await openPage(settings + pages[id]);
    },
  };
}

module.exports = { createAccess };
