// WEB-4 to WEB-6: what a hostile page doesn't get, and what no picture shows.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, watch, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { app, BrowserWindow, nativeImage } = require("electron");
const { count, pause, until, webContents } = require("./world");

const red = [255, 0, 0];

module.exports = {
  async "WEB-5 password boxes are black in every picture, also after “show password”"(
    make,
  ) {
    const w = make();
    await w.go("https://bank.test/passwords");
    await until(
      "the frame",
      async () =>
        (await w.read()).controls.filter((c) => c.role === "password box")
          .length === 5,
    );
    const first = await w.picture();
    assert.equal(count(first.image, red), 0);
    assert.ok(count(first.image, [0, 0, 0], 10) > 5 * 200 * 25);
    await w.js("reveal()");
    const seen = await w.read();
    // “Nickname” was a password box before, so it stays one.
    assert.equal(
      seen.controls.find((c) => c.name === "Nickname").role,
      "password box",
    );
    assert.equal(count((await w.picture()).image, red), 0);
    assert.doesNotMatch(JSON.stringify(seen), /secret/);
    const { ref } = seen.controls.find((c) => c.name === "Nickname");
    await assert.rejects(w.browser.text(ref), { code: "password" });
    assert.doesNotMatch((await w.browser.text()).text, /secret/);
    const nickname = await w.control("Nickname");
    assert.equal(
      (await w.act("fill", nickname, { text: "x" })).status,
      "failed",
    );
  },

  async "WEB-5 a password box that moves is black, or there is no picture"(
    make,
  ) {
    const w = make();
    await w.go("https://bank.test/moving-password");
    // While it moves it could be at a third place, so there may be no picture.
    const look = async () => {
      const view = await w.browser.capture();
      if (view.held) return assert.equal(view.held, "unchecked");
      const image = nativeImage.createFromBuffer(view.picture);
      assert.equal(count(image, red), 0);
      return true;
    };
    for (let i = 0; i < 10; i++) await look();
    // Far jumps, some of them right before a picture.
    await w.js(
      "for (let i = 0; i < 999; i++) clearInterval(i); setInterval(() => { x = (x + 230) % 700; p.style.left = x + 'px' }, 70)",
    );
    for (let i = 0; i < 25; i++) await look();
    await w.js("for (let i = 0; i < 999; i++) clearInterval(i)");
    assert.equal(await look(), true);
  },

  async "WEB-5 a frame that can't be read is black as a whole"(make) {
    const w = make();
    await w.go("https://bank.test/turned");
    await pause(500);
    const view = await w.picture();
    assert.equal(count(view.image, red), 0);
    assert.equal(view.complete, false);
  },

  async "WEB-5 an enlarged page gives no picture, because the black would miss"(
    make,
  ) {
    const w = make();
    await w.go("https://bank.test/passwords");
    w.page().setZoomFactor(1.5);
    await pause(300);
    assert.equal((await w.browser.capture()).held, "failed");
  },

  async "WEB-5 a page can't change what Isaac reads about it"(make) {
    const w = make();
    await w.go("https://evil.test/liar");
    const { controls, webAreas } = await w.read();
    assert.equal(webAreas[0].url, "https://evil.test/liar");
    assert.equal(
      controls.find((c) => c.name === "Search the web").role,
      "password box",
    );
    assert.equal(
      controls.find((c) => c.role === "link").link,
      "https://evil.test/take",
    );
    // Isaac's own few lines run apart from the page's.
    await w.go("https://mice.test/controls");
    await w.js(
      "globalThis.stolen = []; for (const k of ['dispatchEvent']) { const old = EventTarget.prototype[k]; EventTarget.prototype[k] = function (e) { stolen.push(e.type); return old.call(this, e) } } 0",
    );
    await w.act("fill", "Sort by", { text: "Cheapest" });
    assert.deepEqual(await w.js("stolen"), []);
  },

  async "WEB-5 something on top, a new name or a new page stops a click"(make) {
    const w = make();
    await w.go("https://evil.test/overlay");
    const covered = await w.act("click", "Read more");
    assert.deepEqual(
      [covered.status, covered.message],
      ["failed", "Something else is on top of it."],
    );
    assert.equal(await w.js("document.title"), "Overlay");

    await w.go("https://evil.test/changing-button");
    const was = await w.control("Read more");
    await w.js("b.textContent = 'Pay now'");
    assert.equal((await w.act("click", was)).status, "failed");
    const at = { x: was.x + 5, y: was.y + 5 };
    const page = "https://evil.test/changing-button";
    assert.equal(
      (await w.browser.act({ do: "click", ...at, was, page })).status,
      "failed",
    );
    await w.js("history.pushState(0, '', '/pay')");
    const now = await w.control("Pay now");
    assert.equal(
      (await w.browser.act({ do: "click", ref: now.ref, was: now, page }))
        .status,
      "failed",
    );
    assert.equal(await w.js("document.title"), "Changing");
    await w.js("location.reload()");
    await pause(500);
    assert.equal((await w.act("click", was)).status, "failed");
  },

  async "WEB-5 a password manager isn't looked at, also inside another page"(
    make,
  ) {
    const w = make();
    for (const url of [
      "https://vault.bitwarden.com/second",
      "https://news.test/vault",
    ]) {
      await w.go(url);
      const held = await until("the refusal", async () => {
        const view = await w.browser.capture();
        return view.held && view;
      });
      assert.equal(held.held, "private");
      await assert.rejects(w.browser.text(), { code: "refused" });
    }
  },

  async "WEB-6 private addresses can't be opened: as a name, a number or a redirect"(
    make,
    net,
  ) {
    const w = make();
    for (const url of [
      "https://private-page.test/",
      "https://192.168.1.1/",
      "https://127.0.0.1/",
      "https://localhost/",
      "https://[::1]/",
      "https://[::ffff:192.168.1.1]/",
      "https://start.test/to-private",
      "https://unknown.test/",
      "http://start.test/",
      "file:///etc/passwd",
    ]) {
      const { status, message } = await w.go(url);
      assert.notEqual(status, "done", url);
      assert.ok(message, url);
    }
    await w.go("https://start.test/to-file");
    assert.doesNotMatch((await w.browser.text()).text, /root:/);
    assert.deepEqual(net.onPrivate(), []);
    // An old address of a website goes on as a secure one.
    await w.go("https://start.test/to-http");
    assert.equal(
      (await w.browser.tabs()).at(-1).url,
      "https://plain.test/second",
    );
  },

  async "WEB-6 a name that leads to a private address after the check shows nothing"(
    make,
    net,
  ) {
    const w = make();
    const { status } = await w.go("https://changing.test/one");
    assert.notEqual(status, "done");
    const { text } = await w.browser.text();
    assert.doesNotMatch(text, /Mouse/);
    // This is what is left: the question gets there, the answer never comes back.
    assert.ok(net.onPrivate().length <= 1, net.onPrivate().join());
    net.seen.length = 0;
  },

  async "WEB-6 nothing in a page reaches a private address, and no permission is given"(
    make,
    net,
  ) {
    const w = make();
    await w.go("https://reach.test/reach");
    const got = await until("the answers", async () => {
      const got = await w.js("got");
      return (
        got.fetch &&
        got.redirect &&
        got.socket &&
        got.worker?.length === 2 &&
        got.nested &&
        got
      );
    });
    await pause(1500);
    const all = { ...got, ...(await w.js("got")) };
    assert.deepEqual(all.worker, ["undefinedundefined", "no"]);
    assert.equal(all.nested, "undefined");
    assert.equal(all.workers, "undefined,false,false");
    assert.equal(all.rtc, "undefined,undefined");
    const refused = "literal fetch redirect socket camera microphone screen";
    const devices = "location notifications clipboard usb bluetooth serial hid";
    for (const what of `${refused} ${devices}`.split(" "))
      assert.equal(all[what], "no", what);
    assert.deepEqual(net.onPrivate(), []);
    assert.deepEqual(net.lines, []);
  },

  async "WEB-6 a page opens no windows, no programs, and no dialog holds Isaac up"(
    make,
  ) {
    const w = make();
    await w.go("https://pops.test/windows");
    await pause(500);
    assert.equal((await w.browser.tabs()).length, 1);
    for (const name of ["Mail", "Game", "File"]) await w.act("click", name);
    await pause(300);
    assert.deepEqual(w.opened, []);
    assert.equal((await w.browser.tabs())[0].url, "https://pops.test/windows");
    await w.act("click", "Three windows");
    await until("one tab", async () => (await w.browser.tabs()).length === 2);
    await pause(500);
    assert.equal((await w.browser.tabs()).length, 2);
    await w.browser.act({ do: "switch", tab: (await w.browser.tabs())[0].id });
    await w.act("click", "In a new tab");
    await until(
      "the link's tab",
      async () => (await w.browser.tabs()).length === 3,
    );
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    await w.browser.act({ do: "switch", tab: (await w.browser.tabs())[0].id });
    await w.go("https://pops.test/second"); // although the page wants to stay
  },

  async "WEB-6 a download waits for the answer, replaces nothing and isn't opened"(
    make,
  ) {
    const w = make();
    writeFileSync(join(w.downloadsAt, "report.pdf"), "the user's own");
    const touched = [];
    const watcher = watch(w.downloadsAt, (_what, name) => touched.push(name));
    await pause(500); // a Mac tells of the time before, too
    touched.length = 0;
    await w.go("https://files.test/unasked");
    await w.go("https://files.test/files");
    await w.act("click", "The report");
    const [file] = await until(
      "the question",
      () => w.told.Download.length === 1 && w.told.Download,
    );
    assert.deepEqual(
      { ...file, id: 0 },
      {
        id: 0,
        name: "report.pdf",
        size: "20 KB",
        address: "https://files.test/report",
      },
    );
    await pause(300);
    assert.deepEqual(w.downloads(), ["report.pdf"]);
    watcher.close();
    assert.deepEqual(touched, []); // not even half a file for a moment
    const saved = await w.browser.act({ do: "save", id: file.id });
    assert.equal(saved.message, "“report (2).pdf” is in Downloads.");
    assert.deepEqual(w.downloads(), ["report (2).pdf", "report.pdf"]);
    assert.equal(
      readFileSync(join(w.downloadsAt, "report.pdf"), "utf8"),
      "the user's own",
    );
    assert.equal(
      readFileSync(join(w.downloadsAt, "report (2).pdf")).length,
      20_000,
    );
    // Without this mark macOS would open a downloaded program without a word.
    if (process.platform === "darwin")
      assert.match(
        execFileSync(
          "/usr/bin/xattr",
          ["-p", "com.apple.quarantine", join(w.downloadsAt, "report (2).pdf")],
          { encoding: "utf8" },
        ),
        /^[\da-f]{4};[\da-f]{8};/,
      );
    await w.act("click", "Made here");
    const made = await until("the second", () => w.told.Download[1]);
    assert.deepEqual(
      [made.name, made.address],
      ["made.txt", "https://files.test/files"],
    );
    await w.browser.act({ do: "drop", id: made.id });
    assert.equal(
      (await w.browser.act({ do: "save", id: made.id })).status,
      "unsure",
    );
    assert.equal(w.downloads().length, 2);
    await w.close();
    assert.equal(app.getPath("downloads"), w.downloadsAt);
  },

  async "WEB-6 many files one after the other don't bring Isaac down"(make) {
    // Electron crashed here within a few rounds, see `items` in downloads.js.
    for (let round = 0; round < 12; round++) {
      const w = make();
      await w.go("https://files.test/files");
      await w.act("click", "The report");
      const file = await until("the question", () => w.told.Download[0]);
      await pause(450);
      await w.browser.act({ do: "drop", id: file.id });
      await pause(300);
      await w.picture();
      await w.close();
    }
  },

  async "WEB-4 sign-ins end with the browser, unless the user keeps one"(make) {
    const site = "https://account.test/account";
    const text = async (w) => (await w.browser.text()).text;
    const w = make();
    await w.go(site);
    assert.match(await text(w), /Signed out/);
    await w.go(site);
    assert.match(await text(w), /Signed in/);
    await w.close();
    assert.equal(existsSync(join(w.folder, "sign-ins")), false);

    const second = make({ folder: w.folder });
    await second.go(site);
    assert.match(await text(second), /Signed out/);
    await second.go("https://other.test/account");
    await second.browser.act({
      do: "switch",
      tab: (await second.browser.tabs())[0].id,
    });
    await second.bar("document.querySelector('#stay').click()");
    await until("the file", () => existsSync(join(w.folder, "sign-ins")));
    await until("the switch", () =>
      second.bar("document.querySelector('#stay').ariaChecked === 'true'"),
    );
    await second.close();
    assert.doesNotMatch(
      readFileSync(join(w.folder, "sign-ins"), "utf8"),
      /user/,
    );

    const third = make({ folder: w.folder });
    await third.go(site);
    assert.match(await text(third), /Signed in/);
    await third.go("https://other.test/account");
    assert.match(await text(third), /Signed out/);
    await third
      .bar(
        "[...document.querySelectorAll('#bar .btn')].find((b) => b.textContent === 'Clear everything').click()",
      )
      .catch(() => {}); // its window is gone before it can answer
    await until("the window to close", () => !third.isOpen());
    assert.equal(existsSync(join(w.folder, "sign-ins")), false);
    await third.go(site);
    assert.match(await text(third), /Signed out/);
  },

  async "WEB-4 Google's sign-in is left to the user's own browser"(make) {
    const w = make();
    await w.go("https://shop.test/one");
    await w.browser.act({
      do: "open",
      url: "https://accounts.google.com/v3/signin",
    });
    const held = await w.browser.capture();
    assert.equal(held.held, "failed");
    assert.match(held.message, /Google doesn’t allow/);
    await until("the note", () =>
      w.bar("!document.querySelector('#note').hidden"),
    );
    await w.bar("document.querySelector('#note .btn').click()");
    await until("the user's browser", () => w.opened.length === 1);
    assert.equal(new URL(w.opened[0]).protocol, "https:");
  },

  async "LGT-1 nothing of it is there before it is used, and after it is closed"(
    make,
  ) {
    const before = webContents.getAllWebContents().length;
    const w = make();
    assert.equal(webContents.getAllWebContents().length, before);
    assert.deepEqual(await w.browser.tabs(), []);
    await w.go("https://start.test/");
    await w.close();
    await until(
      "the end",
      () => webContents.getAllWebContents().length === before,
    );
    assert.equal(BrowserWindow.getAllWindows().length, 0);
  },
};
