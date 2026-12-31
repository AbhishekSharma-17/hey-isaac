// Cross-packaging needs the destination's optional Koffi dependency too.
const { existsSync, openSync, readSync, closeSync } = require("node:fs");
const { join } = require("node:path");
const { verifySources, verifyReleaseIdentity } = require("./verify-sources");
const { verifyPrograms, verifyMachine } = require("./verify-programs");
const { signWithoutRights } = require("../packaging/own-programs");
module.exports = async ({
  appOutDir,
  electronPlatformName,
  arch,
  packager,
}) => {
  const cpu = require("builder-util").Arch[arch];
  const root =
    electronPlatformName === "darwin"
      ? join(
          appOutDir,
          packager.appInfo.productFilename + ".app",
          "Contents",
          "Resources",
        )
      : join(appOutDir, "resources");
  verifyResources(root, electronPlatformName, cpu, packager.projectDir);
  if (electronPlatformName === "darwin") signWithoutRights(packager);
};

// Recheck what was downloaded using the same checks as the build hook.
if (require.main === module) {
  const [root, tag] = process.argv.slice(2);
  verifyReleaseIdentity(
    join(root, "app.asar"),
    require("../package.json"),
    tag,
  );
  verifyResources(root, process.platform, process.arch, join(__dirname, ".."));
  console.log(
    "Packaged app code, assets and entry point match the release checkout.",
  );
}

function verifyResources(root, electronPlatformName, cpu, projectDir) {
  const entries = verifySources(
    join(root, "app.asar"),
    projectDir,
    electronPlatformName === "linux"
      ? ["assets/icon.png", "packaging/omarchy/isaac.lua"]
      : [],
  );
  const extra = entries.find(
    (s) => !/^\/(app|assets|node_modules|package\.json)(\/|$)/.test(s),
  );
  if (extra || !entries.includes("/app/start.js"))
    throw Error(
      "Unexpected package contents: " + (extra || "missing app/start.js"),
    );
  const buildTool = entries.find((s) =>
    /\/node_modules\/(?:@electron\/asar|electron-builder|electron-winstaller|glob)\/package\.json$/.test(
      s,
    ),
  );
  if (buildTool)
    throw Error("Unexpected build dependency in app: " + buildTool);
  if (
    electronPlatformName === "darwin" &&
    (!entries.includes("/assets/icon.png") ||
      !existsSync(join(root, "icon.icns")))
  )
    throw Error("The Mac app needs the Dock and Finder icons.");
  if (electronPlatformName === "darwin")
    for (const name of [
      "isaac.node",
      "hey-isaac",
      "isaac-admin",
      "LICENSE-kelpie.txt",
    ])
      if (!existsSync(join(root, name)))
        throw Error(`Missing ${name}. Run npm run servers before packaging.`);
  for (const file of [
    "/app/main.js",
    "/app/isaac/main.js",
    "/app/isaac/show/pill.html",
    "/app/isaac/show/card.html",
    "/app/isaac/show/marks.html",
    "/app/isaac/show/page-preload.js",
    "/app/isaac/hands/question.html",
    "/app/isaac/hands/question-preload.js",
    "/app/isaac/personal/pages/settings.html",
    "/app/isaac/personal/pages/setup.html",
    "/app/isaac/personal/pages/preload.js",
    "/app/isaac/ear/capture.html",
    "/app/isaac/ear/capture-preload.js",
    "/app/isaac/show/bar-bounds.js",
    "/app/isaac/brains/gateway-url.js",
    "/app/isaac/brains/chat-stream.js",
    "/app/isaac/eyes/worker.js",
    "/app/isaac/hands/review-preload.js",
    "/app/isaac/hands/review.html",
    "/app/isaac/hands/review.css",
    "/app/isaac/personal/setup.html",
    "/app/isaac/personal/setup-preload.js",
    "/app/isaac/personal/helper.html",
    "/app/isaac/personal/coach.html",
    "/app/isaac/show/menu.html",
    "/app/isaac/show/menu-preload.js",
    "/app/isaac/show/tokens.css",
    "/app/isaac/eyes/mac.js",
    "/app/isaac/linux/index.js",
    "/app/isaac/linux/pause.html",
    "/app/isaac/linux/pause-preload.js",
    "/app/controls/windows.js",
    "/app/isaac/eyes/label-worker.js",
    "/node_modules/tesseract-wasm/dist/tesseract-core.wasm",
    "/node_modules/tesseract-wasm/dist/tesseract-core-fallback.wasm",
    "/node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  ]) {
    if (!entries.includes(file))
      throw Error("Missing application file: " + file);
  }
  if (electronPlatformName === "linux") {
    for (const name of ["gnome-portal.py", "pipewire.py"])
      if (!existsSync(join(root, "app.asar.unpacked", "app", name)))
        throw Error(
          "The GNOME desktop portal helper must be available to Python.",
        );
    return;
  }
  // Voice must work on a computer with nothing else installed.
  const ported = verifyPrograms(root, electronPlatformName, cpu);
  const name = "koffi-" + electronPlatformName + "-" + cpu;
  const binding = join(
    root,
    "app.asar.unpacked",
    "node_modules",
    "@koromix",
    name,
    electronPlatformName + "_" + cpu,
    "koffi.node",
  );
  if (!existsSync(binding))
    throw Error(
      "Missing " +
        name +
        ". Install dependencies on the target platform before packaging.",
    );
  // Nemotron's engine. The model itself is downloaded only if the user wants it.
  const engine = join(
    root,
    "app.asar.unpacked/node_modules/@transcribe-cpp/darwin-arm64-metal",
  );
  if (
    electronPlatformName === "darwin" &&
    cpu === "arm64" &&
    !existsSync(join(engine, "libtranscribe.dylib"))
  )
    throw Error("Missing the engine of Nemotron, @transcribe-cpp.");
  if (electronPlatformName === "win32") {
    if (cpu === "x64" && ported.length < 2)
      console.warn(
        "Speech will be slow on Windows for ARM. Run node scripts/whisper.js --arm64 before a release.",
      );
    for (const [file, machine] of [
      [join(root, "..", "Isaac.exe"), cpu],
      [binding, cpu],
      ...require("../app/isaac/ear/whisper")
        .programs("win32", cpu)
        .map((file) => [join(root, "whisper", file), cpu]),
      ...ported.map((file) => [join(root, file), "arm64"]),
    ]) {
      const fd = openSync(file, "r");
      try {
        const header = Buffer.alloc(4096);
        const size = readSync(fd, header);
        verifyMachine(header.subarray(0, size), machine);
      } catch (error) {
        throw Error(file + " - " + error.message);
      } finally {
        closeSync(fd);
      }
    }
  }
}
