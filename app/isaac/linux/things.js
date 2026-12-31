// Keeps found things, so that everyone else holds a short text such as "e12-4f2a".
const { key, told } = require("./atspi");
const { fault } = require("./x11");

const most = 20_000;

/** Short and the same on every start (FNV-1a). */
function printOf(...parts) {
  let hash = 2166136261;
  for (const byte of Buffer.from(parts.filter((p) => p != null).join("|")))
    hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return hash.toString(16);
}

function createThings({ atspi }) {
  const byId = new Map(); // number -> { e, pid, row, web }
  const byKey = new Map();
  let next = 1;

  /**
   * The same thing keeps its number. The part after the dash changes with its
   * role or its name, or with the name of its row: lists use the same “Delete”
   * button again for another row.
   */
  function ref(it, pid, row) {
    const print = printOf(it.word || it.role, it.name, row?.name);
    const known = key(it.e);
    let id = byKey.get(known);
    if (id == null) {
      id = next++;
      byKey.set(known, id);
      if (byId.size > most)
        for (const old of [...byId.keys()].slice(0, most / 4)) {
          byKey.delete(key(byId.get(old).e));
          byId.delete(old);
        }
    }
    byId.set(id, { e: it.e, pid, row: row?.e, web: it.web });
    return `e${id}-${print}`;
  }

  /** Name and role as in the list, read again now. */
  async function fresh(e, web) {
    const it = await atspi.info(e, { web, kids: false });
    if (!it.name) it.name = await atspi.nameOf(it);
    return it;
  }
  /** Finds it again and makes sure that it is still the same. */
  async function resolve(text) {
    const [, id, print] = /^e(\d+)-([0-9a-f]+)$/.exec(text) ?? [];
    if (!id) throw fault("bad_request", "'ref' is not one of Isaac's");
    const thing = byId.get(Number(id));
    if (!thing)
      throw fault("stale", "this is no longer known, read the window again");
    try {
      const [it, row] = await Promise.all([
        fresh(thing.e, thing.web),
        thing.row && fresh(thing.row, thing.web),
      ]);
      if (printOf(it.word || it.role, it.name, row?.name) !== print)
        throw fault("stale", "this has changed, read the window again");
      return { ...it, pid: thing.pid, row };
    } catch (error) {
      throw told(error);
    }
  }
  return { ref, resolve };
}

module.exports = { createThings, printOf };
