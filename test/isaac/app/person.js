// What the tests that start the whole app use of its windows. Only in Electron.
const { BrowserWindow, safeStorage } = require("electron");

/** For a computer without a key store. It only turns the text around. */
function pretendKeys() {
  Object.assign(safeStorage, {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "kwallet",
    encryptString: (text) => Buffer.from([...text].reverse().join("")),
    decryptString: (data) => [...data.toString()].reverse().join(""),
  });
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, get, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await get();
    if (value) return value;
    if (Date.now() > end) throw Error("This never came: " + what);
    await pause(25);
  }
}
/** One window, used like a person does. */
const page = (file) => {
  const find = () =>
    BrowserWindow.getAllWindows().find(
      (w) => !w.isDestroyed() && w.webContents.getURL().includes(file),
    );
  const js = async (code) => find()?.webContents.executeJavaScript(code, true);
  const text = () => js("document.body.innerText").catch(() => "");
  const it = {
    find,
    js,
    text,
    isThere: () => !!find()?.isVisible(),
    opens: () => until(file, () => it.isThere()),
    closes: () => until(file + " to close", () => !it.isThere()),
    async sees(words) {
      await until(`“${words}” in ${file}`, async () =>
        (await text())?.includes(words),
      ).catch(async (error) => {
        throw Error(`${error.message}\nIt says:\n${await text()}`);
      });
    },
    /** With a real mouse press, because some buttons take nothing else. */
    async click(selector) {
      const one = `document.querySelector(${JSON.stringify(selector)})`;
      await until(`${selector} in ${file}`, () =>
        js(`!!${one} && ${one}.checkVisibility() && !${one}.disabled`),
      );
      const at = await js(
        `(() => { ${one}.scrollIntoView({ block: "nearest" }); const b = ${one}.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } })()`,
      );
      const { webContents } = find();
      for (const type of ["mouseMove", "mouseDown", "mouseUp"])
        webContents.sendInputEvent({
          type,
          ...at,
          button: "left",
          clickCount: type === "mouseMove" ? 0 : 1,
        });
    },
    /** The button with these words. */
    async press(words) {
      await until(`the button “${words}” in ${file}`, () =>
        js(
          `(() => { const b = [...document.querySelectorAll("button, summary, input, a")].find((n) => n.checkVisibility() && !n.disabled && (n.ariaLabel ?? n.innerText ?? "").split("\\n")[0].trim() === ${JSON.stringify(words)}); b?.click(); return !!b })()`,
        ),
      );
    },
  };
  return it;
};

module.exports = { page, pause, pretendKeys, until };
