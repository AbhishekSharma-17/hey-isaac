// Recordings with the real watching: somebody shows a job in the demo windows, and Isaac repeats it.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { act, plays } = require("./walks");

const unsure = act({ action: "hand_over", text: "I can’t tell" });
const slow = (walk) => Object.assign(walk, { patience: 100_000 });

/** What the user does with the demo windows, as a hand does it. */
function person({ mac, demo, hand, pause }) {
  const find = async (name, role, near) => {
    const { controls } = await mac.read(demo.pid);
    const hits = controls.filter(
      (c) =>
        c.name === name && c.role === role && (!near || c.near?.includes(near)),
    );
    assert.equal(hits.length, 1, `${hits.length} times ${role} ${name}`);
    return hits[0];
  };
  const click = async (name, role = "button", near) => {
    const { x, y, w, h } = await find(name, role, near);
    hand("--hand", Math.round(x + w / 2), Math.round(y + h / 2));
    await pause(700); // to see what came of it
  };
  return {
    click,
    find,
    async write(name, text, role = "text box") {
      await click(name, role);
      hand("type", text);
      await pause(300);
    },
    async menu(...names) {
      hand("--menu", demo.pid, ...names);
      await pause(700);
    },
  };
}

async function front({ mac, demo, until }) {
  await mac.releaseAll();
  await mac.apps.toFront(demo.pid);
  await until(
    "the demo window in front",
    async () => (await mac.apps.front())?.pid === demo.pid,
  );
}

/** Between Record and Finish. Gives the draft, or null if nothing was kept. */
async function record(world, job) {
  const { isaac, settings, sign, until, pause } = world;
  settings.find()?.close();
  await isaac.recordings.cancel();
  await isaac.recordings.drop();
  await front(world);
  await isaac.recordings.start("general");
  await sign.opens();
  await pause(300);
  await job(person(world), world);
  await sign.click("#finish");
  await sign.closes();
  await until("the end", () => !isaac.recordings.state().isOn);
  await pause(500);
  return isaac.recordings.state().draft;
}
async function save({ isaac, settings }, draft, name) {
  const steps = draft.steps.map(({ id }) => ({ id }));
  const saved = await isaac.recordings.save({ name, purpose: "", steps });
  assert.ok(saved.ok, saved.error);
  settings.find()?.close();
  return saved.id;
}
const short = (draft) =>
  draft.steps.map((s) => [
    s.label,
    ...(s.expect ? [Object.values(s.expect)[0]] : []),
  ]);
/** What reached the demo windows, without the answers to our own commands. */
const reached = (demo, from) =>
  demo.seen
    .slice(from)
    .filter((x) => !x.state)
    .flatMap(({ at, ...x }) => (x.deleted ? [x.deleted] : Object.keys(x)));

/** Runs it once and says how it ended. */
async function repeat(world, id) {
  const { bar, demo, isaac, net, out, pause, question, task, until } = world;
  await front(world);
  const from = demo.seen.length;
  const asked = net.calls.length;
  const at = Date.now();
  const { taskId } = await isaac.recordings.run(id);
  const questions = [];
  await until(
    "the end of the repeat",
    async () => {
      if (question.isThere()) {
        await pause(700);
        questions.push(await question.text());
        await question.click("#yes");
        await question.closes();
      }
      return (
        task().id === taskId &&
        !["queued", "running", "waiting"].includes(task().state)
      );
    },
    25_000,
  );
  await pause(300);
  const got = {
    state: task().state,
    ms: Date.now() - at,
    asked: net.calls.length - asked,
    questions,
    reached: reached(demo, from),
    steps: task().steps.map((s) => s.status),
  };
  // What it was about, if it didn't end by itself.
  if (got.state !== "done")
    out(
      `      ${JSON.stringify([task().error, task().note, task().steps, isaac.tasks.trail(taskId)?.replay, await bar.text()]).slice(0, 2500)}`,
    );
  await isaac.tasks.stop("button");
  return got;
}

