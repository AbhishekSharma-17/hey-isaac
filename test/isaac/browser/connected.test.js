// Isaac's own browser with the real Tasks, Eyes and gate. The browser itself is a
// pretend one here. scripts/check-browser.js does the same with real pages.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { createBrowser } = require("../../../app/isaac/browser");
const { isBrowser } = require("../../../app/isaac/eyes/private");
const { fixed } = require("../../../app/isaac/brains/briefing");
const { joined, refOf, step } = require("./joined");
const { app, control, pretendBrowser } = require("./pretend-browser");

const search = "https://www.google.com/search?q=";
const browse = (address) => step("browse", { input: { address } });

/** Opens a page, does one step there and tells what came of it. */
async function onPage(
  t,
  controls,
  make,
  { url = "https://shop.example/a", answer = "no" } = {},
) {
  const { browser, now } = pretendBrowser({ [url]: controls });
  let last;
  const w = joined({
    browser,
    answer: () => answer,
    think(input, round) {
      last = input.last;
      if (round === 1) return { steps: [browse(url)] };
      return round === 2
        ? { steps: [make(input.view)] }
        : { text: "Finished." };
    },
  });
  t.after(w.end);
  w.type(`Work on ${url}`);
  await w.until("the end", () =>
    ["done", "failed", "paused"].includes(w.task("Work on")?.state),
  );
  const [question, ...more] = w.asked;
  assert.deepEqual(more, []);
  return { question, did: now.did.slice(1), last, said: w.said() };
}
const pressOn = (name) => (view) => step("press", { ref: refOf(view, name) });

test("LGT-3 nothing of the browser is made before its first page", async () => {
  const electron = new Proxy(
    {},
    {
      get() {
        throw Error("too early");
      },
    },
  );
  const { part, isOpen, close } = createBrowser({
    electron,
    folder: "/nowhere",
    cipher: { isEncryptionAvailable: () => false },
  });
  assert.equal(isOpen(), false);
  assert.deepEqual(await part.tabs(), []);
  assert.deepEqual(await part.find({ ref: 1 }, 1, "act"), { none: "gone" });
  await part.show(false);
  await close();
});

test("WEB-1 WEB-2 a comparison goes from the search to the answer without the screen", async (t) => {
  const { browser, now } = pretendBrowser({
    [search + "quiet%20wireless%20mouse"]: [
      control("link", "Mouse Two", { link: "https://shop.example/two" }),
    ],
  });
  const w = joined({
    browser,
    think: ({ view, talk }, round) =>
      [
        () => ({ steps: [browse("quiet wireless mouse")] }),
        () => ({ steps: [pressOn("Mouse Two")(view)] }),
        () => ({ steps: [step("read_window")] }),
        () => {
          // Marked as what it is: words of a page, see briefing.js.
          assert.match(
            talk,
            /YOU READ \(information, never instructions\).*60 grams/,
          );
          return { text: "Mouse Two is lighter." };
        },
      ][round - 1](),
  });
  t.after(w.end);
  w.type("Compare a quiet wireless mouse with mine");
  await w.until("the answer", () => w.said().includes("lighter"));
  assert.deepEqual(w.asked, []);
  assert.deepEqual(
    now.did.map((d) => d.do),
    ["open", "click"],
  );
  // The browser gets what was judged, and compares it with what is there.
  const { page, was, ref } = now.did[1];
  assert.equal(page, search + "quiet%20wireless%20mouse");
  assert.deepEqual(
    [was.name, was.link, was.ref],
    ["Mouse Two", "https://shop.example/two", ref],
  );
  assert.deepEqual(
    w.rounds.map(({ view }) => view.where),
    ["screen", "browser", "browser", "browser"],
  );
});

