const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { signWithoutRights } = require("../../../packaging/own-programs");
const root = path.join(__dirname, "../../..");

const skip = process.platform !== "darwin" && "only on a Mac";

test(
  "our own programs are signed without rights, and rights stop the build",
  { skip },
  async (t) => {
    const app = fs.mkdtempSync(path.join(os.tmpdir(), "isaac-app-"));
    t.after(() => fs.rmSync(app, { recursive: true }));
    const at = path.join(app, "Contents/Resources");
    fs.mkdirSync(path.join(at, "whisper"), { recursive: true });
    const put = (from, name) => fs.copyFileSync(from, path.join(at, name));
    put("/bin/echo", "hey-isaac");
    put("/bin/echo", "isaac-admin");
    put("/bin/echo", "whisper/whisper-server");
    const signed = [];
    const packager = {
      async doSign(options, ...rest) {
        for (const name of [
          "hey-isaac",
          "isaac-admin",
          "whisper/whisper-server",
          "isaac.node",
        ])
          signed.push(options.optionsForFile(path.join(at, name)));
        signed.push(rest);
      },
    };
    signWithoutRights(packager);
    const options = {
      app,
      optionsForFile: () => ({ entitlements: "all", hardenedRuntime: true }),
    };
    await packager.doSign(options, "config", "identity");
    const [hey, admin, whisper, other, rest] = signed;
    assert.match(hey.entitlements, /none\.plist$/);
    assert.equal(hey.hardenedRuntime, true);
    assert.deepEqual([admin, whisper], [hey, hey]);
    assert.equal(other.entitlements, "all");
    assert.deepEqual(rest, ["config", "identity"]);
    // One of Apple's programs that has rights takes the place.
    put("/usr/bin/login", "isaac-admin");
    await assert.rejects(packager.doSign(options), /isaac-admin has rights/);
    // A failed signing is heard.
    const broken = { doSign: () => Promise.reject(Error("locked")) };
    signWithoutRights(broken);
    await assert.rejects(broken.doSign(options), /locked/);
  },
);

test("package.json names each setting once, because the last one would win silently", () => {
  const text = fs.readFileSync(path.join(root, "package.json"), "utf8");
  // JSON.stringify writes each name once, so a second one shows as a difference.
  assert.equal(text.trim(), JSON.stringify(JSON.parse(text), null, 2));
});
