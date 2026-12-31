// The same checks on a Mac, for what only a Mac has: its Retina screen, its
// windows, its mark on downloaded files. scripts/browser/mac.sh starts it.
// Without a container every name leads to this computer: 127.0.0.1 plays the
// open internet and ::1 the private network. Nothing leaves the Mac.
const { app, powerMonitor, screen } = require("electron");
const address = require("../../app/isaac/browser/address");

const { isPublic } = address;
address.isPublic = (ip) => ip === "127.0.0.1" || isPublic(ip);
const rules =
  "MAP unknown* ~NOTFOUND, MAP private* [::1]:8443, MAP * 127.0.0.1:8443";
app.commandLine.appendSwitch("host-resolver-rules", rules);
app.commandLine.appendSwitch("ignore-certificate-errors");
app.commandLine.appendSwitch("use-mock-keychain"); // never the user's own
app.setPath("userData", process.env.KEYS + "/data");
app.dock.hide();
// Its windows may come up only while nobody works here. Hidden ones disturb nobody.
app.on("browser-window-created", (_event, win) => {
  for (const how of ["show", "showInactive"]) {
    const show = win[how].bind(win);
    win[how] = () => {
      if (powerMonitor.getSystemIdleTime() >= 5) return show();
      throw Error("not now: somebody is using the Mac");
    };
  }
});
app
  .whenReady()
  .then(() =>
    process.stdout.write(
      `screen: ${screen.getPrimaryDisplay().scaleFactor}x\n`,
    ),
  );
require("./checks");
