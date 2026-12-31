// A Personal with pretend neighbours in a folder of its own.
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { part } = require("../../../app/isaac/parts");
const {
  createPersonal,
  openSaved,
} = require("../../../app/isaac/personal/index");
const { pretend } = require("../pretend/part");

const task = (more) => ({
  id: "t1",
  epoch: 1,
  request: "Run the playbook",
  corrections: [],
  state: "running",
  lock: "screen",
  needs: [],
  results: [],
  from: "you",
  steps: [],
  ...more,
});
const final = (text, more) => ({
  utteranceId: "u1",
  text,
  startedAt: 1,
  endedAt: 2,
  source: "spoken",
  ...more,
});

/** A pretend key store. It only turns the text around. */
const cipher = {
  isLocked: false,
  isEncryptionAvailable: () => !cipher.isLocked,
  encryptString: (text) => Buffer.from([...text].reverse().join("")),
  decryptString: (data) => [...data.toString()].reverse().join(""),
};

/** start(t, { cost, begin }): begin(text, playbookId, set) is tasks.start. Cleaned up after the test. again() opens the same folder once more. */
function start(t, { cost, begin } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "isaac-personal-"));
  t?.after(() => rmSync(folder, { recursive: true, force: true }));
  let list = [];
  let clock = 1_800_000_000_000;
  let clicks = 0;
  const tasks = pretend("tasks", {
    list: () => list,
    start(request, playbookId) {
      if (begin) return begin(request, playbookId, set);
      const started = task({ request, playbookId });
      set([...list, started]);
      return started;
    },
  });
  /** What Tasks tells everybody, and answers from then on. */
  function set(next) {
    list = next;
    tasks.tell("change", next);
  }
  const brains = pretend("brains", {
    cost: cost ?? (() => ({ usd: 0.02, unknown: 0, planCalls: 0 })),
  });
  const now = () => clock;
  const open = () => {
    const saved = openSaved({ folder, now, cipher });
    return {
      saved,
      personal: part("personal", createPersonal({ saved, tasks, brains, now })),
    };
  };
  const first = open();
  return {
    ...first,
    folder,
    tasks,
    brains,
    set,
    again: open,
    pass: (ms) => (clock += ms),
    now,
    /** The user says it and clicks Save. */
    async tell(text, scope) {
      const draft = await first.personal.propose(final(text));
      return first.personal.remember(
        { ...draft, ...(scope && { scope }) },
        "click-" + ++clicks,
      );
    },
    async book(more) {
      const { playbook } = await first.personal.save({
        id: "new",
        name: "Invoices",
        instructions: "Goal: File the invoices",
        facts: [],
        usesGeneral: true,
        recordings: [],
        ...more,
      });
      return playbook;
    },
  };
}
const texts = (book) => book.facts.map((f) => f.text);

module.exports = { cipher, start, task, final, texts };
