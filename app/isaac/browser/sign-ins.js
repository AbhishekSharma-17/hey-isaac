// “Stay signed in”: the cookies of the sites that the user chose, encrypted on
// this computer. All other sign-ins end with the browser.
const fs = require("node:fs");
const path = require("node:path");

const kept = [
  "name",
  "value",
  "domain",
  "path",
  "secure",
  "httpOnly",
  "sameSite",
  "expirationDate",
];

/** cipher: Electron's safeStorage. file: where they are. */
function createSignIns({ file, cipher }) {
  function read() {
    try {
      return JSON.parse(cipher.decryptString(fs.readFileSync(file)));
    } catch (error) {
      if (error.code !== "ENOENT")
        console.error("The browser’s sign-ins can’t be read:", error.message);
      return {};
    }
  }
  let sites = null; // host -> its cookies
  const all = () => (sites ??= read());

  function write(next) {
    sites = next;
    if (!Object.keys(next).length) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const draft = file + ".new";
    fs.writeFileSync(draft, cipher.encryptString(JSON.stringify(next)), {
      mode: 0o600,
    });
    fs.renameSync(draft, file);
  }
  /** The cookies this site gets, also those it shares with its other names. */
  const cookiesOf = async (session, host) =>
    (await session.cookies.get({ url: `https://${host}/` })).map((cookie) =>
      Object.fromEntries(
        kept.filter((k) => cookie[k] != null).map((k) => [k, cookie[k]]),
      ),
    );

  return {
    canStay: () => cipher.isEncryptionAvailable(),
    stays: (host) => Object.hasOwn(all(), host),
    async stay(session, host, isOn) {
      const mine = isOn && [[host, await cookiesOf(session, host)]];
      const others = Object.entries(all()).filter(([h]) => h !== host);
      write(Object.fromEntries([...others, ...(mine || [])]));
    },
    /** What changed since. Sites give out new ones all the time. */
    async save(session) {
      const hosts = Object.keys(all());
      if (!hosts.length) return;
      const now = await Promise.all(
        hosts.map(async (host) => [host, await cookiesOf(session, host)]),
      );
      // The user may have taken one back in the meantime.
      write(Object.fromEntries(now.filter(([host]) => host in all())));
    },
    async restore(session) {
      for (const cookie of Object.values(all()).flat()) {
        const { domain = "", path: at = "/", ...rest } = cookie;
        const host = domain.replace(/^\./, "");
        await session.cookies
          .set({
            url: `https://${host}${at}`,
            path: at,
            ...(domain.startsWith(".") && { domain }),
            ...rest,
          })
          .catch(() => {}); // an old one that no longer counts
      }
    },
    forget: () => write({}),
  };
}

module.exports = { createSignIns };
