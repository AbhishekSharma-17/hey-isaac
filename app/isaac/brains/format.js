// The one format in which Fast and Deep answer: act, mark and plan. Flat on
// purpose, because nested choices are where services differ most.
const { effects } = require("../contracts");
const { Failure } = require("./failure");
const { converter } = require("./positions");
const { calm } = require("../show/sketch");

const text = { type: "string" };
const number = { type: "number" };
const where = {
  ref: {
    type: "integer",
    description: "The number from the list. First choice",
  },
  words: { ...text, description: "Exact text on screen. Second choice" },
  x: { ...number, description: "Centre of the target. Last choice" },
  y: number,
  x2: { ...number, description: "The end of a drag, a line or an area" },
  y2: number,
};
const several = (items, maxItems, extra) => ({
  type: "object",
  properties: { [extra]: { type: "array", minItems: 1, maxItems, items } },
  required: [extra],
});
const item = (properties, required) => ({
  type: "object",
  properties,
  required,
});
const corners = ["top left", "top right", "bottom left", "bottom right"];
const markTools = [
  "point",
  "box",
  "circle",
  "underline",
  "highlight",
  "arrow",
  "step",
  "write",
  "clear",
];
const mostSteps = 8;
const mostMarks = 6;
const mostPoints = 500;

const steps8 = several(
  item(
    {
      action: {
        ...text,
        description: "One of AVAILABLE NOW, or done, ask_user or hand_over",
      },
      ...where,
      points: {
        type: "array",
        items: item({ x: number, y: number }, ["x", "y"]),
        description: "Only for draw: the line, in the units of x and y",
      },
      text: {
        ...text,
        description:
          "The words to type. With done the answer, only if the person asked to know something, with ask_user the question, with hand_over the reason. Only the words of done and ask_user are shown to the person",
      },
      input: {
        type: "object",
        description: "What else this action takes, by the names listed with it",
      },
      effect: {
        ...text,
        enum: effects,
        description:
          "What this very step does for good. none for nearly all. delete: something saved is gone. move: a file changes its place. run: a command or program. accept: terms or a permission. record: the screen or sound is recorded. share: others get access",
      },
      expect: {
        ...text,
        description:
          "Only for the last step: what should be visible afterwards, in a few words",
      },
    },
    ["action", "effect"],
  ),
  mostSteps,
  "steps",
);
const act = {
  name: "act",
  description:
    "Do up to 8 steps on the computer, in this order. It is also the only way to finish, to answer and to ask: with done, ask_user or hand_over as the last step. If these steps finish everything, put done right behind them.",
  schema: {
    ...steps8,
    properties: {
      note: {
        ...text,
        description:
          "For your own memory, in every call, as short as you can: what you found out, with the names and numbers you will need later, and what comes next. The person never sees it",
      },
      part: {
        ...text,
        description:
          "With a PLAN, or after a todo: the number of the part that these steps are for. A higher one than before says that you see the ones before done",
      },
      todo: {
        type: "array",
        maxItems: 8,
        items: text,
        description:
          "The person sees this list while you work. For a request with more than one part: with your first steps, all its parts in order, each in two to six plain words in their language, such as “Open WhatsApp”, “Find the chat with Ana”. Later only if the parts change, then the whole list anew. Leave it out for anything smaller, and with a PLAN",
      },
      ...steps8.properties,
    },
    required: ["note", "steps"],
  },
};
const marking = (tools, more) => ({
  name: "mark",
  description:
    "Draw up to 6 marks on the screen: box, circle, arrow, underline, highlight, point, or numbered steps. For a name or other text: words, exactly as it stands there, with x and y too. For a control: ref. For a picture or an area: x and y of its top left corner, x2 and y2 of its bottom right. Isaac finds the exact edges. Marks never click.",
  schema: several(
    item(
      {
        tool: { ...text, enum: tools },
        ...where,
        ...more,
        corner: { ...text, enum: corners },
        label: text,
        n: { type: "integer", description: "The number of a step mark" },
      },
      ["tool"],
    ),
    mostMarks,
    "marks",
  ),
});
const mark = marking(markTools);
// Models hear of it only after the person asked for a sketch (SHW-11).
const markOrSketch = marking([...markTools, "freehand"], {
  points: {
    type: "array",
    items: item({ x: number, y: number }, ["x", "y"]),
    description:
      "Only for freehand, for the sketch the person asked for: one line, as 10 to 100 points in the order it is drawn, in the units of x and y. Each new line is a mark of its own",
  },
});
const plan = {
  name: "plan",
  description:
    "Only if you are asked to plan again: the job in up to 8 steps. Otherwise use todo in act.",
  schema: several(
    item(
      {
        goal: text,
        text: { ...text, description: "The exact text or address it needs" },
        expect: { ...text, description: "What is visible when it worked" },
        who: {
          ...text,
          enum: ["decide", "you"],
          description: "you: this step needs judgement",
        },
        approval: { type: "boolean" },
      },
      ["goal", "expect", "who", "approval"],
    ),
    mostSteps,
    "steps",
  ),
};
const toolsFor = (role, maySketch) => [
  act,
  maySketch ? markOrSketch : mark,
  ...(role === "deep" ? [plan] : []),
];

