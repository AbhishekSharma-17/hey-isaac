// The services someone connected, each with its key. Keys go in and never come
// out of Brains: only the request to their own service gets one (BRN-11).
const { randomUUID } = require("node:crypto");
const { normalizeBaseUrl, chatCompletionsPath } = require("./gateway-url");
const { Failure } = require("./failure");
const { services, builtIn } = require("./models");

const words = (v) => typeof v === "string" && v.trim() !== "";

/** keyring({ files, lock }) */
function keyring({ files, lock }) {
  // { id: { name, address?, key? } }, the key encrypted together with its address
  let saved = files.read("connections") ?? {};
  const save = (next) => {
    files.write("connections", next);
    saved = next;
  };
  const baseOf = (id) => services[id]?.base ?? saved[id].address;
  const keyOf = (id) => {
    const text = saved[id].key && lock.open(saved[id].key);
    const [address, key] = text?.split("\n") ?? [];
    // A key counts only for the address it was typed for.
    return address === baseOf(id) ? key : undefined;
  };
  const lineOf = (id, { name, address }) => {
    const base = services[id]?.base ?? address;
    return {
      id,
      own: !services[id],
      format: "chat",
      path: chatCompletionsPath(base),
      ...services[id],
      name,
      base,
    };
  };
  const shown = (id) => ({
    id,
    name: saved[id].name,
    ...(saved[id].address && { address: saved[id].address }),
    ready: Boolean(keyOf(id) || (saved[id].address && !saved[id].key)),
  });

  return {
    list: () => Object.keys(saved).map(shown),
    has: (id) => Object.hasOwn(saved, id),
    /** Everything a request needs, the key included. Never leaves Brains. */
    line(id) {
      if (!Object.hasOwn(saved, id) || !shown(id).ready)
        throw new Failure("not_connected");
      return { ...lineOf(id, saved[id]), key: keyOf(id) };
    },
    /**
     * A service by its id, or any server in OpenAI's format by its address.
     * -> { save, line?, replaces }: the line to try it with, before save() keeps it.
     * replaces: it takes the place of a key or an address that is in use.
     */
    prepare({ id, name, address, key }) {
      const own = builtIn.includes(id);
      if (!own && id && !Object.hasOwn(saved, id))
        throw Error("Isaac doesn’t know this connection.");
      if (own && address) throw Error("Only your own servers have an address.");
      const typed = words(key) ? key.trim() : undefined;
      // A line break in a header would be an error that repeats the key.
      if (typed && !/^[\x21-\x7e]{1,4096}$/.test(typed))
        throw Error("This doesn’t look like a key. Copy it again.");
      if (own && !typed) throw Error("Enter a key.");
      const old = saved[id];
      const base = own
        ? services[id].base
        : normalizeBaseUrl(address ?? old?.address);
      const next = id ?? "server-" + randomUUID().slice(0, 8);
      const kept = old?.address === base ? old?.key : undefined;
      const closed = typed ? lock.close(base + "\n" + typed) : kept;
      const entry = {
        name: own
          ? services[id].name
          : words(name)
            ? name.trim()
            : new URL(base).host,
        ...(!own && { address: base }),
        ...(closed && { key: closed }),
      };
      return {
        replaces: Boolean(
          old &&
          shown(id).ready &&
          (base !== baseOf(id) || (typed && keyOf(id) !== typed)),
        ),
        line: () => ({ ...lineOf(next, entry), key: typed }),
        save() {
          save({ ...saved, [next]: entry });
          return shown(next);
        },
      };
    },
    disconnect(id) {
      const { [id]: _, ...rest } = saved;
      save(rest);
    },
  };
}

module.exports = { keyring };
