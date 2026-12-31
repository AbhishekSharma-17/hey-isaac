// Runs the checks in Electron, one after the other. See check-browser.js.
const { app } = require("electron");
const { startNetwork } = require("./network");

const { ONLY: only, HALF: half } = process.env;
const timeout = 40_000;
// On a Mac only its administrator can give it more addresses, see mac.js.
const needsAddresses = /private addresses can't|leads to a private address/;
app.on("window-all-closed", () => {});
// Without this an error opens a dialog that nobody can close here.
for (const event of ["uncaughtException", "unhandledRejection"])
  process.on(event, (error) => {
    console.error(event, error);
    app.exit(1);
  });

app.whenReady().then(async () => {
  // It asks the name server of the container, and nothing else.
  app.configureHostResolver({ secureDnsMode: "off" });
  const net = await startNetwork();
  const checks = {
    ...require("./working"),
    ...require("./safety"),
    ...require("./window"),
    ...require("./together"),
    ...require("./traps"),
    ...require("./halting"),
    ...require("./endings"),
  };
  let failed = 0;
  const mine = Object.entries(checks).filter(
    (_, i) => !half || i % 2 === Number(half),
  );
  for (const [name, check] of mine) {
    net.seen.length = net.lines.length = 0;
    if (only && !name.includes(only)) continue;
    if (process.platform === "darwin" && needsAddresses.test(name)) {
      process.stdout.write(`left out ${name}\n`);
      continue;
    }
    const began = Date.now();
    const open = [];
    const make = (...args) => {
      const w = require("./world").world(...args);
      open.push(w);
      return w;
    };
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("It takes too long")), timeout);
    });
    try {
      await Promise.race([check(make, net), late]);
      process.stdout.write(`ok      ${name} (${Date.now() - began} ms)\n`);
    } catch (error) {
      failed++;
      process.stdout.write(`NOT OK  ${name}\n${error.stack}\n`);
    }
    clearTimeout(timer);
    for (const w of open) await w.close();
  }
  process.stdout.write(failed ? `${failed} failed\n` : "All checks passed\n");
  app.exit(failed ? 1 : 0);
});
