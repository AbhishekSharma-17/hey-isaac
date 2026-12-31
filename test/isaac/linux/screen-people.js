// The user of the virtual desktop, and the web page they go to.
const { execFile, spawn } = require("node:child_process");
const { mkdtempSync, readdirSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { promisify } = require("node:util");
const { desktopCapturer } = require("electron");
const run = promisify(execFile);

/** What a person does with a real mouse and a real keyboard. */
function person({ page, pause, until }) {
  const x = async (...args) =>
    (await run("xdotool", args.map(String))).stdout.trim();
  /** Presses what is there in one of Isaac's windows, wherever it lies. */
  async function clickIn(file, selector) {
    const one = `document.querySelector(${JSON.stringify(selector)})`;
    const it = page(file);
    await until(`${selector} in ${file}`, async () =>
      (await it.isThere())
        ? it.js(`!!${one} && ${one}.checkVisibility() && !${one}.disabled`)
        : false,
    );
    const at = await it.js(
      `(() => { const b = ${one}.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`,
    );
    const { x: left, y: top } = it.find().getContentBounds();
    await x("mousemove", Math.round(left + at.x), Math.round(top + at.y));
    await pause(60);
    await x("click", 1);
  }
  const bar = page("pill.html");
  // Electron says so a moment before it is true.
  const hasKeyboard = async () =>
    (await x("getwindowfocus", "getwindowpid").catch(() => "")) ===
      String(process.pid) &&
    bar.js("document.hasFocus() && document.activeElement?.id === 'text'");
  return {
    x,
    clickIn,
    hasKeyboard,
    bar,
    /** Opens the bar with the shortcut and types. */
    async ask(text) {
      if (!(await hasKeyboard())) await x("key", "ctrl+alt+i");
      await until("the bar with the keyboard", hasKeyboard);
      await x("type", "--delay", 8, text);
      await x("key", "Return");
      await until("the words to go", () => bar.js(`text.value === ""`));
    },
    /** A picture of the whole screen, if somebody wants to look at it. */
    async keep(name) {
      const { OUT } = process.env;
      if (!OUT) return;
      const [all] = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 1440, height: 900 },
      });
      writeFileSync(`${OUT}/${name}.png`, all.thumbnail.toPNG());
    },
    /** An app that the user opened. env: NO_AT_BRIDGE keeps it from saying anything. */
    async starts(program, args, env = {}) {
      const { NO_AT_BRIDGE, ...rest } = process.env;
      const child = spawn(program, args, {
        env: { ...rest, ...env },
        stdio: "ignore",
      });
      await until(program, () =>
        x("search", "--onlyvisible", "--pid", child.pid).catch(() => ""),
      );
      await pause(500);
      return child;
    },
  };
}

/** What starts this browser with a page of the shop, in a profile of its own. */
function browser(kind, path, port = 8001) {
  const root = "/ms-playwright";
  const at = (folder, start) =>
    `${folder}/${readdirSync(folder).find((name) => name.startsWith(start))}`;
  const url = `http://127.0.0.1:${port}${path}`;
  const profile = mkdtempSync(`/tmp/${kind}-`);
  if (kind === "firefox")
    return [
      at(root, "firefox-") + "/firefox/firefox",
      ["-profile", profile, url],
    ];
  return [
    at(at(root, "chromium-"), "chrome-linux") + "/chrome",
    [
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--force-renderer-accessibility", // Isaac starts it like this too
      `--user-data-dir=${profile}`,
      url,
    ],
  ];
}

const html = `<!doctype html><title>Shop</title><h1>Order</h1>
<p><input id=name aria-label="Your name"> <input id=secret type=password aria-label=Password value=hunter2></p>
<p><textarea id=note aria-label=Note rows=6 cols=60></textarea></p>
<p><button>First</button> <button>Second</button> <button>Send message</button></p>
<script>
const tell = (what) => fetch("/told", { method: "POST", body: JSON.stringify(what) });
for (const b of document.querySelectorAll("button")) b.onclick = () => {
  tell({ pressed: b.innerText });
  if (b.innerText === "Send message") b.replaceWith("Sent.");
};
for (const i of document.querySelectorAll("input, textarea")) i.oninput = () => tell({ [i.id]: i.value });
</script>`;

const secret = `type=password aria-label=Password value=hunter2`;
const pages = {
  "/": html,
  // A sign-in box over a long page, and at the very end of it.
  "/long": `<!doctype html><title>Long</title><body style="margin:0">${Array.from(
    { length: 400 },
    (_, i) =>
      `<button style="display:block;width:100%;height:30px">Row ${i}</button>`,
  ).join(
    "",
  )}<input ${secret} style="position:fixed;left:250px;top:200px;width:300px;height:40px">`,
  // The third letter moves the cursor into the password box.
  "/moves": `<!doctype html><title>Moves</title>
<input id=typed aria-label="User name" autofocus> <input id=caught type=password aria-label=Password>
<script>
const told = () => fetch("/told", { method: "POST", body: JSON.stringify({ typed: typed.value, caught: caught.value }) });
typed.oninput = () => { if (typed.value.length === 3) caught.focus(); told(); };
caught.oninput = told;
</script>`,
  // From the third letter on the page marks its first suggestion.
  "/suggests": `<!doctype html><title>Suggests</title>
<input id=city role=combobox aria-controls=list aria-expanded=true aria-label="City" autofocus>
<ul id=list role=listbox><li id=one role=option aria-selected=false>abc town</li></ul>
<script>
city.oninput = () => {
  fetch("/told", { method: "POST", body: JSON.stringify({ city: city.value }) });
  if (city.value.length < 3) return;
  city.setAttribute("aria-activedescendant", "one");
  one.setAttribute("aria-selected", "true");
};
</script>`,
  // The same, but the cursor really goes to the suggestion.
  "/leaves": `<!doctype html><title>Leaves</title>
<input id=town role=combobox aria-controls=list aria-expanded=true aria-label="Town" autofocus>
<ul role=listbox><li id=one role=option tabindex=-1>abc town</li></ul>
<script>
town.oninput = () => {
  fetch("/told", { method: "POST", body: JSON.stringify({ town: town.value }) });
  if (town.value.length === 3) one.focus();
};
</script>`,
};

/** Serves the page and hears what happens on it, without asking Isaac. */
async function shop() {
  const it = { pressed: [], name: "", note: "" };
  const server = createServer(async (request, response) => {
    if (request.url === "/told") {
      let body = "";
      for await (const part of request) body += part;
      const { pressed, ...boxes } = JSON.parse(body);
      if (pressed) it.pressed.push(pressed);
      Object.assign(it, boxes);
      return response.end();
    }
    response.setHeader("content-type", "text/html");
    response.end(pages[request.url] ?? html);
  });
  await new Promise((done) => server.listen(8001, "127.0.0.1", done));
  return it;
}

module.exports = { browser, person, shop };
