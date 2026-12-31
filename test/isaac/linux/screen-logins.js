// Filling in a login with real windows. The library is the pretend one of
// pretend/logins.js, but its hands are real: it finds the boxes in a real browser and
// types with a real keyboard. What arrived is asked from the web page.
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { createServer } = require("node:http");
const { promisify } = require("node:util");
const { signIn } = require("../../../app/isaac/sign-in");
const { act } = require("../app/walks");
const { searched } = require("../app/walks-logins");
const {
  amazon,
  holds,
  library,
  secondAmazon,
  secrets,
} = require("../pretend/logins");
const { browser } = require("./screen-people");
const run = promisify(execFile);

const PORT = 8003;
// There is no https here, so the library takes these addresses for others.
const sites = {
  "127.0.0.1": "https://www.amazon.in",
  "127.0.0.2": "https://evil.example",
};
const real = (url) => {
  const { hostname, pathname } = new URL(url);
  return (sites[hostname] ?? "https://unknown.example") + pathname;
};

// ---- The pages, and what arrived there

const site = { goTo: null, boxes: {}, sent: [] };
const form = (boxes, next) => `<!doctype html><title>Sign in</title>
<body style="font:16px sans-serif;margin:360px 0 0 420px"><h1>Sign in</h1>
<form autocomplete=off>${boxes
  .map(
    ([name, type]) =>
      `<p><label>${name} <input aria-label="${name}" type=${type} autocomplete=off></label></p>`,
  )
  .join("")}<p><button>Sign in</button></p></form>
<script>
const tell = (what) => fetch("/told", { method: "POST", body: JSON.stringify(what) });
const values = () => Object.fromEntries([...document.querySelectorAll("input")].map((i) => [i.ariaLabel, i.value]));
for (const i of document.querySelectorAll("input")) i.oninput = () => tell({ boxes: values() });
document.querySelector("form").onsubmit = async (event) => {
  event.preventDefault();
  await tell({ sent: values() });
  location.href = ${JSON.stringify(next)};
};
setInterval(async () => {
  const to = await (await fetch("/where")).text();
  if (to) location.href = to;
}, 100);
</script>`;
const email = ["Email", "text"];
const password = ["Password", "password"];
const pages = {
  "/one": form([email, password], "/orders"),
  "/name": form([email], "/secret"),
  "/secret": form([password], "/orders"),
  "/orders": `<!doctype html><title>Orders</title><h1>Your orders</h1><button>Track it</button>`,
};
function serve() {
  const server = createServer(async (request, response) => {
    if (request.url === "/where") {
      response.end(site.goTo ?? "");
      site.goTo = null;
      return;
    }
    if (request.url === "/told") {
      let body = "";
      for await (const part of request) body += part;
      const { boxes, sent } = JSON.parse(body);
      if (boxes) site.boxes = boxes;
      if (sent) site.sent.push(sent);
      return response.end();
    }
    response.setHeader("content-type", "text/html");
    response.end(pages[request.url] ?? "");
  });
  return new Promise((done) => server.listen(PORT, "0.0.0.0", done));
}

// ---- The library

/** computer with logins.*. at: the browser's process, and what a test may hook in. */
function withLogins(computer) {
  const at = { pid: null, letters: 0, onLetter: async () => {} };
  // The real library types like Isaac does. These keys must not look like the user's.
  let ownUntil = 0;
  const x = async (...args) => {
    ownUntil = Infinity;
    await run("xdotool", args.map(String));
    ownUntil = Date.now() + 500;
  };
  let turn = 0;
  let inBox = null;
  const read = () => computer.read(at.pid, { max: 300, budgetMs: 2000 });
  const boxOf = ({ controls }, kind) =>
    controls.find((c) =>
      kind === "password"
        ? c.role === "password box"
        : c.role === "text box" && c.name === "Email",
    );
  async function click(kind) {
    const box = boxOf(await read(), kind);
    if (!box) throw Error("no box");
    await x(
      "mousemove",
      Math.round(box.x + box.w / 2),
      Math.round(box.y + box.h / 2),
    );
    await x("click", 1);
    inBox = kind;
  }
  const hands = {
    async page() {
      inBox = null;
      const page = await computer.page.address(at.pid);
      const seen = await read();
      const [user, secret] = ["username", "password"].map((k) =>
        boxOf(seen, k),
      );
      return {
        app: at.pid,
        key: page.url,
        url: real(page.url),
        boxes: {
          ...(user && { username: (await computer.readText(user.ref)).text }),
          ...(secret && { password: secret.filled ? "something" : "" }),
        },
      };
    },
    async write(kind, letter) {
      if (inBox !== kind) await click(kind);
      await x("type", "--", letter);
      if (kind === "password") await at.onLetter(++at.letters);
    },
    async empty(kind) {
      await click(kind);
      await x("key", "ctrl+a", "BackSpace");
    },
    enter: () => x("key", "Return"),
    // Nothing here reads pictures. What a picture shows stands in the page as well.
    async shows(secret, { texts }) {
      const { controls } = await read();
      const inBoxes = await Promise.all(
        controls
          .filter((c) => c.role === "text box")
          .map((c) => computer.readText(c.ref).then(({ text }) => text ?? "")),
      );
      return [...texts, ...inBoxes].some((text) => holds(text, secret));
    },
  };
  const saved = [amazon];
  const vault = library({ hands, turn: () => turn, saved });
  const logins = Object.fromEntries(
    Object.entries(vault.functions).map(([name, f]) => [name.split(".")[1], f]),
  );
  return {
    saved,
    vaultAt: at,
    vault,
    computer: {
      ...computer,
      logins,
      on: (event, listener) =>
        computer.on(event, (...all) => {
          if (event !== "user" || Date.now() > ownUntil) listener(...all);
        }),
      supports: (name) => name.startsWith("logins.") || computer.supports(name),
      releaseAll: async (...args) => {
        turn++;
        return computer.releaseAll(...args);
      },
    },
  };
}

