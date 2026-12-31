// The Mac and Linux with X11 have the new program. Windows and Wayland keep the
// old one.
if (require("./isaac/platform").isKnown()) {
  // The X server counts in real pixels, so Isaac's own windows have to as well.
  if (process.platform === "linux")
    require("electron").app.commandLine.appendSwitch(
      "force-device-scale-factor",
      "1",
    );
  require("./isaac/main").start();
} else require("./main");
