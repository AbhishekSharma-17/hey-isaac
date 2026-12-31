// A pretend version of any part in app/isaac/parts.js. It answers from a table
// and can be told to be late, wrong, silent or broken for the next calls.
const { parts, part } = require("../../../app/isaac/parts");

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Used by the pretend computer too.
function moods() {
  const waiting = new Map();
  return {
    /**
     * What happens at the next calls of `name`, one after another:
     * { late: ms }, { answer: value }, { fails: "code" } or { never: true }.
     * `late` goes together with the others.
     */
    next: (name, ...what) =>
      waiting.set(name, [...(waiting.get(name) ?? []), ...what]),
    apply(name, usual) {
      const mood = waiting.get(name)?.shift();
      if (!mood) return usual();
      if (mood.never) return new Promise(() => {});
      const go = () => {
        if (mood.fails)
          throw Object.assign(Error("Pretend: " + mood.fails), {
            code: mood.fails,
          });
        return "answer" in mood ? mood.answer : usual();
      };
      return mood.late ? later(mood.late).then(go) : go();
    },
  };
}

/**
 * pretend("brains", { think: (role, input) => reply, test: fixedAnswer })
 * calls: every call as [name, ...arguments]. tell(event, ...): reaches the listeners of on().
 */
function pretend(name, answers = {}) {
  const unknown = Object.keys(answers).find(
    (f) => !Object.hasOwn(parts[name], f),
  );
  if (unknown) throw Error(`${name} has no ${unknown}`);
  const calls = [];
  const listeners = [];
  const mood = moods();
  const made = {};
  for (const f of Object.keys(parts[name]))
    made[f] = (...args) => {
      calls.push([f, ...args]);
      if (f === "on") {
        listeners.push(args);
        return () => listeners.splice(listeners.indexOf(args), 1);
      }
      return mood.apply(f, () =>
        typeof answers[f] === "function" ? answers[f](...args) : answers[f],
      );
    };
  return {
    ...part(name, made),
    calls,
    next: mood.next,
    tell: (event, ...args) => {
      if (!Object.hasOwn(parts[name].on.events, event))
        throw Error(`${name} has no event ${event}`);
      for (const [wanted, listener] of [...listeners])
        if (wanted === event) listener(...args);
    },
  };
}

module.exports = { pretend, moods };