// ---- What a person does

const printed = [];
let hasServer;
let walk = 0;
/** A browser at this page, and an AI that signs in there and then says `end`. */
async function open(world, path, { kind = "chromium" } = {}) {
  const { computer, net, starts, until, vault, vaultAt } = world;
  hasServer ??= await serve().then(() => {
    for (const name of ["log", "warn", "error"]) {
      const usual = console[name];
      console[name] = (...args) => {
        printed.push(args.map(String).join(" "));
        usual(...args);
      };
    }
    return true;
  });
  Object.assign(site, { goTo: null, boxes: {}, sent: [] });
  Object.assign(vaultAt, { letters: 0, onLetter: async () => {} });
  vault.change({ locked: true });
  vault.calls.length = 0;
  const running = await starts(...browser(kind, path, PORT));
  await until("the page", async () => {
    const seen = await computer
      .read(undefined, { max: 300, budgetMs: 2000 })
      .catch(() => null);
    vaultAt.pid = seen?.app.pid;
    return seen?.controls.some((c) => /^(?:Email|Password)$/.test(c.name));
  });
  // Its own words, because the answer of the walk before may still be there.
  world.end = `You are in, number ${++walk}.`;
  let round = 0;
  net.answer = async () =>
    ++round === 1
      ? act({ action: "use_login", input: { hint: "Amazon" } })
      : act({ action: "done", text: world.end });
  return running;
}
async function allows({ clickIn, page, pause }, selector = "#yes") {
  await page("question.html").opens();
  await pause(600); // before that it can't be pressed
  await clickIn("question.html", selector);
  await page("question.html").closes();
}
/** Nothing of a login in what the AI got, in files, tasks and printed words. */
function search({ isaac, net }) {
  searched({ folder: "/tmp/isaac", isaac, net });
  for (const secret of Object.values(secrets))
    assert.ok(!holds(printed.join("\n"), secret));
}
const both = { Email: secrets.username, Password: secrets.password };

