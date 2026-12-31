// What a person does on the page Passwords. pages-walks.js takes these in.
const assert = require("node:assert/strict");

const own = { place: "own", locked: true, ways: ["chip"], keychain: "never" };
const keychain = { ...own, place: "keychain", keychain: "works" };
const endsAt = new Date(2027, 0, 1, 12).getTime(); // a Friday
/** The library says something else from now on. */
function becomes(vault, next) {
  for (const key of Object.keys(vault)) delete vault[key];
  Object.assign(vault, next);
}

const tests = {
  async "PWD-1 PWD-13 Passwords: on and off, set up, the computer’s own windows, lock now"(
    start,
  ) {
    const vault = { ...own, place: null, locked: false };
    const { page, world } = await start({ vault }, "settings", "passwords");
    const opened = () =>
      world.logins.calls.filter(([n]) => n === "window").map(([, w]) => w);
    const isOn = `document.getElementById("use-passwords").ariaChecked`;
    assert.equal(await page.run(isOn), "false");
    assert.doesNotMatch(await page.text(), /Set up/);
    assert.deepEqual(world.logins.calls, [], "off: nothing is even asked");
    await page.click("Let Isaac fill in logins");
    await page.sees("Nothing is set up yet");
    assert.equal(world.personal.get("passwords"), true);
    assert.doesNotMatch(await page.text(), /Add a login/);
    await page.click("Set up…");
    await page.sees("Add a login");
    await page.click("Add a login");
    await page.until(`!document.querySelector("[aria-busy]")`);
    await page.click("Show all your logins");
    await page.until(`!document.querySelector("[aria-busy]")`);
    assert.deepEqual(opened(), ["setup", "add", "list"]);
    await page.click("Lock now");
    await page.sees("Touch ID opens them when Isaac needs a login.");
    // The Keychain is shown too, and can't be chosen without Apple's pass (PWD-13).
    await page.sees("It needs a copy of Isaac that is signed with Apple’s");
    assert.deepEqual(
      await page.run(
        `[...document.querySelectorAll("[role=radio]")].map((r) => [r.ariaChecked, r.disabled])`,
      ),
      [
        ["true", false],
        ["false", true],
      ],
    );
    await page.click("Let Isaac fill in logins");
    await page.until(`!document.body.innerText.includes("Your logins")`);
    assert.equal(world.personal.get("passwords"), false);
  },

  async "PWD-13 the page says in words what is wrong with the store"(start) {
    const vault = { ...own };
    const { page, world } = await start({ vault }, "settings", "look");
    await world.personal.set("passwords", true);
    for (const [next, words, button] of [
      [
        { ...own, broken: "chip_gone" },
        "The key in your Mac’s security chip is gone",
        "Set up again…",
      ],
      [
        { ...own, broken: "file_refused" },
        "Isaac didn’t write this file",
        "Set up again…",
      ],
      [
        { ...keychain, broken: "entry_changed" },
        "Someone changed Isaac’s entry in the keychain",
        "Set up again…",
      ],
      [
        { ...own, ways: ["password"] },
        "Your master password opens them",
        "Add a login",
      ],
      [{ ...own, keychain: "works" }, "In Isaac’s own store", "Move…"],
      [keychain, "In your Mac’s Keychain", "Move…"],
      [
        { ...keychain, keychain: "ends_soon", endsAt },
        "Your Keychain logins stop working on Friday",
        "Move…",
      ],
      [
        { ...keychain, keychain: "ended" },
        "Your Keychain logins have stopped working",
        "Use Isaac’s own store…",
      ],
    ]) {
      becomes(vault, next);
      await page.run(`go("passwords")`);
      await page.sees(words);
      await page.sees(button);
      await page.run(`go("look")`);
    }
    becomes(vault, { ...keychain, broken: "keychain_locked" });
    const before = world.logins.calls.length;
    await page.run(`go("passwords")`);
    await page.sees("Your Mac’s keychain is locked");
    becomes(vault, keychain);
    await page.click("Try again");
    await page.sees("Locked");
    // Only the click asks a locked keychain again.
    const [first, again] = world.logins.calls.slice(before);
    assert.deepEqual(
      [first, again],
      [
        ["state", false],
        ["state", true],
      ],
    );
  },

  async "PWD-1 on a computer that can’t, the switch is grey and the page says so"(
    start,
  ) {
    const { page } = await start(
      { platform: "linux" },
      "settings",
      "passwords",
    );
    await page.sees("This computer can’t do this yet.");
    const isGrey = `document.getElementById("use-passwords").disabled`;
    assert.equal(await page.run(isGrey), true);
    assert.doesNotMatch(await page.text(), /Add a login|Set up|Touch ID/);
  },

  async "PWD-1 the setup offers it once, off and without pressure"(start) {
    const vault = { ...own, place: null };
    const { page, world } = await start(
      { vault, platform: "linux", ready: ["google"] },
      "setup",
    );
    for (const step of ["1", "2", "3"]) {
      await page.sees(`Step ${step} of 4`);
      await page.click("Continue");
    }
    await page.sees("Let Isaac fill in logins");
    assert.equal(world.personal.get("passwords"), false);
    await page.click("Let Isaac fill in logins");
    await page.until(`document.querySelector("[aria-checked=true]")`);
    assert.equal(world.personal.get("passwords"), true);
    assert.deepEqual(world.logins.calls, []);
  },
};

const pictures = {
  async passwords({ open, take }) {
    const vault = { ...own };
    const page = await open({ vault }, "settings", "look");
    await page.world.personal.set("passwords", true);
    for (const [name, next] of Object.entries({
      ready: { ...own, locked: false, keychain: "works" },
      new: { ...own, place: null },
      trouble: { ...own, broken: "chip_gone", ways: ["chip", "password"] },
      ends: { ...keychain, keychain: "ends_soon", endsAt },
    })) {
      becomes(vault, next);
      await page.run('go("passwords")');
      await page.until('document.getElementById("use-passwords")');
      await take(page, "passwords-" + name);
      await page.run('go("look")');
    }
    page.close();
  },
};

module.exports = { pictures, tests };