// A tool call that was written as text. Nobody should ever read that.
const leaked =
  /<\/?(?:\w+:)?(?:invoke|parameter|function_calls|tool_call)\b|^\s*(?:```\w*\s*)?\{\s*"(?:act|mark|plan|steps|note)"/;

// "Finished" and "a question for you" reach the task manager as a step. The
// gate never gets them.
const ends = ["done", "ask_user"];

const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
// Smaller models often write 12 as "12".
const asNumber = (v) =>
  typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : v;
// An empty `text` empties a box. Every other empty field only fills a gap.
const pick = (from, names) =>
  Object.fromEntries(
    names
      .filter((n) => from[n] != null && (from[n] !== "" || n === "text"))
      .map((n) => [n, from[n]]),
  );

/**
 * What a model answered -> { steps?, marks?, plan?, text?, handOver? } with positions
 * in pixels of the view's picture. Throws a Failure if any piece of it is wrong,
 * so that nothing runs from half an answer. Without `maySketch` a sketch is left out,
 * and if nothing else was answered, `noSketch` says why.
 */
function read(
  { calls, text: said },
  { view, actions, profile, model, service, maySketch, noSketch },
) {
  const no = () => {
    throw new Failure("unreadable", service);
  };
  const listOf = (name, key, most) => {
    const found = calls
      .filter((c) => c.name === name)
      .flatMap((c) => (isObject(c.input) ? c.input[key] : no()));
    return found.length > most || !found.every(isObject) ? no() : found;
  };
  if (calls.some((c) => !["act", "mark", "plan"].includes(c.name))) no();

  const place =
    view && profile.positions !== "none" && converter(profile, model, view);
  const target = (from) => {
    const at = Object.fromEntries(
      ["ref", "x", "y", "x2", "y2"].map((n) => [n, asNumber(from[n]) ?? null]),
    );
    if (Object.values(at).some((v) => v !== null && !Number.isFinite(v))) no();
    if (at.ref !== null && !view?.controls.some((c) => c.ref === at.ref)) no();
    const point = (a, b) => {
      if (a === null && b === null) return null;
      return (place && a !== null && b !== null && place(a, b)) || no();
    };
    const from1 = point(at.x, at.y);
    const to = point(at.x2, at.y2);
    if (from.words != null && typeof from.words !== "string") no();
    if (from.words && !view) no(); // nobody can look for them
    return {
      ...(at.ref !== null && { ref: at.ref }),
      ...pick(from, ["words"]),
      ...from1,
      ...(to && { x2: to.x, y2: to.y }),
    };
  };
  const texts = (from, names) =>
    names.every((n) => from[n] == null || typeof from[n] === "string")
      ? pick(from, names)
      : no();

  const lineOf = (points) => {
    if (!Array.isArray(points) || points.length > mostPoints) no();
    return points.map((p) => {
      const [x, y] = isObject(p) ? [asNumber(p.x), asNumber(p.y)] : no();
      if (!Number.isFinite(x) || !Number.isFinite(y)) no();
      return place?.(x, y) || no();
    });
  };
  const steps = listOf("act", "steps", mostSteps).map((s, i, all) => {
    const ending = ends.includes(s.action) || s.action === "hand_over";
    if (
      ending ? i !== all.length - 1 : !actions.some((a) => a.name === s.action)
    )
      no();
    const effect = s.effect ?? "none";
    if (!effects.includes(effect) || (s.input != null && !isObject(s.input)))
      no();
    // Quick models sometimes put the keys to press into the input.
    const isInside = !ending && s.text == null && !!s.input?.text;
    const { text: _, ...others } = s.input ?? {};
    const input = isInside ? others : s.input;
    return {
      action: s.action,
      ...target(s),
      ...(s.action === "draw" && { points: lineOf(s.points) }),
      ...texts(s, ["expect"]),
      ...texts(isInside ? s.input : s, ["text"]),
      ...(input && (!isInside || Object.keys(input).length) && { input }),
      effect,
    };
  });
  /** The lines of a sketch: it ends where it leaves the picture, and starts again inside. */
  const linesOf = (points) => {
    if (!Array.isArray(points) || points.length > mostPoints) no();
    const lines = [[]];
    for (const p of points) {
      const [x, y] = isObject(p) ? [asNumber(p.x), asNumber(p.y)] : no();
      if (!Number.isFinite(x) || !Number.isFinite(y)) no();
      const at = place(x, y);
      if (at) lines.at(-1).push(at);
      else lines.push([]);
    }
    const drawn = lines.filter((line) => calm(line));
    return drawn.length ? drawn : [[]]; // Show says that nothing is left
  };
  const given = listOf("mark", "marks", mostMarks);
  const wanted = given.filter((m) => maySketch || m.tool !== "freehand");
  const rests = []; // the lines of sketches after their first
  const firsts = wanted.map((m) => {
    const isSketch = m.tool === "freehand";
    if (!isSketch && !markTools.includes(m.tool)) no();
    if (m.corner && !corners.includes(m.corner)) no();
    const n = asNumber(m.n);
    if (n != null && !(Number.isSafeInteger(n) && n >= 0)) no();
    const [points, ...more] = isSketch ? linesOf(m.points) : [];
    rests.push(...more.map((line) => ({ tool: m.tool, points: line })));
    return {
      tool: m.tool,
      ...(isSketch ? { points } : target(m)),
      ...texts(m, ["corner", "label"]),
      ...(n != null && { n }),
    };
  });
  const marks = [...firsts, ...rests].slice(0, mostMarks);
  const planned = listOf("plan", "steps", mostSteps).map((p, i) => {
    if (typeof p.goal !== "string" || !p.goal.trim()) no();
    return {
      id: String(i + 1),
      needs: i ? [String(i)] : [],
      goal: p.goal,
      ...texts(p, ["text"]),
      expect: texts(p, ["expect"]).expect ?? "",
      // Whatever isn't clearly easy stays with the model that can judge.
      who: p.who === "decide" ? "decide" : "you",
      approval: p.approval !== false,
    };
  });

  const words = said.trim();
  const note = calls.find((c) => typeof c.input.note === "string")?.input.note;
  if (leaked.test(words) && !calls.length) no();
  if (steps.length && marks.length) no();
  if (!steps.length && !marks.length && !planned.length && !words)
    return given.length ? { text: noSketch } : no();
  const last = steps.at(-1);
  const part = calls.find((c) => c.name === "act")?.input.part;
  const isPart = ["string", "number"].includes(typeof part);
  // Only for the card, so a broken list spoils no answer.
  const parts = calls.find((c) => c.name === "act")?.input.todo;
  const todo = (Array.isArray(parts) ? parts : [])
    .filter((t) => typeof t === "string" && t.trim())
    .slice(0, mostSteps)
    .map((t) => t.replace(/\s+/g, " ").trim().slice(0, 80));
  const noted = {
    ...(note?.trim() && { note: note.trim() }),
    ...(isPart && String(part).trim() && { part: String(part).trim() }),
    ...(todo.length > 1 && { todo }),
  };
  if (last?.action === "hand_over")
    return { handOver: "unsure", ...noted, text: last.text ?? words };
  // Words beside a call are the model's own thoughts. Only what it puts into
  // “done” or a question is for the person, or an answer without any call.
  const isEnding = ends.includes(last?.action);
  const alone = steps.length === (isEnding ? 1 : 0) && !leaked.test(words);
  const answer = (isEnding && last.text) || (alone ? words : "");
  return {
    ...(steps.length && { steps }),
    ...(marks.length && { marks }),
    ...(planned.length && { plan: planned }),
    ...noted,
    ...(answer && { text: answer }),
  };
}

/** For a model without tools: the same answer as one JSON object in its text. */
const plainRule = (tools) =>
  `You have no tools here. Answer with exactly one JSON object and nothing else, such as {"act":{"steps":[…]}}. These are its forms:\n${tools
    .map((t) => `"${t.name}": ${t.description} ${JSON.stringify(t.schema)}`)
    .join("\n")}\nOr answer {"text":"…"} if only words are needed.`;
function fromPlain(answer) {
  const found = /\{[\s\S]*\}/.exec(answer.text);
  let value;
  try {
    value = JSON.parse(found?.[0]);
  } catch {}
  if (!isObject(value)) return answer;
  return {
    ...answer,
    text: typeof value.text === "string" ? value.text : "",
    calls: ["act", "mark", "plan"]
      .filter((name) => value[name])
      .map((name) => ({ name, input: value[name] })),
  };
}

module.exports = { toolsFor, read, plainRule, fromPlain, ends };