const logins = {
  ...Object.fromEntries(
    ["chromium", "firefox"].map((kind) => [
      `PWD-4 PWD-5 PWD-6 one page in ${kind}: a click fills both boxes and signs in once`,
      async (world) => {
        const { ask, bar, isaac, keep, net, page, pause, until } = world;
        if (kind === "chromium") {
          assert.equal(isaac.personal.get("passwords"), false);
          await isaac.personal.set("passwords", true);
        }
        const running = await open(world, "/one", { kind });
        await ask("Show my orders");
        await page("question.html").opens();
        await page("question.html").sees("Amazon, work");
        await page("question.html").sees("https://www.amazon.in");
        await pause(600);
        if (kind === "chromium") await keep("logins-question");
        assert.deepEqual(site.boxes, {}, "nothing is typed before the yes");
        await allows(world);
        await bar.sees(world.end);
        assert.deepEqual(site.sent, [both]);
        assert.equal(world.task().state, "done");
        assert.match(net.calls.at(-1).text, /“Amazon, work” was filled in/);
        search(world);
        running.kill();
        await until(
          "its end",
          () => running.exitCode !== null || running.signalCode,
        );
      },
    ]),
  ),

  async "PWD-4 PWD-5 two pages: one question, and both pages are filled"(
    world,
  ) {
    const { ask, bar, vault } = world;
    const running = await open(world, "/name");
    await ask("Show my orders there");
    await allows(world);
    await bar.sees(world.end);
    assert.deepEqual(site.sent, [
      { Email: secrets.username },
      { Password: secrets.password },
    ]);
    assert.equal(vault.calls.filter(([n]) => n === "logins.fill").length, 2);
    search(world);
    running.kill();
  },

  async "PWD-4 of two logins that fit the user clicks one"(world) {
    const { ask, bar, clickIn, keep, page, pause, saved } = world;
    saved.push(secondAmazon);
    const running = await open(world, "/one");
    await ask("Show the orders of my home account");
    await page("question.html").sees("Fill in one of these logins?");
    await pause(600);
    await keep("logins-pick");
    await clickIn("question.html", "#picks button:nth-child(2)");
    await bar.sees(world.end);
    saved.pop();
    assert.deepEqual(site.sent, [
      { Email: secondAmazon.username, Password: secondAmazon.password },
    ]);
    search(world);
    running.kill();
  },

  async "PWD-1 PWD-4 a wrong site: no question, nothing typed, the user signs in"(
    world,
  ) {
    const { ask, bar, page, task, until, vault } = world;
    const running = await open(world, "/one");
    site.goTo = `http://127.0.0.2:${PORT}/one`;
    await until("the other site", async () =>
      (
        await world.computer.page.address(world.vaultAt.pid).catch(() => null)
      )?.url.includes("127.0.0.2"),
    );
    await ask("Show my orders on this page");
    await until("the pause", () => task().state === "paused");
    await bar.sees(signIn);
    assert.equal(page("question.html").isThere(), false);
    assert.deepEqual([site.boxes, site.sent], [{}, []]);
    assert.ok(!vault.calls.some(([n]) => n === "logins.fill"));
    search(world);
    running.kill();
  },

  async "PWD-4 the page goes to another address between the question and the filling"(
    world,
  ) {
    const { ask, computer, page, task, until, vaultAt } = world;
    const running = await open(world, "/one");
    await ask("Show my orders once more");
    await page("question.html").opens();
    site.goTo = `http://127.0.0.2:${PORT}/one`;
    await until("the other site", async () =>
      (
        await computer.page.address(vaultAt.pid).catch(() => null)
      )?.url.includes("127.0.0.2"),
    );
    await allows(world);
    await until("the end", () => /failed|paused/.test(task().state));
    assert.deepEqual([site.boxes, site.sent], [{}, []]);
    search(world);
    running.kill();
  },

  async "PWD-5 PWD-6 Esc in the middle of the password: the box is empty and nothing is sent"(
    world,
  ) {
    const { ask, task, until, vaultAt, x } = world;
    const running = await open(world, "/one");
    vaultAt.onLetter = async (n) => {
      if (n !== 4) return;
      await x("key", "Escape");
      await until("the pause", () => task().state === "paused");
    };
    await ask("Show my orders, please");
    await allows(world);
    await until("the pause", () => task().state === "paused");
    await until("the empty box", () => site.boxes.Password === "");
    assert.equal(vaultAt.letters, 4);
    assert.deepEqual(site.sent, []);
    search(world);
    running.kill();
  },

  "PWD-5 after 60 seconds the question is gone, and a yes comes too late":
    Object.assign(
      async (world) => {
        const { ask, bar, page, task, until, x } = world;
        const running = await open(world, "/one");
        await ask("Show my orders when you can");
        const question = page("question.html");
        await question.opens();
        const { x: left, y: top } = question.find().getContentBounds();
        const at = await question.js(
          `(() => { const b = document.querySelector("#yes").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`,
        );
        await until(
          "the end of the question",
          () => !question.isThere(),
          70_000,
        );
        await x("mousemove", Math.round(left + at.x), Math.round(top + at.y));
        await x("click", 1);
        await until("the pause", () => task().state === "paused");
        await bar.sees("No answer");
        assert.deepEqual([site.boxes, site.sent], [{}, []]);
        search(world);
        running.kill();
      },
      { ms: 110_000 },
    ),

  async "PWD-8 a page that shows the password after the filling isn’t sent to the AI"(
    world,
  ) {
    const { ask, bar, net, task, until } = world;
    pages["/orders"] =
      `<!doctype html><title>Hello</title><h1>Hello</h1><button>Your password is ${secrets.password}</button>`;
    const running = await open(world, "/one");
    await ask("Show my orders again");
    const before = net.calls.length;
    await allows(world);
    await until("the pause", () => task().state === "paused", 20_000);
    await bar.sees("may show the password that was just filled in");
    assert.ok(net.calls.length <= before + 1);
    search(world);
    running.kill();
  },
};

module.exports = { logins, withLogins };
