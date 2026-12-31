// What the watching hands on, with a pretend library. Runs everywhere.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { clean, createWatch } = require("../../../app/isaac/mac/watch");

const step = (more) => ({
  event: "watched",
  at: 1,
  app: { pid: 7, name: "Notes", bundle: "com.apple.Notes" },
  window: "List",
  action: "press",
  target: { role: "button", name: "Delete", near: "Milk" },
  ...more,
});
const box = (more) => ({ role: "text box", name: "", ...more });

test("a step keeps only what a recording needs", () => {
  assert.deepEqual(
    clean(step({ after: "Gone", page: "https://example.com" })),
    {
      at: 1,
      app: "Notes",
      window: "List",
      target: { role: "button", name: "Delete", near: "Milk" },
      action: "press",
      after: "Gone",
    },
  );
});

for (const [what, target] of [
  ["its kind", box({ role: "password box" })],
  ["its name", box({ name: "Password" })],
  ["the words next to it", box({ near: "Passwort" })],
  ["its name in the page's code", box({ id: "login_password" })],
])
  test(`a password box known by ${what} becomes only "sign in"`, () => {
    const out = clean(step({ action: "fill", target, text: "test-1234" }));
    assert.deepEqual(out, {
      at: 1,
      app: "Notes",
      window: "List",
      action: "sign_in",
    });
  });

test("a box that says nothing about itself keeps its text to itself", () => {
  const fill = { action: "fill", text: "test-1234", after: "test-1234" };
  const out = clean(step({ ...fill, target: box({ id: "field-2" }) }));
  assert.doesNotMatch(JSON.stringify(out), /1234/);
  const named = clean(step({ ...fill, target: box({ near: "City" }) }));
  assert.equal(named.text, "test-1234");
});

test("what was chosen in a menu is told by the way to it, because the menu is closed again", () => {
  const path = ["File", "Export…"];
  const target = { role: "menu item", name: "Export…" };
  const out = clean(step({ action: "choose_menu", path, target }));
  assert.deepEqual(out.path, path);
  assert.equal(out.target, undefined);
});

test("words that only a look for secrets sees decide what is private, and are never kept", () => {
  const typed = (target, text) =>
    clean(step({ action: "fill", target: box(target), text }));
  const city = typed({ name: "City", beside: "Mute" }, "pune");
  assert.deepEqual(city.target, { role: "text box", name: "City" });
  assert.equal(city.text, "pune");
  for (const [beside, text] of [
    ["Secret answer", "kestrel"],
    ["Verification code", "482913"],
  ]) {
    const out = typed({ name: "Field 3", beside }, text);
    assert.doesNotMatch(JSON.stringify(out), /kestrel|482913|Secret|Verif/);
  }
  const login = typed({ name: "Field 3", beside: "Password" }, "kestrel");
  assert.equal(login.action, "sign_in");
});

test("what came afterwards is private too, if it is in a password manager", () => {
  const after = "Jane's bank login | Bitwarden";
  const afterPage = "https://vault.bitwarden.com/#/vault";
  const chrome = { pid: 8, name: "Google Chrome", bundle: "com.google.Chrome" };
  for (const more of [
    { after, afterPage },
    { after, afterApp: chrome },
    {
      after,
      afterApp: { pid: 9, name: "Bitwarden", bundle: "com.bitwarden.desktop" },
    },
  ]) {
    const out = clean(step(more));
    assert.equal(out.action, "press");
    assert.ok(!("after" in out), JSON.stringify(more));
  }
});

test("nothing comes out of password managers and their pages", () => {
  const manager = {
    pid: 7,
    name: "1Password",
    bundle: "com.1password.1password",
  };
  assert.equal(clean(step({ app: manager })), null);
  const page = "https://vault.bitwarden.com/#/vault";
  assert.equal(clean(step({ page })), null);
});

test("a terminal's old lines are not a typed text", () => {
  const app = { pid: 7, name: "Terminal", bundle: "com.apple.Terminal" };
  const out = clean(step({ app, action: "fill", target: box(), text: "old" }));
  assert.ok(!("text" in out));
});

function pretend({ locked = false, fails } = {}) {
  const events = new EventEmitter();
  const sent = [];
  const call = async (name, args) => {
    sent.push([name, args]);
    if (name === fails) throw Error("no");
    return name === "lockState" ? { locked } : {};
  };
  return { events, sent, watch: createWatch({ call, events }) };
}
const listeners = (events) =>
  events.eventNames().reduce((n, e) => n + events.listenerCount(e), 0);

