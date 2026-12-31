// Downloads and kept sign-ins, with real files and pretend cookies.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const {
  createDownloads,
  plainName,
} = require("../../../app/isaac/browser/downloads");
const { createSignIns } = require("../../../app/isaac/browser/sign-ins");

function folder(t) {
  const made = fs.mkdtempSync(join(tmpdir(), "isaac-test-"));
  t.after(() => fs.rmSync(made, { recursive: true, force: true }));
  return made;
}

test("WEB-6 a file's name can't lead out of Downloads or hide what it is", () => {
  for (const [given, name] of [
    ["report.pdf", "report.pdf"],
    ["../../.ssh/config", "config"],
    ["..\\..\\run.exe", "run.exe"],
    ["/etc/passwd", "passwd"],
    [".zshrc", "zshrc"],
    ["..", "download"],
    ["", "download"],
    ["bill\u202efdp.exe", "billfdp.exe"],
    ["a:b\n.txt", "ab.txt"],
    ["x".repeat(300) + ".dmg", "x".repeat(146) + ".dmg"],
  ])
    assert.equal(plainName(given), name);
});

function downloads(t, { isAsked = true } = {}) {
  const root = folder(t);
  const to = join(root, "Downloads");
  const temp = join(root, "temp");
  fs.mkdirSync(to);
  fs.mkdirSync(temp);
  const told = [];
  const files = createDownloads({
    temp,
    downloadsTo: to,
    tabOf: () => ({
      url: () => "https://a.example/page",
      asksFor: () => isAsked,
    }),
    onFile: (file) => told.push(file),
  });
  /** The page offers a file. ends: how its loading ends. */
  function offer({
    name = "report.pdf",
    url = "https://a.example/r",
    ends = "completed",
  } = {}) {
    let file;
    const item = Object.assign(new EventEmitter(), {
      getURL: () => url,
      getURLChain: () => [url],
      getFilename: () => name,
      getTotalBytes: () => 2_400_000,
      getReceivedBytes: () => 0,
      getState: () => "progressing",
      setSavePath: (path) => (file = path),
      pause: () => (item.isPaused = true),
      cancel: () => (item.isCancelled = true),
      resume() {
        fs.writeFileSync(file, "new");
        queueMicrotask(() => item.emit("done", {}, ends));
      },
    });
    files.begin({ preventDefault: () => (item.isRefused = true) }, item, {});
    return item;
  }
  return { files, told, offer, to, temp };
}

test("WEB-6 a download waits, and then it replaces nothing", async (t) => {
  const { files, told, offer, to, temp } = downloads(t);
  fs.writeFileSync(join(to, "report.pdf"), "old");
  const item = offer();
  const [{ id, ...file }] = told;
  assert.deepEqual(file, {
    name: "report.pdf",
    size: "2.4 MB",
    address: "https://a.example/r",
  });
  assert.ok(item.isPaused);
  assert.deepEqual(fs.readdirSync(to), ["report.pdf"]);
  assert.deepEqual(await files.save(id), {
    name: "report (2).pdf",
    isOneOfSeveral: false,
  });
  assert.equal(fs.readFileSync(join(to, "report.pdf"), "utf8"), "old");
  assert.deepEqual(fs.readdirSync(temp), []);
});

test("WEB-6 a No, a broken one and one that nobody asked for leave nothing behind", async (t) => {
  const { files, told, offer, to, temp } = downloads(t);
  const first = offer();
  // A page can't pile up questions.
  assert.ok(offer().isRefused);
  files.drop(told[0].id);
  assert.ok(first.isCancelled);
  offer({ ends: "interrupted" });
  await assert.rejects(files.save(told[1].id), { code: "failed" });
  offer({ url: "blob:https://a.example/1" });
  assert.equal(told[2].address, "https://a.example/page");
  files.dropAll();
  assert.deepEqual([fs.readdirSync(to), fs.readdirSync(temp)], [[], []]);
  const unasked = downloads(t, { isAsked: false });
  assert.ok(unasked.offer().isRefused);
  assert.deepEqual(unasked.told, []);
});

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from([...text].reverse().join("")),
  decryptString: (data) => [...data.toString()].reverse().join(""),
};
/** Cookies like those of a session: { host: value }. */
function jar(now = {}) {
  return {
    now,
    cookies: {
      get: async ({ url }) => {
        const { host } = new URL(url);
        return Object.hasOwn(now, host)
          ? [
              {
                name: "user",
                value: now[host],
                domain: host,
                path: "/",
                session: true,
              },
            ]
          : [];
      },
      set: async ({ url, value }) => void (now[new URL(url).host] = value),
    },
  };
}

test("WEB-4 only the sites that the user chose stay signed in, and encrypted", async (t) => {
  const file = join(folder(t), "browser", "sign-ins");
  const first = createSignIns({ file, cipher });
  const session = jar({ "a.example": "secret-a", "b.example": "secret-b" });
  await first.save(session);
  assert.equal(fs.existsSync(file), false);
  await first.stay(session, "a.example", true);
  session.now["a.example"] = "secret-new";
  await first.save(session);
  assert.doesNotMatch(fs.readFileSync(file, "utf8"), /secret/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const next = createSignIns({ file, cipher });
  const fresh = jar();
  await next.restore(fresh);
  assert.deepEqual(fresh.now, { "a.example": "secret-new" });
  assert.deepEqual(
    [next.stays("a.example"), next.stays("b.example")],
    [true, false],
  );
  await next.stay(fresh, "a.example", false);
  assert.equal(fs.existsSync(file), false);
});

test("WEB-4 clearing takes the kept ones too, and a broken file is no way in", async (t) => {
  const file = join(folder(t), "sign-ins");
  const some = createSignIns({ file, cipher });
  await some.stay(jar({ "a.example": "x" }), "a.example", true);
  some.forget();
  assert.equal(fs.existsSync(file), false);
  assert.equal(some.stays("a.example"), false);
  fs.writeFileSync(file, "garbage");
  t.mock.method(console, "error", () => {});
  const fresh = jar();
  await createSignIns({ file, cipher }).restore(fresh);
  assert.deepEqual(fresh.now, {});
});