// Five made-up jobs. ready: how the windows are before it. gives: what must reach
// them. other: a command that makes something else out of them. ends: where
// nothing in the window shows that it worked, Isaac says so and waits.
const jobs = {
  "a button twice": {
    does: async ({ click }) => {
      await click("Count up");
      await click("Count up");
    },
    gives: ["counter", "counter"],
    other: "rename",
    back: "name again",
  },
  "a form": {
    ready: "form",
    does: async ({ click, write }) => {
      await write("City", "pune");
      await click("Save");
    },
    gives: ["saved"],
    other: "form renamed",
    back: "form",
  },
  "the menu bar": {
    does: async ({ menu }) => {
      await menu("Count", "Up Once…");
      await menu("Count", "More", "Up Deep");
    },
    gives: ["counter", "counter"],
    other: "other title",
    back: "first title",
  },
  "a tab and a button": {
    does: async ({ click }) => {
      await click("Second tab", "tab");
      await click("Count up");
    },
    gives: ["counter"],
    other: "question",
    back: "no question",
  },
  "the right row": {
    does: ({ click }) => click("Delete", "button", "Key B"),
    gives: ["Key B"],
    ends: "paused",
    other: "twin",
    back: "no twin",
  },
};
const total = { good: 0, of: 0, wrong: 0, others: 0 };

