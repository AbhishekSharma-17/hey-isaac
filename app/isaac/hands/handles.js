// People, files and tabs as models see them: “person 1, Priya”. Numbers, mail
// addresses and folders stay here (ACT-6).
const { fault } = require("./faults");

const most = 500;

function createHandles() {
  const known = new Map();
  let last = 0;

  /** Remembers a thing and gives { kind, id, label } for Task.results. */
  function keep(kind, label, thing, same = () => false) {
    const old = [...known].find(
      ([, k]) => k.kind === kind && same(k.thing, thing),
    );
    const id = old?.[0] ?? `${kind} ${++last}`;
    known.set(id, { kind, label, thing });
    if (known.size > most) known.delete(known.keys().next().value);
    return { kind, id, label };
  }

  function get(kind, id) {
    // Models like to repeat the whole “person 1, Priya”, or say only the 1.
    const said = String(id).split(",")[0].trim().toLowerCase();
    const found = known.get(/^\d+$/.test(said) ? `${kind} ${said}` : said);
    if (found?.kind !== kind)
      throw fault("failed", `I don’t know this ${kind}. Find it first.`);
    return { ...found.thing, label: found.label };
  }
  return { get, keep };
}

module.exports = { createHandles };
