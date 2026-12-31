const test = require("node:test");
const assert = require("node:assert/strict");
const { steady } = require("../../../app/isaac/show/steady");

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function setup(platform) {
  const did = [];
  let isVisible = true;
  const win = {
    isDestroyed: () => false,
    isVisible: () => isVisible,
    hide: () => ((isVisible = false), did.push("hide")),
  };
  const show = (how) => () => ((isVisible = true), did.push(how));
  return { did, show, ...steady(win, platform) };
}

test("CTL-1 PLT-2 a window that was hidden just now comes back a moment later, or X11 loses it", async () => {
  const one = setup("linux");
  one.vanish();
  const back = one.appear(one.show("show"));
  assert.deepEqual(one.did, ["hide"]);
  assert.equal(one.isShown(), true, "it is on its way");
  await back;
  assert.deepEqual(one.did, ["hide", "show"]);
  await later(10);
  void one.appear(one.show("at once"));
  assert.equal(one.did.at(-1), "at once");
});

test("PLT-2 the last wish counts while a window waits", async () => {
  const one = setup("linux");
  one.vanish();
  void one.appear(one.show("show"));
  void one.appear(one.show("with the keyboard"));
  await later(130);
  assert.deepEqual(one.did, ["hide", "with the keyboard"]);
  one.vanish();
  void one.appear(one.show("show"));
  one.vanish();
  assert.equal(one.isShown(), false);
  await later(130);
  assert.equal(one.did.at(-1), "hide");
});

test("no other system waits", () => {
  for (const platform of ["darwin", "win32"]) {
    const one = setup(platform);
    one.vanish();
    void one.appear(one.show("show"));
    assert.deepEqual(one.did, ["hide", "show"]);
  }
});
