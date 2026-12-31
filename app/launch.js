// Chromium accepts hundreds of start options. One of them, remote debugging,
// lets any program steer Isaac's windows with Isaac's own permissions. The
// packaged app therefore only starts with the options it uses itself.
const own = [
  "--login",
  "--settings",
  "--stop",
  "--ozone-platform=wayland",
  "--ozone-platform=x11",
];

function refusedOption(argv, platform = process.platform) {
  return argv.slice(1).find(
    (arg) =>
      (arg.startsWith("-") || (platform === "win32" && arg.startsWith("/"))) &&
      !own.includes(arg) &&
      // The AppImage adds this itself on systems that block the sandbox.
      !(platform === "linux" && arg === "--no-sandbox"),
  );
}

module.exports = { refusedOption };
