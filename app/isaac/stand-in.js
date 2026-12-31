// The parts need each other, and one of them has to be made first. So every part
// gets stand-ins, which pass each call on to the real part.
const { part, parts } = require("./parts");

/**
 * standIns() -> { all, fill(name, made) }. all.tasks and so on work once fill()
 * has brought the real part. on() may be called before that and is remembered.
 */
function standIns() {
  const real = {};
  const early = [];
  function on(name, event, listener) {
    if (real[name]) return real[name].on(event, listener);
    const one = { name, event, listener };
    early.push(one);
    return () => {
      if (one.off) one.off();
      else early.splice(early.indexOf(one), 1);
    };
  }
  const all = Object.fromEntries(
    Object.entries(parts).map(([name, functions]) => [
      name,
      Object.fromEntries(
        Object.keys(functions).map((f) => [
          f,
          f === "on"
            ? (...args) => on(name, ...args)
            : (...args) => {
                if (!real[name]) throw Error(`There is no ${name} yet`);
                return real[name][f](...args);
              },
        ]),
      ),
    ]),
  );
  return {
    all,
    fill(name, made) {
      real[name] = part(name, made);
      for (const one of early.filter((e) => e.name === name)) {
        early.splice(early.indexOf(one), 1);
        one.off = real[name].on(one.event, one.listener);
      }
    },
  };
}

module.exports = { standIns };