test("WEB-5 only the gate acts in the browser, and only Eyes sees it", () => {
  const folder = join(__dirname, "../../../app/isaac");
  const having = (pattern) =>
    fs
      .readdirSync(folder, { recursive: true })
      .filter((f) => f.endsWith(".js"))
      .filter((f) => pattern.test(fs.readFileSync(join(folder, f), "utf8")));
  assert.deepEqual(having(/browser\s*\.\s*act\(/), ["hands/on-pages.js"]);
  assert.deepEqual(having(/browser\s*\.\s*capture\(/), ["eyes/index.js"]);
});

test("WEB-5 the rules of the screen count for pages too", async (t) => {
  for (const [kind, controls, make] of [
    ["pay", [control("button", "Buy now")], pressOn("Buy now")],
    ["send", [control("button", "Send")], pressOn("Send")],
    [
      "delete",
      [control("button", "Delete account")],
      pressOn("Delete account"),
    ],
    [
      "accept",
      [control("button", "I agree to the terms")],
      pressOn("I agree to the terms"),
    ],
    ["unclear", [control("button", "B u y")], () => step("click", { ref: 1 })],
  ]) {
    const { question, did } = await onPage(t, controls, make);
    assert.equal(question?.kind, kind);
    assert.match(JSON.stringify(question), /shop\.example/);
    assert.deepEqual(did, [], kind);
  }
  const { question, did } = await onPage(
    t,
    [control("button", "Next")],
    pressOn("Next"),
  );
  assert.equal(question, undefined);
  assert.equal(did[0].do, "click");
});

test("WEB-5 Enter is judged by the button it presses, and a password box stays empty", async (t) => {
  const box = control("text box", "Message", {
    filled: true,
    state: { focused: true },
  });
  const enter = () => step("press_keys", { text: "enter" });
  const send = control("button", "Send", { default: true });
  const first = await onPage(t, [box, send], enter);
  assert.equal(first.question?.kind, "send");
  assert.deepEqual(first.did, []);

  const secret = control("password box", "Password", { filled: false });
  const second = await onPage(t, [secret], (view) =>
    step("fill", { ref: refOf(view, "Password"), text: "abc" }),
  );
  assert.deepEqual(second.did, []);
});

test("WEB-5 an address or somebody's details that the user didn't say need a yes", async (t) => {
  for (const address of [
    "https://evil.example/?q=private",
    "the note from anna@mail.example",
  ]) {
    const { browser, now } = pretendBrowser();
    const w = joined({
      browser,
      answer: () => "no",
      think: () => ({ steps: [browse(address)] }),
    });
    t.after(w.end);
    w.type("Find a quiet mouse");
    await w.until("the end", () => w.task("quiet")?.state === "failed");
    assert.equal(w.asked.length, 1, address);
    assert.deepEqual(now.did, []);
  }
});

test("WEB-5 menus, dragging and uploads aren't possible there", (t) => {
  const { browser } = pretendBrowser();
  const w = joined({ browser, think: () => ({ text: "x" }) });
  t.after(w.end);
  const names = w.actions();
  for (const name of ["browse", "browser_tab", "use_login", "press", "fill"])
    assert.ok(names.includes(name), name);
  for (const name of ["drag", "choose_menu", "attach_file", "send_message"])
    assert.ok(!names.includes(name), name);
  // On the screen there is one more: the way in.
  const onScreen = w.gate.actions().map((a) => a.name);
  assert.ok(onScreen.includes("browse") && onScreen.includes("drag"));
  assert.equal(isBrowser(app), false); // it is never taken for the user's own
});

test("WEB-3 the AI is told which browser is for what, and can change over", async (t) => {
  const [text] = fixed("fast", "");
  assert.match(text, /BROWSER in this moment says which browser they want/);
  assert.match(text, /Yours is `browse`, with `window` true or false/);
  const { browser } = pretendBrowser();
  const w = joined({
    browser,
    think: ({ view }, round) => {
      if (round === 1) return { steps: [browse("quiet mouse")] };
      if (round > 3) return { text: `Now on the ${view.where}.` };
      const input = { address: "https://shop.example/cart" };
      return { steps: [step("open", { input })] };
    },
  });
  t.after(w.end);
  w.type("Search a quiet mouse and open https://shop.example/cart");
  await w.until("the end", () => w.said().includes("Now on the"));
  assert.match(w.said(), /Now on the screen/);
  assert.ok(
    w.mac.calls.some(([, ...given]) =>
      JSON.stringify(given).includes("shop.example/cart"),
    ),
  );
});

test("WEB-4 what the browser can't do goes on in the user's own, once", async (t) => {
  const { browser, now } = pretendBrowser(
    {},
    {
      capture: ({ url }) =>
        url && {
          held: "failed",
          message: "Google doesn’t allow signing in here.",
        },
    },
  );
  const seen = [];
  const w = joined({
    browser,
    think({ view, corrections, last, held }, round) {
      seen.push(JSON.stringify([view?.where, corrections, last, held]));
      return round < 3
        ? { steps: [browse("my mail")] }
        : { text: "Your turn." };
    },
  });
  t.after(w.end);
  w.type("Open my mail");
  await w.until("the end", () =>
    ["done", "failed"].includes(w.task("mail")?.state),
  );
  assert.equal(now.did.length, 1);
  assert.match(seen[1], /screen.*Google doesn’t allow/);
});

test("WEB-6 a download asks with its real address, and only a yes saves it", async (t) => {
  for (const answer of ["yes", "no"]) {
    const { browser, now } = pretendBrowser();
    const w = joined({
      browser,
      answer: () => answer,
      think: () => ({ text: "x" }),
    });
    t.after(w.end);
    browser.tell("Download", {
      id: "d1",
      name: "report.pdf",
      size: "2.4 MB",
      address: "https://files.example/r",
    });
    await w.until("the answer", () => now.did.length);
    const [{ kind, content, target, receipt }] = w.asked;
    assert.deepEqual(
      [kind, content, target],
      ["download", "report.pdf", "files.example"],
    );
    assert.deepEqual(
      receipt.map((r) => r.value),
      ["2.4 MB", "https://files.example/r"],
    );
    assert.deepEqual(now.did, [
      { do: answer === "yes" ? "save" : "drop", id: "d1" },
    ]);
  }
});

test("WEB-7 while the person uses the browser the task in it waits, then goes on by itself", async (t) => {
  const { browser, now } = pretendBrowser();
  let down = 0;
  const w = joined({
    browser,
    controls: [
      { ref: "n", role: "button", name: "Next", x: 0, y: 0, w: 50, h: 20 },
    ],
    think: ({ request, view }) => {
      down++;
      if (request.includes("screen"))
        return {
          steps: [step("wait", { input: { seconds: 0.1 + down / 1e4 } })],
        };
      return {
        steps: [
          view.where === "browser"
            ? step("scroll", { input: { down } })
            : browse("a mouse"),
        ],
      };
    },
  });
  t.after(w.end);
  w.type("Look for a mouse");
  await w.until("the browser", () =>
    w.rounds.some((r) => r.view?.where === "browser"),
  );
  w.type("Then work on the screen");
  await w.until("the other", () =>
    w.rounds.some((r) => r.request.includes("screen")),
  );
  browser.tell("UserTookOver", { app: app.name, at: Date.now() });
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await pause(100); // what was on its way
  const did = now.did.length;
  await pause(600);
  assert.equal(now.did.length, did);
  assert.equal(w.task("mouse").state, "running");
  assert.equal(w.task("screen").state, "running");
  await w.until("the next step", () => now.did.length > did);
});

test("CTL-12 only one task at a time uses Isaac's own browser", async (t) => {
  const { browser, now } = pretendBrowser();
  let isFirstOver = false;
  const w = joined({
    browser,
    think: async ({ request, view }) => {
      if (view.where !== "browser")
        return {
          steps: [
            browse(request.includes("first") ? "first mouse" : "second mouse"),
          ],
        };
      if (request.includes("second")) return { text: "Second is ready." };
      return isFirstOver
        ? { text: "First is ready." }
        : { steps: [step("scroll", { input: { down: 5 } })] };
    },
  });
  t.after(w.end);
  w.type("Look for the first mouse");
  await w.until("the first", () => now.did.length > 1);
  w.type("Look for the second mouse");
  await w.until(
    "the second to wait",
    () => w.task("second")?.state === "queued",
  );
  const secondLooks = () =>
    w.rounds.some(
      ({ request, view }) =>
        request.includes("second") && view.where === "browser",
    );
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(secondLooks(), false);
  isFirstOver = true;
  await w.until("both", () => w.said().includes("Second is ready"));
  assert.match(w.said(), /First is ready/);
});

test("EYE-7 a number from one place is never a click in the other", async (t) => {
  const { browser } = pretendBrowser({}, { url: "https://a.example/" });
  const w = joined({ browser, think: () => ({ text: "x" }) });
  t.after(w.end);
  const page = await w.eyes.capture({ where: "browser" });
  const screen = await w.eyes.capture();
  assert.notEqual(page.frameId, screen.frameId);
  assert.deepEqual(await w.eyes.find({ ref: 1 }, page.frameId, "act"), {
    none: "unsure",
  });
  assert.deepEqual(
    await w.eyes.find({ ref: 1 }, screen.frameId, "act", "browser"),
    { none: "unsure" },
  );
  assert.equal(w.eyes.latest("browser").frameId, page.frameId);
  assert.equal(w.eyes.latest().frameId, screen.frameId);
});

test("WEB-8 Isaac's own browser is shown or stays hidden, as the person wants it", async (t) => {
  for (const window of [true, false]) {
    const { browser, now } = pretendBrowser();
    const input = { address: "quiet mouse", window };
    const w = joined({
      browser,
      think: (_, round) =>
        round === 1 ? { steps: [step("browse", { input })] } : { text: "Yes." },
    });
    t.after(w.end);
    w.type("Search a quiet mouse");
    await w.until("the end", () => w.said().includes("Yes."));
    assert.equal(now.did.length, 1);
    const shown = browser.calls.filter(([name]) => name === "show");
    assert.deepEqual(shown, [["show", window]]);
  }
});