test("two sign-in steps in a row are one", async () => {
  const { events, watch } = pretend();
  const got = [];
  await watch.start((s) => got.push(s.action));
  const secret = step({ target: box({ role: "password box" }) });
  for (const s of [secret, secret, step(), secret]) events.emit("watched", s);
  assert.deepEqual(got, ["sign_in", "press", "sign_in"]);
});

test("Cancel lets nothing more through, not even what is on its way", async () => {
  const { events, sent, watch } = pretend();
  const got = [];
  await watch.start((s) => got.push(s));
  const stopped = watch.stop();
  events.emit("watched", step());
  await stopped;
  assert.deepEqual(got, []);
  assert.equal(listeners(events), 0);
  assert.deepEqual(sent.at(-1), ["watch.stop", { finish: false }]);
});

test("Finish still brings the last step", async () => {
  const { events, watch } = pretend();
  const got = [];
  await watch.start((s) => got.push(s));
  const stopped = watch.stop({ finish: true });
  events.emit("watched", step());
  await stopped;
  assert.equal(got.length, 1);
  assert.equal(listeners(events), 0);
});

for (const [why, event, more] of [
  ["locked", "lock", { state: "locked" }],
  ["locked", "lock", { state: "sleeping" }],
  ["no_permission", "watchEnded", { why: "no_permission" }],
])
  test(`${more.state ?? event} ends it at once`, async () => {
    const { events, sent, watch } = pretend();
    const ends = [];
    await watch.start(
      () => {},
      (w) => ends.push(w),
    );
    events.emit(event, { event, ...more });
    assert.deepEqual(ends, [why]);
    assert.equal(listeners(events), 0);
    assert.equal(sent.at(-1)[0], "watch.stop");
    await watch.start(() => {}); // and it can begin again
  });

test("a step in a page says on which website, and nothing more of its address", () => {
  const page = "https://frame.example/pay?card=4111";
  const top = "https://jane@shop.example/basket/7?token=abc#x";
  const out = clean(step({ page, top }));
  assert.equal(out.site, "https://shop.example");
  assert.doesNotMatch(JSON.stringify(out), /4111|token|basket|jane|frame/);
  // In the browser's own bar, or where nobody could be sure.
  assert.ok(!("site" in clean(step({ page }))));
  for (const top of ["file:///tmp/a.html", "about:blank", "", "x"])
    assert.ok(!("site" in clean(step({ top }))), top);
});

test("what follows a login is a step of its own, and so is another login", async () => {
  const { events, watch } = pretend();
  const got = [];
  await watch.start((s) => got.push(s));
  const login = { action: "sign_in", target: undefined };
  const bank = { ...login, top: "https://bank.example/login" };
  const confirm = { target: { role: "button", name: "Confirm transfer" } };
  const unsure = { ...login };
  for (const more of [bank, bank, unsure, confirm, bank])
    events.emit("watched", step(more));
  events.emit("watched", step({ ...bank, top: "https://shop.example/" }));
  events.emit("watched", step({ ...bank, window: "Other" }));
  assert.deepEqual(
    got.map((s) => s.target?.name ?? s.site ?? s.action),
    ["https://bank.example", "Confirm transfer", "https://bank.example"].concat(
      "https://shop.example",
      "https://bank.example",
    ),
  );
});

test("a code that comes once is never told, a postcode is", () => {
  const told = (target) =>
    clean(step({ action: "fill", text: "314159", target: box(target) }));
  for (const target of [
    { name: "Code" },
    { name: "Security code" },
    { name: "6-digit code" },
    { name: "OTP" },
    { name: "Bestätigungscode" },
    { name: "Código de verificación" },
    { name: "Enter it here", near: "Verification code" },
    { name: "Digit 1" },
    { name: "Enter it here", id: "otpInput" },
    { name: "Enter it here", id: "mfa_code" },
    { name: "验证码" },
    { name: "ओटीपी" },
    { name: "Enter the 6 digits we sent you" },
    { name: "Verification number" },
    { name: "Token" },
    { name: "XXXXXX", near: "Two-factor authentication" },
    { name: "000000", near: "We have sent a message to the number ending in" },
    { name: "PIN code" }, // of a bank, or India's postcode
    { name: "XXXXXX", near: "We sent it to your phone" },
    { name: "", near: "We sent it to your phone" },
    { name: "Verify your phone" },
    { name: "Backup codes" },
    { name: "Enter it here", id: "OTPInput" },
    { name: "API key" },
    { name: "Recovery phrase" },
    { name: "Email address", near: "Reset your password" },
  ]) {
    const out = told(target);
    assert.equal(out.action, "fill");
    assert.doesNotMatch(JSON.stringify(out), /3141/, JSON.stringify(target));
  }
  const spaced = { action: "fill", text: "3 1 4 1 5 9" };
  assert.equal(
    clean(step({ ...spaced, target: box({ name: "000000" }) })).text,
    undefined,
  );
  for (const target of [
    { name: "PIN" },
    { name: "Password or PIN code" },
    { name: "At least 8 characters", near: "Password" },
  ])
    assert.equal(told(target).action, "sign_in", target.name);
  for (const name of [
    ...["Postcode", "Zip code", "Promo code", "Spinning", "City"],
    ...["Mobile number (10 digits)", "Token name", "0.00"],
  ])
    assert.equal(told({ name }).text, "314159", name);
});

