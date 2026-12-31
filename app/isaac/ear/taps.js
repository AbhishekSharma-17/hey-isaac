// Keys that macOS doesn't offer as shortcuts: Command, Option and so on alone, and mouse buttons,
// pressed once, twice or held. The Mac library only tells when they go down and up.
const holdAfter = 150; // right Option also types symbols. A letter would follow by then
const longestTap = 500;
const twiceWithin = 400;

const pattern =
  /^(cmd|ctrl|shift|leftOption|rightOption|fn|mouse\d{1,2})( twice)?$/;
/** { key, twice } or null for every other shortcut. */
function tapOf(keys) {
  const found = pattern.exec(keys);
  return found && { key: found[1], twice: !!found[2] };
}

/**
 * has(keys, action?): whether someone uses this. fire(keys, phase): it happened,
 * "once" for a tap, "down" and "up" for a key that is held to talk.
 */
function createTaps({ has, fire }) {
  const downs = new Map(); // key -> { at, talking, other, timer }
  const firsts = new Map(); // key -> { at, timer }: a tap that may be the first of two

  function down(key, at) {
    if (downs.has(key)) return;
    const press = { at, talking: false, other: false };
    if (has(key, "talk"))
      press.timer = setTimeout(() => {
        press.talking = true;
        fire(key, "down");
      }, holdAfter);
    downs.set(key, press);
  }
  function up(key, at) {
    const press = downs.get(key);
    if (!press) return;
    downs.delete(key);
    clearTimeout(press.timer);
    if (press.talking) return fire(key, "up");
    if (press.other || at - press.at > longestTap) return;
    const twice = key + " twice";
    if (!has(twice)) return fire(key, "once");
    const first = firsts.get(key);
    clearTimeout(first?.timer);
    firsts.delete(key);
    if (first && at - first.at <= twiceWithin) return fire(twice, "once");
    const timer = setTimeout(() => {
      firsts.delete(key);
      fire(key, "once");
    }, twiceWithin);
    firsts.set(key, { at, timer });
  }
  /** Something else was pressed meanwhile, so it was no tap. */
  function other() {
    for (const press of downs.values()) {
      press.other = true;
      if (!press.talking) clearTimeout(press.timer);
    }
  }
  return {
    key({ key, down: isDown, at, alone }) {
      if (isDown) return down(key, at);
      if (alone === false) other();
      up(key, at);
    },
    other,
  };
}

module.exports = { createTaps, tapOf };
