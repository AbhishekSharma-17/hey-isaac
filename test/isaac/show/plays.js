// The states that are photographed: what the other parts say in each of them.
// `at` is the part of the screen that the picture shows.
const { steps, task } = require("./stage");

const ALL = { x: 440, y: 0, w: 1000, h: 560 };
const BAR = { x: 480, y: 0, w: 480, h: 190 };
const on = { on: true };
const off = { on: false, reason: "user" };
const say = (s, look, text = "", mic = off) =>
  s.show.state({ look, text, mic, waiting: 0 });
const tell = (s, id, text, isEnded = true) => {
  s.show.start(id);
  s.show.append(id, text);
  if (isEnded) s.show.end(id);
};
const list = (now) =>
  steps(
    ["Find the June report in Finder", "done"],
    ["Open Mail and write to Priya", now],
    ["Attach the report", "todo"],
    ["Ask you before it goes out", "todo"],
  );
const queued = [
  task({
    id: "t2",
    request: "Turn the volume down a little",
    state: "queued",
    lock: "none",
  }),
  task({
    id: "t3",
    request: "Put the meeting with Marta into the calendar",
    state: "queued",
    from: "tool",
    caller: "Claude Code",
  }),
];
const LONG = `The June report is ready to send. Three things stand out:

1. **Revenue** rose to $48,200, which is 12% more than in May.
2. **Travel** went over its budget by $1,140. Most of it is the Lisbon trip.
3. Two invoices are still open:
   - Halden Print, due on 3 July
   - Oak & Pine, due on 11 July

## What I would check
The total on page 4 doesn’t match the table on page 2. The page says \`48,020\`, the table says \`48,200\`.

> Figures are provisional until the audit is complete.

Say “open page 4” and I’ll show you the place.`;

module.exports = {
  resting: {
    at: BAR,
    run: (s) =>
      s.ear.tell("Call", { action: "open", phase: "once", source: "wake" }),
  },
  typing: {
    at: BAR,
    run: (s) =>
      s.ear.tell("Call", { action: "open", phase: "once", source: "key" }),
    type: "Find the June report, send it to Priya and ask her if the numbers on page 4 are right.\nThen remind me on Friday.",
  },
  listening: {
    at: BAR,
    run(s) {
      say(s, "listening", "", on);
      s.ear.tell("Partial", {
        utteranceId: "u",
        text: "find the June report and send it to",
        at: 1,
      });
    },
  },
  thinking: {
    at: BAR,
    run: (s) => say(s, "thinking", "Send the June report to Priya", on),
  },
  working: {
    at: ALL,
    run(s) {
      s.tasks.tell("change", [task({ steps: list("doing") }), ...queued]);
      say(s, "working", "Opening Mail", on);
      s.brains.tell("usage", {
        connection: "c",
        model: "m",
        role: "fast",
        taskId: "task-1",
        newIn: 1,
        cacheRead: 0,
        cacheWrite: 0,
        out: 1,
      });
    },
  },
  waiting: {
    at: BAR,
    run(s) {
      s.tasks.tell("change", [task({ state: "waiting", reason: "answer" })]);
      say(s, "asking", "Which Priya, Shah or Nair?", on);
    },
  },
  paused: {
    at: BAR,
    run: (s) => say(s, "paused", "Paused. You used the mouse in Mail", off),
  },
  doubt: {
    at: BAR,
    run(s) {
      say(s, "ready", "", on);
      s.show.choose(
        { text: "I like tea", choices: ["save", "ignore"] },
        () => {},
      );
    },
  },
  "short answer": {
    at: BAR,
    run(s) {
      s.tasks.tell("change", [task()]);
      s.tasks.tell("change", [task({ state: "done" })]);
      tell(s, "a", "Sent. Priya got the June report at 14:32.");
      s.brains.tell("usage", {
        connection: "c",
        model: "m",
        role: "fast",
        taskId: "task-1",
        newIn: 1,
        cacheRead: 0,
        cacheWrite: 0,
        out: 1,
      });
    },
  },
  "long answer": {
    at: ALL,
    run(s) {
      tell(s, "a", LONG);
      say(s, "listening", "", on);
    },
  },
  error: {
    at: BAR,
    run: (s) =>
      say(
        s,
        "error",
        "The key for Claude was refused. Check it in Settings, then say “carry on”.",
        off,
      ),
  },
  marks: {
    at: { x: 0, y: 0, w: 1000, h: 900 },
    run(s) {
      // s.at(name): where this thing really is on the backdrop.
      const show = (mark, found) => s.show.mark("a", mark, found);
      tell(s, "a", "New message is here, and these two are still open.");
      show({ tool: "point", ref: 1, label: "New message" }, s.at("new"));
      show({ tool: "circle", ref: 2, label: "Not paid" }, s.at("open"));
      show(
        { tool: "underline", words: "x", label: "Doesn’t match page 2" },
        s.at("total"),
      );
      show({ tool: "highlight", words: "x" }, s.at("note"));
      show(
        { tool: "circle", x: 1, y: 1, label: "Highest in June" },
        {
          ...s.at("peak"),
          by: "pixels",
          loose: true,
        },
      );
      show({
        tool: "write",
        corner: "bottom left",
        label: "Ask Marta about Lisbon before Friday",
      });
    },
  },
  sketch: {
    at: { x: 0, y: 0, w: 1000, h: 900 },
    run(s) {
      const draw = (points, more) => {
        const marked = points.map(([x, y]) => ({ x, y }));
        const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
        const [x, y] = [Math.min(...xs), Math.min(...ys)];
        const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
        const place = { x, y, w, h, frameId: 1 };
        const mark = { tool: "freehand", points: marked, ...more };
        s.show.mark("a", mark, { place, by: "pixels", loose: true });
      };
      // As a model answers: many points with small mistakes, or only a few.
      const around = (cx, cy, rx, ry, n, shake) =>
        Array.from({ length: n + 1 }, (_, i) => {
          const [turn, off] = [(2 * Math.PI * i) / n, shake * Math.sin(i * 37)];
          return [
            cx + (rx + off) * Math.cos(turn),
            cy + (ry + off) * Math.sin(turn),
          ];
        });
      tell(s, "a", "A small house with the sun over it, and the way there.");
      draw(
        [
          [660, 800],
          [660, 700],
          [740, 640],
          [820, 700],
          [820, 800],
          [660, 800],
        ],
        { label: "Your sketch" },
      );
      draw([
        [720, 800],
        [720, 745],
        [760, 745],
        [760, 800],
      ]);
      draw(around(900, 620, 34, 34, 12, 0));
      draw(around(560, 300, 150, 70, 300, 2));
      draw(
        Array.from({ length: 60 }, (_, i) => [
          260 + i * 6.5,
          790 + 26 * Math.sin(i / 6) + Math.sin(i * 41),
        ]),
      );
    },
  },
  steps: {
    at: { x: 0, y: 0, w: 1000, h: 900 },
    run(s) {
      const show = (mark, found) => s.show.mark("a", mark, found);
      tell(s, "a", "Do these three from top to bottom.");
      show(
        { tool: "step", ref: 1, n: 1, label: "Open the drafts" },
        s.at("drafts"),
      );
      show({ tool: "step", ref: 2, n: 2 }, s.at("marta"));
      show(
        { tool: "box", ref: 3, label: "The part that changed" },
        s.at("table"),
      );
      show({ tool: "arrow", ref: 4, label: "Then send it" }, s.at("send"));
    },
  },
};
