// The one-time test of a model (BRN-10): can it see, act, point, pick a number?
const { ask } = require("./ask");
const { decide } = require("./decisions");
const { read, toolsFor } = require("./format");
const { converter } = require("./positions");
const { first, second, inside } = require("./drawing");
const { known } = require("./models");
const { Failure } = require("./failure");

const system = [
  "You control a computer for one person. Answer with one `act` call and nothing else. Use the action `click` and the effect `none`.",
];
const patience = 60_000;
// The middle answer time above which a model feels slow in this role.
const slowAbove = { decide: 600, fast: 5_000, deep: 20_000 };
const says = {
  ready: "Ready",
  names_only: "Works by name only",
  slow: "Works, but slow",
  cannot: "Can’t do this job",
};
/** What a tested model can do in a role: a ConnectionTest. */
function verdict({ cannot, positions, ms }, role) {
  const result = cannot
    ? "cannot"
    : role !== "decide" && positions === "none"
      ? "names_only"
      : ms > slowAbove[role]
        ? "slow"
        : "ready";
  return { result, message: says[result] };
}
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];

const actions = [
  { name: "click", version: 1, input: {}, risk: 0, lock: "none", undo: false },
];
const box = (ref, name) => ({
  ref,
  role: "button",
  name,
  x: 0,
  y: 0,
  w: 1,
  h: 1,
});
const letters = "ABCDEFGH";
const buttons = Array.from({ length: 40 }, (_, i) =>
  box(i + 1, `Item ${letters[i % 8]}${(i >> 3) + 1}`),
);

/** Which way of counting puts at least five of six points into their shapes. */
function wayOfCounting(raw, scene, ways) {
  return ways.find((way) => {
    const place = converter(way, "", scene);
    const hits = scene.shapes.filter((s, i) => {
      const at = place(Number(raw[i]?.x), Number(raw[i]?.y));
      return at && inside(s, at.x, at.y);
    });
    return hits.length >= 5;
  });
}
const allWays = ["pixels", "thousand", "unit"].flatMap((positions) => [
  { positions },
  { positions, swapped: true },
]);

/** -> the model's profile. used(usage) books each call. */
async function tryChat({ request, line, model, used, now }) {
  const times = [];
  const call = async (more) => {
    const started = now();
    try {
      const answer = await ask({
        request,
        line,
        model,
        level: "quick",
        system,
        tools: toolsFor("fast"),
        silence: patience,
        ...more,
      });
      times.push(now() - started);
      used(answer.usage);
      return answer;
    } catch (error) {
      if (error.usage) used(error.usage);
      throw error;
    }
  };
  // "failed" and "unreadable" are what the model does. The others are about the key or the network.
  const own = (error) => {
    if (!["failed", "unreadable", "blocked"].includes(error.code)) throw error;
  };
  const shapesIn = async (scene, plain) => {
    const { calls } = await call({
      plain,
      picture: scene.picture,
      text: `The picture is ${scene.width} wide and ${scene.height} high. Click the centre of each shape once, in this order: ${scene.shapes.map((s) => s.name).join(", ")}. Give only x and y for each.`,
    });
    const steps = calls.find((c) => c.name === "act")?.input?.steps;
    return Array.isArray(steps) ? steps : [];
  };
  const picks = async (plain, ref) => {
    const { name } = buttons[ref - 1];
    const answer = await call({
      plain,
      text: `REQUEST  Click ${name}\nON SCREEN\n${buttons.map((b) => ` ${b.ref} button "${b.name}"`).join("\n")}\nGive only ref.`,
    });
    const view = { controls: buttons, width: 1, height: 1 };
    const profile = { positions: "none" };
    const { steps } = read(answer, {
      view,
      actions,
      profile,
      model,
      service: line.name,
    });
    return steps?.length === 1 && steps[0].ref === ref;
  };

  const one = first();
  // 1. Does it take a picture and answer in our form? If not with tools, then as plain JSON.
  let plain = false;
  let raw = (await shapesIn(one, false).catch(own)) ?? [];
  if (!raw.length) {
    plain = true;
    raw = (await shapesIn(one, true).catch(own)) ?? [];
  }
  const sees = raw.length > 0;
  const profile = known(model);
  if (profile && !plain) {
    // The family is known, so one good answer is enough.
    const good = wayOfCounting(raw, one, [profile]);
    if (good) return { ...profile, ms: middle(times) };
  }
  // 2. How does it count? A picture of another size must agree.
  let way = sees && wayOfCounting(raw, one, allWays);
  if (way) {
    const two = second();
    const again = (await shapesIn(two, plain).catch(own)) ?? [];
    way = wayOfCounting(again, two, [way]);
  }
  // 3. Three numbers from a list of 40.
  let right = 0;
  for (const ref of [7, 23, 38])
    if (await picks(plain, ref).catch(own)) right++;
  if (right < 3) return { cannot: true };
  // 4. Can it be told to think less?
  const think = { reasoning_effort: "low" };
  const lighter = line.own
    ? await call({
        think,
        plain,
        text: `Click the button "OK". Its ref is 1.`,
      }).then(
        () => true,
        (error) => own(error),
      )
    : false;
  return {
    positions: "none",
    ...way,
    ...(plain && { plain }),
    ...(lighter && { think }),
    ms: middle(times),
  };
}

