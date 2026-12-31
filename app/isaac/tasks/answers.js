// The answer on the screen: its text appears while a model writes it.
const { spanOf } = require("../show/shapes");
const { quietly } = require("./time");

// Letters. What a model says beside its steps is short, so only more is shown
// before it is known if steps follow.
const ASIDE = 160;

const aims = (m) => m.ref != null || m.words != null || m.x != null;
/** What Eyes looks for: the thing, or for a sketch the area around its points. */
function targetOf(mark) {
  if (mark.tool !== "freehand") return aims(mark) ? mark : null;
  if (!mark.points?.length) return null;
  const { x, y, w, h } = spanOf(...mark.points);
  return { tool: mark.tool, x, y, x2: x + w, y2: y + h };
}

/**
 * open(isLive, frameId, taskId?) -> { on, end }. `on` goes to brains.think. end(reply)
 * puts the checked answer in place of what was streamed, and only then draws.
 */
function createAnswers({ show, eyes }) {
  let count = 0;
  return function open(isLive, frameId, taskId) {
    let id = `answer-${++count}`;
    const marks = [];
    let shown = null; // the text so far
    let held = ""; // not shown yet
    let isOver = false;
    function write(text) {
      if (isOver || !isLive() || !text) return;
      if (shown === null) show.start(id, taskId);
      shown = (shown ?? "") + text;
      show.append(id, text);
    }
    function stream(text) {
      held += text;
      if (shown === null && held.length <= ASIDE) return;
      write(held);
      held = "";
    }
    async function draw(mark) {
      const target = targetOf(mark);
      const found = target
        ? await quietly(() => eyes.find(target, frameId, "show"))
        : null;
      if (isLive()) await quietly(() => show.mark(id, mark, found));
    }
    return {
      on: { onText: stream, onMark: (mark) => marks.push(mark) },
      end(reply) {
        const text = reply ? reply.text : held;
        if (reply && shown !== null && shown !== text && isLive()) {
          show.clear(id);
          id = `answer-${++count}`; // what was cleared stays closed
          shown = null;
        }
        if (text && shown === null) write(text);
        if (reply && marks.length && isLive()) {
          if (shown === null) show.start(id, taskId);
          shown ??= "";
          marks.forEach(draw);
        }
        if (shown !== null && !isOver) show.end(id);
        isOver = true;
      },
    };
  };
}

module.exports = { createAnswers };