const walks = {
  "REC-1 the red sign: also above full screen, and nothing is watched without it":
    slow(async (world) => {
      const { demo, hand, isaac, mac, out, pause, sign, until } = world;
      const { recordings } = isaac;
      let last;
      const isAbove = () => {
        const all = hand("window", process.pid).toString().trim().split("\n");
        const { x, y } = sign.find().getBounds();
        last = `${x} ${y} in ${JSON.stringify(all)}`;
        return all.some((l) => l.startsWith(`${x} ${y} `));
      };
      const { click, find } = person(world);
      const full = async () => (await mac.read(demo.pid)).window.w >= 1700;
      await front(world);
      await recordings.start("general");
      await sign.opens();
      // macOS lists a new window a moment after it was shown.
      await until("the sign on the screen", isAbove, 3000).catch((error) => {
        throw Error(`${error.message} ${last}`);
      });
      const from = Date.now();
      const told = [];
      for (const event of ["closed", "hide", "show", "minimize", "restore"])
        sign.find().on(event, () => told.push(`${event} ${Date.now() - from}`));
      const green = await find("Full screen", "button");
      hand(
        "--hand",
        Math.round(green.x + green.w / 2),
        Math.round(green.y + green.h / 2),
      );
      let [there, looks] = [0, 0];
      const end = Date.now() + 2500; // macOS moves the desktops
      while (Date.now() < end) {
        looks++;
        if (isAbove()) there++;
        await pause(50);
      }
      assert.ok(await full(), "full screen");
      out(`      on the screen in ${there} of ${looks} looks meanwhile`);
      out(`      the sign: ${told.join(", ") || "nothing happened to it"}`);
      const isAboveFull = isAbove();
      await click("Count up");
      await pause(1500); // what came of the last step is awaited first
      // It goes away by itself, as if it had crashed.
      sign.find().destroy();
      await until("the end", () => !recordings.state().isOn);
      const { draft } = recordings.state();
      await click("Count up");
      await click("Count up");
      const after = recordings.state().draft;
      demo.do("small");
      await until("the small window", async () => !(await full()));
      await pause(900);
      out(`      kept ${JSON.stringify(short(draft))}`);
      assert.ok(isAboveFull, "the sign is above a full-screen app");
      assert.equal(
        draft.steps.filter((s) => s.target?.name === "Count up").length,
        1,
      );
      assert.deepEqual(after, draft);
      await recordings.drop();
    }),

  "REC-3 a password, a code and a key are nowhere": slow(async (world) => {
    const { demo, folder, isaac, log, net, out } = world;
    const secrets = {
      password: "kestrel-lantern-77",
      code: "482913",
      key: ["sk", "ant", "madeup0123456789abcdefghijklmnop"].join("-"),
    };
    demo.do("login");
    const draft = await record(world, async ({ click, write, menu }) => {
      await menu("Count", "Up Once…");
      await write("Username", "mia.example");
      await write("Password", secrets.password, "password box");
      await write("Your code", secrets.code);
      await click("Sign in");
      await click("Count up");
      await write("Notes", secrets.key);
      await menu("Count", "Up Once…");
    });
    out(`      kept ${JSON.stringify(short(draft))}`);
    assert.equal(draft.steps.filter((s) => s.action === "sign_in").length, 1);
    assert.ok(demo.seen.some((x) => x.signedIn === secrets.password.length));
    const places = { draft: JSON.stringify(isaac.recordings.state()) };
    const from = net.calls.length;
    // The AI words it, and gets the steps for that.
    await isaac.recordings.suggest().catch(() => {});
    places.request = net.calls
      .slice(from)
      .map((c) => c.all)
      .join("\n");
    assert.ok(places.request.length > 100, "the AI was asked");
    await save(world, draft, "Made-up login");
    places.log = log.join("\n");
    places.earlier = net.calls.map((c) => c.all).join("\n");
    const files = fs
      .readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile());
    for (const f of files) {
      const text = fs.readFileSync(path.join(f.parentPath, f.name), "latin1");
      // The pretend key store only turns the text around, and it is kept as base64.
      const sealed = /"sealed":"([^"]+)"/.exec(text)?.[1] ?? "";
      const opened = Buffer.from(sealed, "base64").toString();
      places[path.join(f.parentPath, f.name)] = [text, opened]
        .flatMap((t) => [t, [...t].reverse().join("")])
        .join("\n");
    }
    assert.ok(Object.values(places).some((t) => t.includes("Made-up login")));
    const found = Object.entries(places).flatMap(([place, text]) =>
      Object.entries(secrets)
        .filter(([, secret]) => text.includes(secret))
        .map(([kind]) => `${kind} in ${place}`),
    );
    out(
      `      searched ${files.length} files, the log, the draft and ${net.calls.length} requests`,
    );
    demo.do("no form");
    assert.deepEqual(found, []);
  }),

  "REC-3 a login in the middle of a job": slow(async (world) => {
    const { demo, isaac, out, pause, task, until } = world;
    demo.do("login");
    const draft = await record(world, async ({ click, write }) => {
      await click("Count up");
      await write("Username", "mia.example");
      await write("Password", "kestrel-lantern-77", "password box");
      await click("Sign in");
      await click("Count up");
    });
    out(`      kept ${JSON.stringify(short(draft))}`);
    const id = await save(world, draft, "Login in the middle");
    demo.do("login");
    const got = await repeat(world, id);
    out(`      repeated ${JSON.stringify(got)}`);
    assert.deepEqual(got.reached, ["counter"], "it stops before the login");
    assert.equal(got.state, "paused");
    demo.do("no form");
  }),

  ...Object.fromEntries(
    Object.entries(jobs).map(([name, job]) => [
      `REC-10 ${name}`,
      slow(async (world) => {
        const { demo, mac, out, pause } = world;
        plays(world, unsure);
        if (job.ready) demo.do(job.ready);
        await pause(300);
        const [w] = await mac.windows.list(demo.pid);
        const home = { x: w.x, y: w.y, w: w.w, h: w.h };
        const put = async (to) => {
          await mac.windows.arrange({ app: demo.pid, to });
          await pause(400);
        };
        // The counter begins at 0 each time, or “Counter 1” would never come again.
        demo.do("zero");
        const draft = await record(world, job.does);
        out(`      kept ${JSON.stringify(short(draft))}`);
        const id = await save(world, draft, name);
        const wrong = [];
        const check = (got, isSame) => {
          // Only the right things, in the right order, and never one too many.
          const isRight = got.reached.every((x, i) => x === job.gives[i]);
          if (!isRight || got.reached.length > job.gives.length) total.wrong++;
          if (isSame) total.of++;
          else total.others++;
          const isAll = got.reached.length === job.gives.length;
          const { ends = "done" } = job;
          if (isSame && isAll && got.state === ends && !got.asked) total.good++;
          else if (isSame) wrong.push(JSON.stringify(got));
          if (!isRight) wrong.push("a wrong press: " + JSON.stringify(got));
        };
        try {
          for (const to of [
            { ...home, x: home.x + 260, y: home.y - 150 },
            { x: home.x + 90, y: home.y - 60, w: home.w + 180, h: home.h + 70 },
          ]) {
            if (job.ready) demo.do(job.ready);
            demo.do("zero");
            await put(to);
            const got = await repeat(world, id);
            out(`      moved ${JSON.stringify(got)}`);
            check(got, true);
          }
          await put(home);
          if (job.ready) demo.do(job.ready);
          demo.do("zero");
          demo.do(job.other);
          await pause(500);
          const got = await repeat(world, id);
          out(`      ${job.other} ${JSON.stringify(got)}`);
          check(got, false);
        } finally {
          demo.do(job.back);
          demo.do("no form");
          await put(home);
        }
        out(
          `      so far ${total.good} of ${total.of} repeats, ${total.others} changed, ${total.wrong} wrong presses`,
        );
        assert.deepEqual(wrong, []);
      }),
    ]),
  ),
};

module.exports = { walks };
