// Builds isaac.node, the part that reads and acts on a Mac. Only a Mac can.
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");

if (process.platform === "darwin") {
  const build = join(__dirname, "../native/mac/build.sh");
  const { status } = spawnSync(build, ["--library"], { stdio: "inherit" });
  process.exitCode = status ?? 1;
} else console.log("The Mac library is for Macs only.");
