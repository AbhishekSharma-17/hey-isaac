// The door for other programs is open exactly while the user wants it (OUT-8).
const { part } = require("../parts");
const { createOutside } = require("./index");
const { serve } = require("./door");

/**
 * createDoorway({ open, personal, computer, tasks, gate, started })
 * open({ onCall, onOwn }) opens the computer's door and gives what closes it.
 */
function createDoorway({ open, personal, ...parts }) {
  let current = null; // the door that is open or about to be: { isOver, close }
  let isBroken = false;
  let isQuitting = false;
  const listeners = new Set(); // for what Isaac started itself
  // One after another: a door that closes late would take the next one with it.
  let line = Promise.resolve();

  const isWanted = () => !isQuitting && personal.get("outside") === true;

  async function begin(door) {
    if (door.isOver) return;
    // Each door has its own Outside. So “for today” ends with the switch, and
    // a call through an old door stays refused when a new one opens.
    const outside = part("outside", createOutside({ ...parts, personal }));
    door.close = outside.close;
    try {
      const shut = await open({
        onCall: (connection) => serve(connection, outside),
        onOwn: (args) => listeners.forEach((listener) => listener(args)),
      });
      door.close = () => {
        shut();
        outside.close();
      };
    } catch (error) {
      console.error("The door for other programs:", error);
      if (current === door) isBroken = true;
      return;
    }
    if (door.isOver) door.close();
  }
  function end() {
    if (!current) return;
    const door = current;
    current = null;
    door.isOver = true;
    door.close?.();
    isBroken = false;
  }
  function follow() {
    if (!isWanted()) return end();
    if (current) return;
    const door = { isOver: false };
    current = door;
    line = line.then(() => begin(door));
  }
  personal.on("change", (key) => key === "outside" && follow());
  follow();

  return {
    /** "off", "open" or "broken", once a door that is opening is there. */
    async state() {
      await line;
      return !current ? "off" : isBroken ? "broken" : "open";
    },
    /** listener(args): Isaac itself started what called just now. It was refused. */
    onOwn(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      isQuitting = true;
      end();
    },
  };
}

module.exports = { createDoorway };
