// Whether the screen is locked. Desktops tell it in different ways, and some not
// at all. Then nobody knows, and that is what is said.
const { existsSync } = require("node:fs");
const { openBus } = require("./dbus");

const LOGIN = "org.freedesktop.login1";
const SESSION = `${LOGIN}.Session`;
const savers = [
  ["org.gnome.ScreenSaver", "/org/gnome/ScreenSaver"],
  ["org.cinnamon.ScreenSaver", "/org/cinnamon/ScreenSaver"],
  ["org.mate.ScreenSaver", "/org/mate/ScreenSaver"],
  ["org.xfce.ScreenSaver", "/org/xfce/ScreenSaver"],
  ["org.freedesktop.ScreenSaver", "/org/freedesktop/ScreenSaver"],
];

function createLock({
  env = process.env,
  emit,
  system = "/run/dbus/system_bus_socket",
}) {
  let watching = null;
  let last = null;
  const tell = (state) => {
    if (state === last) return;
    last = state;
    emit("lock", { state, at: Date.now() });
  };

  async function login() {
    if (!existsSync(system)) return null;
    const bus = await openBus(`unix:path=${system}`);
    bus.unref();
    const manager = [LOGIN, "/org/freedesktop/login1", `${LOGIN}.Manager`];
    await bus.listen(
      `type='signal',sender='${LOGIN}',interface='${LOGIN}.Manager',member='PrepareForSleep'`,
      ({ name, args }) =>
        name === "PrepareForSleep" && tell(args[0] ? "sleeping" : "awake"),
    );
    const [path] = env.XDG_SESSION_ID
      ? await bus.call(...manager, "GetSession", "s", [env.XDG_SESSION_ID])
      : await bus.call(...manager, "GetSessionByPID", "u", [process.pid]);
    const ask = () => bus.get(LOGIN, path, SESSION, "LockedHint");
    await bus.listen(
      `type='signal',sender='${LOGIN}',path='${path}',member='PropertiesChanged'`,
      ({ name }) => {
        if (name !== "PropertiesChanged") return;
        ask().then(
          (on) => tell(on ? "locked" : "unlocked"),
          () => {},
        );
      },
    );
    return ask;
  }
  async function saver() {
    if (!env.DBUS_SESSION_BUS_ADDRESS) return null;
    const bus = await openBus(env.DBUS_SESSION_BUS_ADDRESS);
    bus.unref();
    for (const [name, path] of savers) {
      const [isThere] = await bus.ask("NameHasOwner", "s", [name]);
      if (!isThere) continue;
      const ask = async () =>
        (await bus.call(name, path, name, "GetActive"))[0];
      const answers = await ask().then(
        () => true,
        () => false,
      );
      if (!answers) continue;
      await bus.listen(
        `type='signal',interface='${name}',member='ActiveChanged'`,
        ({ name: what, args }) =>
          what === "ActiveChanged" && tell(args[0] ? "locked" : "unlocked"),
      );
      return ask;
    }
    bus.close();
    return null;
  }

  /** { locked }: true, false, or null if nothing here can tell. */
  async function state() {
    watching ??= Promise.all([login, saver].map((f) => f().catch(() => null)));
    const answers = await Promise.all(
      (await watching).map((ask) => ask?.().catch(() => null) ?? null),
    );
    if (answers.includes(true)) return { locked: true };
    // Few desktops keep the hint of the system up to date. A “no” needs the one
    // that locks the screen.
    return { locked: answers[1] ?? null };
  }
  return { state };
}

module.exports = { createLock };
