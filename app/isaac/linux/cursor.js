// Keeps an eye on the box that is typed into. A page can move the cursor to its
// password box after any letter, and tells it only a moment later. So the next
// letter waits until the app has shown what the last one did.
const { key } = require("./atspi");
const { pause } = require("./input");
const { role, state } = require("./roles");

const patient = 150; // ms. A box that is full shows nothing
// A page also reacts to the key going up, or lets a moment pass. Its browser
// needs up to about 30 ms to tell. What comes later than this can cost a letter.
const quiet = 40;

/** e: the element with the cursor, as reader.cursorOf() gives it. inPage: of a browser. */
function follow(atspi, e, inPage) {
  const first = atspi.focused(e);
  let before = null;
  let isShown = true; // the box shows the last letter
  const suggestions = new Set();
  // A page that marks a suggestion says that the suggestion has the cursor now,
  // but the letters still go to the box.
  async function isSuggestion(last) {
    const [box, it] = await Promise.all(
      [e, last].map((one) => atspi.info(one, { web: true, kids: false })),
    );
    return (
      box.word === "combo box" &&
      [role.listItem, role.cell, role.menuItem].includes(it.role) &&
      !it.has(state.editable) &&
      it.word !== "password box"
    );
  }
  async function hasMoved() {
    const last = atspi.focused(e);
    if (last === first || !last || key(last) === key(e)) return false;
    if (suggestions.has(key(last))) return false;
    if (!(await isSuggestion(last).catch(() => false))) return true;
    suggestions.add(key(last));
    return false;
  }
  /** How much is in it and where the cursor is. Never what it says. */
  const size = async () => {
    const all = await Promise.all(
      ["CharacterCount", "CaretOffset"].map((name) =>
        atspi.maybe(atspi.get(e, "Text", name)),
      ),
    );
    return all[0] == null ? null : all.join();
  };
  return {
    /** Whether the cursor is still in it, and it still is no password box. */
    async isHere() {
      const [it, now] = await Promise.all([
        atspi.info(e, { web: true, kids: false }),
        size(),
      ]);
      before = now;
      if (it.word === "password box" || (await hasMoved())) return false;
      const last = atspi.focused(e);
      const isMarked = !!last && suggestions.has(key(last));
      // If the cursor really went to the suggestion, the box shows no more letters.
      return it.has(state.focused) || (isMarked && isShown);
    },
    /** Resolves once the app has shown the last letter, or something else happened. */
    async settled() {
      const end = performance.now() + (before == null ? 30 : patient);
      isShown = false;
      while (performance.now() < end && !(await hasMoved())) {
        await pause(2);
        isShown = before != null && (await size()) !== before;
        if (isShown) break;
      }
      const still = performance.now() + (inPage ? quiet : 0);
      while (performance.now() < still && !(await hasMoved())) await pause(2);
    },
  };
}

module.exports = { follow };
