// electron-builder gives every program in the Mac app Electron's rights, such as
// loading foreign code. These three get none: one runs commands as administrator,
// one lets other programs in, one hears what is said. electron-builder has no setting
// for that, so what it hands to its own signing is changed here. Its errors, its
// retries and its check for a certificate stay as they are.
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

const own = ["hey-isaac", "isaac-admin", "whisper/whisper-server"];
const isOwn = (file) => own.some((name) => file.endsWith(`/Resources/${name}`));
const none = join(__dirname, "entitlements.none.plist");

function check(app) {
  for (const name of own) {
    const file = join(app, "Contents/Resources", name);
    const rights = execFileSync(
      "codesign",
      ["-d", "--entitlements", "-", "--xml", file],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    if (rights.includes("<key>")) throw Error(`${name} has rights: ${rights}`);
  }
}

/** Called before the signing, by the afterPack hook in scripts/verify-package.js. */
function signWithoutRights(packager) {
  const { doSign } = packager;
  if (!doSign) throw Error("electron-builder signs in another way now");
  packager.doSign = async (options, ...rest) => {
    const optionsForFile = (file) => ({
      ...options.optionsForFile(file),
      ...(isOwn(file) && { entitlements: none }),
    });
    await doSign.call(packager, { ...options, optionsForFile }, ...rest);
    check(options.app);
  };
}

module.exports = { signWithoutRights };
