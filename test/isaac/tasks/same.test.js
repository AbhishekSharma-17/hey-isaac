// What counts as the same step (CTL-16): the same words, also when the window
// changes its title, and not only nearly the same words.
const test = require("node:test");
const assert = require("node:assert/strict");
const { describe } = require("../../../app/isaac/tasks/steps");
const {
  world,
  button,
  press,
  send,
  planned,
  later,
  until,
} = require("./setup");

const never = () => new Promise(() => {});
const paused = async (w, request) => {
  await until(() => w.state(request) === "paused");
  await later(2); // nobody answers in the same moment
};
/** The window's title is what `title` says at that moment. */
const titled = (w, title) => {
  const { capture } = w.eyes;
  w.eyes.capture = async (...args) => ({
    ...(await capture(...args)),
    window: title(),
  });
  return w;
};

test("CTL-16 photo (1) and photo (2) are two things", async () => {
  const remove = (n) => ({
    action: "delete_file",
    input: { path: `photo (${n}).jpg` },
    effect: "delete",
  });
  for (const isPlanned of [false, true]) {
    let n = 0;
    const w = world({
      asks: () => false,
      think: (role, { step }) => {
        if (isPlanned && step) return { steps: [remove(step.goal.slice(5))] };
        if (isPlanned) return { plan: [planned("1"), planned("2")] };
        return n++ ? { text: "Done" } : { steps: [remove(1), remove(2)] };
      },
    });
    w.type("Tidy up");
    await until(() => w.state("Tidy up") === "done");
    assert.equal(w.did.length, 2);
  }
});

test("CTL-16 “do it again” to 100 doesn’t pay 900", async () => {
  const pay = (amount) => press(`Pay [${amount}]`, { effect: "pay" });
  const w = world({
    asks: () => false,
    controls: [button(1, "Pay [100]"), button(2, "Pay [900]")],
    think: (role, { corrections: { length }, done }) =>
      done.length && !length
        ? never()
        : { steps: [pay(length === 2 ? 900 : 100)] },
  });
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  await w.type("do it again");
  await until(() => /900/.test(w.states.at(-1).text));
  await paused(w, "Go");
  assert.equal(w.did.length, 1);
});

test("CTL-16 paying again asks also when the window has a new title", async () => {
  const w = titled(
    world({
      asks: () => false,
      controls: [button(1, "Buy")],
      think: () => ({ steps: [press("Buy", { effect: "pay" })] }),
    }),
    () => (w.did.length ? "Checkout – processing" : "Checkout"),
  );
  w.type("Go");
  await paused(w, "Go");
  assert.equal(w.did.length, 1);
});

test("CTL-16 a check that says no doesn’t send again from another window", async () => {
  const goal = { goal: "Message Bo", expect: "It is in the chat" };
  const w = titled(
    world({
      asks: () => false,
      checks: () => false,
      think: (role, { step }) =>
        step ? { steps: [send("Hi")] } : { plan: [planned("1", [], goal)] },
    }),
    () => (w.did.length ? "Inbox" : "New message"),
  );
  w.type("Go");
  await paused(w, "Go");
  assert.equal(w.did.length, 1);
});

test("CTL-16 “do it again” works in a window with a clock in its title", async () => {
  let seconds = 10;
  const w = titled(
    world({
      asks: () => false,
      think: (role, { corrections, done }) =>
        done.length < 2 && (corrections.length || !done.length)
          ? { steps: [send("Hi")] }
          : never(),
    }),
    () => `Call with Bo 12:${seconds++}`,
  );
  w.type("Go");
  await until(() => w.did.length);
  await w.tasks.resume("be quick");
  await paused(w, "Go");
  await w.type("do it again");
  await until(() => w.did.length === 2);
});

test("CTL-16 the same text for two steps of one plan: Isaac asks first", async () => {
  const w = world({
    asks: () => false,
    controls: [button(1, "Next")],
    think: (role, { step }) => {
      if (!step) return { plan: [planned("1"), planned("2")] };
      const isSecond = step.goal === "Goal 2";
      return { steps: [...(isSecond ? [press("Next")] : []), send("Hi Bo")] };
    },
  });
  w.type("Go");
  await paused(w, "Go");
  assert.deepEqual(w.whats(), ["Hi Bo", "Next"]);
});

for (const isExact of [true, false])
  test(`CTL-16 ${isExact ? "“do it again”" : "“please send it again”"} doesn’t reopen the other finished steps`, async () => {
    const w = world({
      asks: () => false,
      controls: [button(1, "Delete")],
      think: (role, { step, replan, checklist, corrections }) => {
        const goal = corrections.length === 1 ? "Write to Bo" : "Message Bo";
        if (replan || !checklist.length)
          return {
            plan: [
              planned("1", [], { goal: "Delete the newest" }),
              planned("2", ["1"], { goal }),
              planned("3", ["2"], { goal: "Wait" }),
            ],
          };
        if (step.goal === "Wait") return never();
        return step.goal === "Delete the newest"
          ? { steps: [press("Delete", { effect: "delete" })] }
          : { steps: [send("Hi")] };
      },
    });
    w.type("Go");
    await until(() => w.did.length === 2);
    await w.tasks.resume("be quick");
    await paused(w, "Go");
    if (!isExact) {
      await w.tasks.resume("Please send it again, it never arrived");
      await paused(w, "Go"); // not clear enough, so it asks once more
      assert.equal(w.did.length, 2);
    }
    await w.type("do it again");
    await until(() => w.task("Go").steps.at(-1).status === "doing");
    assert.deepEqual(w.whats(), ["Delete", "Hi", "Hi"]);
  });

test("PWD-5 the step for a login names the site, and never what the model wrote", () => {
  const step = {
    action: "use_login",
    effect: "none",
    input: { hint: "Amazon" },
  };
  const view = (page) => ({ window: "Sign in", app: {}, controls: [], page });
  const label = (page) => describe(step, page && view(page)).label;
  assert.equal(
    label("https://www.amazon.in/ap/signin?x=1"),
    "Fill in a login for amazon.in",
  );
  assert.equal(label(), "Fill in a login");
  assert.equal(label("about:blank"), "Fill in a login");
});