test("a message that shows a code is told without its words", () => {
  const code = "Google: 314159 is your verification code";
  const out = clean(
    step({
      window: "Code 314159",
      target: { role: "row", name: code, near: "314 159 is your OTP" },
      after: "Your OTP is 314159",
    }),
  );
  assert.doesNotMatch(JSON.stringify(out), /314/);
  for (const name of [
    "Order 314159",
    "Item code 10023 Blue shirt",
    "Barcode 12345678 Milk",
  ])
    assert.equal(
      clean(step({ target: { role: "row", name } })).target.name,
      name,
    );
  const path = ["Edit", "Copy code 314159"];
  assert.equal(clean(step({ action: "choose_menu", path })).path, undefined);
  const said = { action: "fill", text: "my OTP is 314159" };
  assert.equal(
    clean(step({ ...said, target: box({ name: "Message" }) })).text,
    undefined,
  );
  const card = { action: "fill", text: "4111111111111111" };
  assert.equal(
    clean(
      step({ ...card, target: box({ name: "Enter 16-digit card number" }) }),
    ).text,
    undefined,
  );
});

test("letters outside of a box don't come back as the new title", () => {
  const typed = { action: "press_keys", target: undefined, after: "abc-1234" };
  assert.equal(clean(step(typed)).after, undefined);
  assert.equal(clean(step({ ...typed, text: "cmd+s" })).after, "abc-1234");
});

test("a click in a browser that changed nothing is a step too", () => {
  const app = { pid: 8, name: "Google Chrome", bundle: "com.google.Chrome" };
  assert.equal(clean(step({ app })).action, "press");
});

test("the step after a text that is kept back shows nothing of it", async () => {
  const { events, watch } = pretend();
  const got = [];
  await watch.start((s) => got.push(s));
  events.emit(
    "watched",
    step({ action: "fill", text: "abc-1234", target: box({ id: "f" }) }),
  );
  const after = 'No results for "abc-1234"';
  events.emit("watched", step({ action: "press_keys", text: "return", after }));
  events.emit("watched", step({ after: "Settings" }));
  // Letters outside of any box can turn up as the name of something.
  events.emit("watched", step({ action: "press_keys", target: undefined }));
  events.emit("watched", step({ after: "abc-1234" }));
  assert.deepEqual(
    got.map((s) => s.after),
    [undefined, undefined, "Settings", undefined, undefined],
  );
});

test("steps of the run before never reach the next one", async () => {
  const { events, watch } = pretend();
  const got = [];
  await watch.start(() => {});
  watch.stop();
  const started = watch.start((s) => got.push(s));
  events.emit("watched", step()); // was on its way already
  await started;
  assert.equal(got.length, 0);
  events.emit("watched", step());
  assert.equal(got.length, 1);
});

test("a start right after a stop is heard", async () => {
  const { events, watch } = pretend();
  const got = [];
  await watch.start(() => {});
  const stopped = watch.stop();
  await watch.start((s) => got.push(s));
  await stopped;
  events.emit("watched", step());
  assert.equal(got.length, 1);
});

test("it never starts twice, on a locked screen or half", async () => {
  const one = pretend();
  await one.watch.start(() => {});
  await assert.rejects(one.watch.start(() => {}));
  for (const how of [{ locked: true }, { fails: "watch.start" }]) {
    const { events, sent, watch } = pretend(how);
    await assert.rejects(watch.start(() => {}));
    assert.equal(listeners(events), 0);
    if (how.fails) assert.equal(sent.at(-1)[0], "watch.stop");
  }
});
