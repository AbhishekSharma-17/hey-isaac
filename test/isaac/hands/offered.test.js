// The list that a browser shows below a box, such as its saved logins. Nobody can read
// it, and what lies below it isn't what a click there means.
const test = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./gate-setup");

const chrome = { pid: 300, name: "Chrome", bundle: "com.google.Chrome" };
const at = (ref, role, name, y) => ({
  ...{ ref, role, name, state: {} },
  ...{ x: 200, y, w: 400, h: 40 },
});
const password = at("p", "password box", "Password", 200);
const below = at("s", "button", "Delete my account", 300);
const list = { x: 220, y: 190, w: 286, h: 160, layer: 102, pid: 300 };
const press = { action: "click", x: 150, y: 160 }; // 300, 320 on the screen
const page = { url: "https://www.amazon.co.uk/login" };
const with_ = (more) =>
  setup({
    app: chrome,
    page,
    controls: [password, below],
    over: [list],
    ...more,
  });

test("PWD-5 choosing a saved login in the browser’s list is asked with the site", async () => {
  for (const answer of ["yes", "no"]) {
    const s = with_({ answer, settings: { asks: "never" } });
    const { status } = await s.perform(press);
    // The page here stays as it is, so nobody knows if it was filled in.
    assert.equal(status, answer === "yes" ? "unsure" : "refused");
    const [{ kind, sayWord, content }] = s.asked;
    assert.deepEqual(
      [s.asked.length, kind, sayWord],
      [1, "password", "amazon"],
    );
    assert.match(content, /list of saved logins/);
    assert.equal(s.did().includes("pointer"), answer === "yes");
  }
});

test("without a password box it is only a suggestion, and what lies below never counts", async () => {
  const s = with_({ controls: [below], settings: { asks: "all" } });
  assert.equal((await s.perform(press)).status, "done");
  assert.deepEqual(s.asked, []);
  // The same place without the list is the button.
  const bare = with_({ over: [], answer: "no", settings: { asks: "never" } });
  await bare.perform(press);
  assert.equal(bare.asked[0].kind, "delete");
});
