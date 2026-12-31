// “wait”: models give the seconds by guess, so it ends once what they wait for is there.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./gate-setup");

const button = (name) => ({ ref: name, role: "button", name });
async function waits(seconds, { after, end } = {}) {
  const s = setup({ controls: [button("Loading")] });
  const began = Date.now();
  const timer = after && setTimeout(() => after(s), 400);
  const { status } = await s.perform({ action: "wait", input: { seconds } });
  clearTimeout(timer);
  const ms = Date.now() - began;
  assert.equal(status, end ?? "done");
  return ms;
}

test("SPD a wait ends as soon as something new stands still", async () => {
  const shows = (s) => s.mac.change({ controls: [button("Inbox")] });
  for (const seconds of [5, 30]) {
    const ms = await waits(seconds, { after: shows });
    assert.ok(ms > 400 && ms < 2000, `${seconds} s: ${ms} ms`);
  }
});

test("SPD a wait ends soon if nothing moves, and none lasts longer than asked", async () => {
  const [still, brief, long] = await Promise.all(
    [5, 0.3, 30].map((s) => waits(s)),
  );
  assert.ok(long >= 4900 && long < 6500, `${long} ms`);
  assert.ok(still >= 1400 && still < 2300, `${still} ms`);
  assert.ok(brief >= 250 && brief < 900, `${brief} ms`);
});

test("SPD a page that never stands still doesn’t hold it up", async () => {
  let clock;
  const ticks = (s) => {
    let n = 0;
    clock = setInterval(
      () => s.mac.change({ controls: [button(`00:0${n++}`)] }),
      100,
    );
  };
  const ms = await waits(30, { after: ticks });
  clearInterval(clock);
  assert.ok(ms < 4500, `${ms} ms`);
});
