// npm run test:browser: Isaac's own browser in the real Electron, in a container
// without a network. In there a small world pretends to be the internet: names,
// websites and a “private” computer. Nothing can leave it.
// npm run test:browser -- WEB-6 runs only the checks with these words, and
// PICTURES=<folder> keeps pictures of the window.
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");
const { spawn } = require("node:child_process");

const image = "dgx-node-pw:1.63.0"; // Xvfb, Python and openssl are in it
const root = join(__dirname, "..");
const pictures = process.env.PICTURES;
if (pictures) mkdirSync(pictures, { recursive: true });

const only = process.argv[2] ?? "";
/** Every second check, from `half` on. All run side by side, so each line says its size. */
function run(scale, half) {
  const container = spawn(
    "docker",
    [
      ...["run", "--rm", "--init", "--network", "none", "--memory", "4g"],
      // Only for the container's own empty network: addresses, and ports below 1024.
      ...["--user", "0", "--cap-add", "NET_ADMIN"],
      ...["--sysctl", "net.ipv4.ip_unprivileged_port_start=0"],
      ...["--env", "HOME=/tmp", "--env", `ONLY=${only}`],
      ...["--env", `SCALE=${scale}`, "--env", `HALF=${half}`],
      ...["--volume", `${root}:/isaac:ro`],
      ...(pictures ? ["--volume", `${pictures}:/pictures`] : []),
      image,
      ...["bash", "/isaac/scripts/browser/start.sh"],
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const from of [container.stdout, container.stderr])
    createInterface({ input: from }).on("line", (line) =>
      console.log(`${scale}x ${line}`),
    );
  container.on("error", (error) => {
    throw error;
  });
  container.on("close", (code) => {
    if (code !== 0) process.exitCode = 1;
  });
}
// An ordinary screen, and a Retina one.
for (const scale of [1, 2])
  for (const half of only ? [""] : [0, 1]) run(scale, half);