const facts = [
  ["sky", "Is the sky blue on a clear day?", true],
  ["fish", "Do fish live in water?", true],
  ["sum", "Is two plus two five?", false],
  ["ice", "Is ice hotter than steam?", false],
];
/** Ten questions with known answers, three times. At least nine of ten must be right. */
async function tryDecider({ request, line, model, used, now }) {
  const scene = first();
  const options = buttons.map((b) => ({
    id: "e" + b.ref,
    meaning: `button "${b.name}"`,
  }));
  const rounds = [];
  for (const picks of [
    [3, 17, 40],
    [9, 22, 31],
    [1, 28, 36],
  ]) {
    const questions = [
      ...facts.map(([name, text]) => ({ name, kind: "yesno", ask: text })),
      ...picks.map((ref, i) => ({
        name: "pick" + i,
        kind: "choice",
        ask: `Which button is called ${buttons[ref - 1].name}?`,
        options,
      })),
      ...scene.shapes.slice(0, 3).map((s, i) => ({
        name: "place" + i,
        kind: "yesno",
        ask: `Is the ${s.name} in the right half of the picture?`,
      })),
    ];
    const wanted = [
      ...facts.map(([, , answer]) => answer),
      ...picks.map((ref) => "e" + ref),
      ...scene.shapes.slice(0, 3).map((s) => s.x > scene.width / 2),
    ];
    const started = now();
    try {
      const { answers, usage } = await decide({
        request,
        line,
        model,
        questions,
        evidence: {
          text: "A window with 40 buttons. The picture shows six shapes.",
          picture: scene.picture,
        },
        ms: patience,
      });
      used(usage);
      rounds.push({
        ms: now() - started,
        right: answers.filter((a, i) => a.value === wanted[i]).length,
      });
    } catch (error) {
      if (error.usage) used(error.usage);
      if (!["failed", "unreadable", "blocked"].includes(error.code))
        throw error;
      return { cannot: true };
    }
  }
  const right = rounds.reduce((sum, r) => sum + r.right, 0);
  return right < 27
    ? { cannot: true }
    : { ms: middle(rounds.map((r) => r.ms)) };
}

const failures = {
  bad_key: "bad_key",
  no_right: "bad_key",
  sign_in: "bad_key",
  no_plan: "bad_key",
  not_connected: "bad_key",
  no_model: "no_model",
  credit: "limit",
  busy: "limit",
  plan_limit: "limit",
  offline: "offline",
  slow: "offline",
};

/**
 * tryout({ request, line, model, role, used, now }) -> { test: ConnectionTest, profile? }
 * No profile: there is nothing to remember, so it can be tested again.
 */
async function tryout(all) {
  try {
    const profile = await (all.role === "decide" ? tryDecider : tryChat)(all);
    const test = verdict(profile, all.role);
    return profile.cannot ? { test } : { test, profile };
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    const result = failures[error.code] ?? "cannot";
    return { test: { result, message: error.message } };
  }
}

module.exports = { tryout, verdict };
