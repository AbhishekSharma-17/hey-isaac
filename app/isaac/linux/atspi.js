// What apps say about their windows, over AT-SPI. Every question can go without
// an answer, and then the error says so. Nobody here turns that into a "no".
const { openBus } = require("./dbus");
const { clean, state, wordFor } = require("./roles");
const { fault } = require("./x11");

const A11Y = "org.a11y.atspi.";
const REGISTRY = "org.a11y.atspi.Registry";
const ROOT = [REGISTRY, "/org/a11y/atspi/accessible/root"];
const quick = 400; // ms for one answer of an app that isn't busy

const key = ([name, path]) => name + path;
/** The app is there but doesn't offer this. */
const isMissing = (error) =>
  /\.(?:Unknown(?:Interface|Method|Property)|NotSupported|InvalidArgs|Failed)$/.test(
    error?.code ?? "",
  );
/** What an error of the bus means to the parts above. */
function told(error) {
  if (["timeout", "gone"].includes(error?.code))
    return fault("timeout", "the app did not answer");
  if (/UnknownObject|ServiceUnknown|NoReply|Disconnected/.test(error?.code))
    return fault("stale", "this is gone, read the window again");
  return error;
}

function createAtspi({ env = process.env } = {}) {
  let opening = null; // the connection, or the try for one
  const pids = new Map(); // bus name -> process. The bus never gives a name twice
  const focus = new Map(); // bus name -> the element that got the cursor last

  async function connect() {
    const address =
      env.DBUS_SESSION_BUS_ADDRESS ||
      (env.XDG_RUNTIME_DIR && `unix:path=${env.XDG_RUNTIME_DIR}/bus`);
    if (!address) throw fault("not_available", "There is no desktop here.");
    const session = await openBus(address);
    let bus;
    try {
      const at = ["org.a11y.Bus", "/org/a11y/bus"];
      const [place] = await session.call(...at, "org.a11y.Bus", "GetAddress");
      // Browsers and many apps say nothing until somebody wants to know.
      const on = await session
        .get(...at, "org.a11y.Status", "IsEnabled")
        .catch(() => false);
      if (!on)
        await session
          .call(...at, "org.freedesktop.DBus.Properties", "Set", "ssv", [
            "org.a11y.Status",
            "IsEnabled",
            ["b", true],
          ])
          .catch(() => {});
      bus = await openBus(place);
    } finally {
      session.close();
    }
    bus.onClose(() => {
      opening = null;
      pids.clear();
      focus.clear();
    });
    await bus.listen(
      `type='signal',interface='${A11Y}Event.Object',member='StateChanged',arg0='focused'`,
      ({ from, path, name, args }) => {
        if (name !== "StateChanged" || args[0] !== "focused") return;
        if (args[1]) focus.set(from, [from, path]);
      },
    );
    await bus
      .call(
        REGISTRY,
        "/org/a11y/atspi/registry",
        REGISTRY,
        "RegisterEvent",
        "sass",
        ["object:state-changed:focused", [], ""],
      )
      .catch(() => {});
    return bus;
  }
  const bus = () =>
    (opening ??= connect().catch((error) => {
      opening = null;
      throw error;
    }));

  async function ask([name, path], face, method, types, values, ms = quick) {
    const it = await bus();
    return it.call(name, path, A11Y + face, method, types, values, ms);
  }
  async function get([name, path], face, property, ms = quick) {
    return (await bus()).get(name, path, A11Y + face, property, ms);
  }
  /** The answer, or null if the app doesn't offer this. */
  const maybe = (question) =>
    question.catch((error) => {
      if (isMissing(error)) return null;
      throw error;
    });

  const isThere = ([, path]) => !path.endsWith("/null");
  const all = async (e, ms) =>
    (await ask(e, "Accessible", "GetChildren", "", [], ms))[0];
  const children = async (e, ms) => (await all(e, ms)).filter(isThere);
  const parent = async (e) => {
    const up = await get(e, "Accessible", "Parent");
    return up?.[1]?.endsWith("/null") ? null : up;
  };

  async function pidOf(name) {
    if (!pids.has(name)) {
      const it = await bus();
      const [pid] = await it.ask("GetConnectionUnixProcessID", "s", [name]);
      pids.set(name, pid);
    }
    return pids.get(name);
  }
  /** The apps that this process shows as. Most have one, many have none. */
  async function appsOf(pid) {
    const all = await children(ROOT, 1500);
    const mine = await Promise.all(
      all.map((e) =>
        pidOf(e[0]).then(
          (p) => p === pid,
          (error) => {
            if (/NameHasNoOwner/.test(error?.code)) return false; // it has quit
            throw told(error);
          },
        ),
      ),
    );
    return all.filter((_, i) => mine[i]);
  }

  /** The place on the screen, or null if it has none. */
  async function place(e) {
    const found = await maybe(ask(e, "Component", "GetExtents", "u", [0]));
    if (!found) return null;
    const [x, y, w, h] = found[0];
    return { x, y, w, h };
  }

  /**
   * What one element is. `web`: it is in a page, where more has to be asked.
   * Rejects as soon as one of the answers is missing.
   */
  async function info(e, { web = false, kids = true } = {}) {
    const [[role], [low], name, at, attributes, inner] = await Promise.all([
      ask(e, "Accessible", "GetRole"),
      ask(e, "Accessible", "GetState"),
      get(e, "Accessible", "Name"),
      place(e),
      web ? maybe(ask(e, "Accessible", "GetAttributes")) : null,
      kids ? all(e) : [],
    ]);
    const bits = BigInt(low[0]) | (BigInt(low[1] ?? 0) << 32n);
    const has = (bit) => ((bits >> BigInt(bit)) & 1n) === 1n;
    if (has(state.defunct)) throw fault("stale", "this is gone");
    const it = { e, role, has, name: clean(name), web };
    it.children = inner.filter(isThere);
    it.gaps = it.children.length < inner.length; // it has more than it tells
    it.attributes = attributes?.[0] ?? {};
    it.place = at;
    it.word = wordFor(it);
    return it;
  }
  /** What to call something that has no name: what it says about itself, or its label. */
  async function nameOf({ e, attributes }) {
    const [about, relations] = await Promise.all([
      maybe(get(e, "Accessible", "Description")),
      maybe(ask(e, "Accessible", "GetRelationSet")),
    ]);
    const label = relations?.[0].find(([kind]) => kind === 2)?.[1][0]; // labelled by
    const words = label && (await maybe(get(label, "Accessible", "Name")));
    return clean(words || attributes["placeholder-text"] || about);
  }

  /** The text of an element, or null if it doesn't give any out. */
  async function text(e, ms = 1500) {
    const found = await maybe(ask(e, "Text", "GetText", "ii", [0, -1], ms));
    // Firefox puts a sign behind every emoji that isn't in the text.
    return found?.[0].replace(/([\u{10000}-\u{10FFFF}])\uFEFF/gu, "$1") ?? null;
  }
  const letters = (e) => maybe(get(e, "Text", "CharacterCount"));
  /** The address of a page. */
  async function address(e) {
    const found = await maybe(ask(e, "Document", "GetAttributes"));
    return found?.[0].DocURL || found?.[0].URI || null;
  }
  /** What can be done with it, by the names that don't change with the language. */
  async function actions(e) {
    const count = (await maybe(get(e, "Action", "NActions"))) ?? 0;
    const names = Array.from({ length: Math.min(count, 20) }, (_, i) =>
      ask(e, "Action", "GetName", "i", [i]),
    );
    return (await Promise.all(names)).map(([name]) => name);
  }

  return {
    actions,
    address,
    appsOf,
    ask,
    children,
    /** The element that got the cursor last in this app, or null. */
    focused: (app) => focus.get(app[0]) ?? null,
    get,
    info,
    letters,
    maybe,
    nameOf,
    parent,
    pidOf,
    place,
    text,
    ready: async () => void (await bus()),
    close: () => opening?.then((it) => it.close()).catch(() => {}),
  };
}

module.exports = { createAtspi, isMissing, key, told };
