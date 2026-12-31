// The real app on a virtual desktop, with real programs, a real mouse and a real
// keyboard (xdotool). Only the AI, the speech and the key store are pretended.
// screen.sh starts it.
if (process.versions.electron) run();

async function run() {
  const assert = require("node:assert/strict");
  const { app } = require("electron");
  const { page, pause, pretendKeys, until } = require("../app/person");
  const { services } = require("../app/service");
  const { walks } = require("./screen-walks");
  const { presses } = require("./screen-presses");
  const { recordings } = require("./screen-recordings");
  const { logins, withLogins } = require("./screen-logins");
  const { person, shop } = require("./screen-people");
  app.setPath("userData", "/tmp/isaac");
  pretendKeys();
  const net = services();
  const linux = await app
    .whenReady()
    .then(() => require("../../../app/isaac/platform").computer());
  // LOGINS: this container is the one for the logins, and its computer has a library
  // for them. Without it everything runs as on a real Linux.
  const { LOGINS, ONLY } = process.env;
  const { computer, ...saved } = LOGINS
    ? withLogins(linux)
    : { computer: linux };
  const isaac = await require("../../../app/isaac/main").start({
    computer,
    request: net.request,
    openMicrophone: async () => ({ close() {} }),
  });
  const world = {
    computer,
    ...saved,
    isaac,
    net,
    page,
    pause,
    until,
    shop: await shop(),
    ...person({ page, pause, until }),
    task: () => isaac.tasks.list().at(-1),
  };
  let failed = 0;
  for (const [name, walk] of Object.entries({
    ...walks,
    ...presses,
    ...recordings,
    ...logins,
  })) {
    if (name in logins !== !!LOGINS && !name.startsWith("PLT-2")) continue;
    if (ONLY && !name.startsWith("PLT-2") && !name.match(ONLY)) continue;
    const late = pause(walk.ms ?? 60_000).then(() =>
      assert.fail("This took too long."),
    );
    late.catch(() => {});
    try {
      await Promise.race([walk(world), late]);
      console.log("ok   " + name);
    } catch (error) {
      failed++;
      const bar = await page("pill.html").text();
      const last = net.calls.at(-1)?.text.split("ON SCREEN").at(-1);
      console.log(`FAIL ${name}\n${error.stack}\n`, world.task());
      console.log(`The bar says: ${bar}\nShown last: ${last}`);
      await world.keep("failed-" + failed);
    }
    await isaac.tasks.stop("user").catch(() => {});
  }
  console.log(failed ? `${failed} failed` : "All of it works.");
  app.exit(failed ? 1 : 0);
}
