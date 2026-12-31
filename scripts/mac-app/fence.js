// Keeps a test run inside its own windows. Whatever reads, presses or types first
// checks that one of them is in front, and nothing else on this Mac gets through.
const free =
  /^(supports|on|permissions|lockState|releaseAll|listenKeys|prepareWords|voiceOver|watch\..*|pauseWindow\..*|hotkeys\..*|mic\..*|sound\..*|apps\.(list|front)|clipboard\.info|door|program\.owns)$/;
const inside =
  /^(read|frame|readText|page\..*|links\..*|press|setText|selectText|menu|scrollIntoView|pointer|keys|type|capture|findWords|apps\.toFront|windows\.arrange)$/;

const asksOnly = (program, [first, second]) =>
  (program === "/usr/bin/shortcuts" && first === "list") ||
  first === "--version" ||
  ["whoami", "auth status", "projects list"].includes(
    [first, second].filter(Boolean).join(" "),
  );

/**
 * mine: the process numbers of the test's own windows. onBreach(name): the run has to end.
 * files: the test's own folder. Only its files are found, and none is really opened, because
 * another app would come to the front. onOpen(path) hears it instead.
 */
function fence(mac, mine, onBreach, { files, onOpen } = {}) {
  const refuse = (name) => {
    onBreach(name);
    throw Object.assign(Error(`outside the test: ${name}`), {
      code: "refused",
    });
  };
  const guard = (name, run) => {
    if (free.test(name)) return run;
    if (name === "windows.list")
      return async (app) => {
        if (app !== undefined && !mine.includes(app)) refuse(name);
        // Where other windows lie matters, what they are called is private.
        return (await run(app)).map((w) =>
          mine.includes(w.pid) ? w : { ...w, title: "" },
        );
      };
    const isOwn = (file) => files && file.startsWith(files + "/");
    if (name === "files.find")
      return async (...args) =>
        (await run(...args)).filter((f) => isOwn(f.path));
    if (name === "files.open")
      return async (file) => {
        if (!isOwn(file)) refuse(name);
        onOpen(file);
        return { status: "done", via: "system" };
      };
    // Settings asks Shortcuts and the known tools what is there. None is started, and none says anything.
    if (name === "program.start")
      return async ({ program, args = [] }) => {
        if (!asksOnly(program, args)) refuse(`${name} ${program}`);
        return { pid: 0, on() {}, done: Promise.resolve({ code: 1 }) };
      };
    // As if macOS had opened it. The demo program is in no Applications folder.
    if (name === "apps.open")
      return async (app) => {
        if (app !== "demo") refuse(`${name} (${app})`);
        const [pid] = mine;
        await mac.apps.toFront(pid);
        return { status: "done", via: "system", pid };
      };
    if (!inside.test(name)) return async () => refuse(name);
    return async (...args) => {
      const named = args
        .flatMap((a) => [a, a?.app])
        .filter((a) => typeof a === "number" && a > 0);
      const breach = async () => {
        const all = await mac.apps.list();
        const about = named.map((n) => all.find((a) => a.pid === n)?.bundle);
        const now = all.find((a) => a.front)?.bundle;
        refuse(`${name} (${about.join() || "no app named"}, in front: ${now})`);
      };
      const isOurs = named.some((n) => mine.includes(n));
      if (["menu", "apps.toFront"].includes(name) && !isOurs) await breach();
      if (name === "apps.toFront") return run(...args);
      const front = await mac.apps.front(); // null: Isaac's own window has the keyboard
      if (
        front
          ? !mine.includes(front.pid)
          : name === "read" && named.length && !isOurs
      )
        await breach();
      if (name !== "read" || isOurs) return run(...args);
      if (named.length) await breach();
      // Without a name it is the app in front. That one is named here, so it can't change on the way.
      if (!front)
        throw Object.assign(Error("Isaac’s own window"), { code: "refused" });
      return run(front.pid, ...args.slice(1));
    };
  };
  const wrap = (part, before) =>
    Object.fromEntries(
      Object.entries(part).map(([key, value]) => {
        const name = before + key;
        if (typeof value === "function") return [key, guard(name, value)];
        return [
          key,
          value && typeof value === "object" ? wrap(value, name + ".") : value,
        ];
      }),
    );
  return wrap(mac, "");
}

module.exports = { fence };
